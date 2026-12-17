import { tidyText } from '../../data-access/egress/n8n.js';
import type { FileStore } from '../../data-access/file-store/file-store.js';
import type { AssetFiles } from '../../data-access/repositories/assets.js';
import type { Repositories } from '../../data-access/repositories/index.js';
import type { ClaimedTask } from '../../data-access/repositories/tasks.js';
import type { SearchStore } from '../../data-access/search-store/search-store.js';
import { EMBED_LONG_EDGE, type Embedder } from '../../infra/embedding/embedding.js';
import { SHARP_NATIVE, type Imaging } from '../../infra/imaging/imaging.js';
import type { ImageFormat } from '../../infra/imaging/format.js';
import type { Llm, LlmImage, LlmResult } from '../../infra/llm/llm.js';
import type { SettingsService } from '../../infra/settings/settings.js';
import { nowIso } from '../../shared/ids.js';
import { RejectedError, ServiceUnavailableError } from '../../shared/service-errors.js';
import {
  DESCRIPTION_SCHEMA,
  joinPieceText,
  mergePrompt,
  parseDescription,
  piecePrompt,
  PROMPT_REVISION,
  SHORT_PROMPT,
  SYSTEM_PROMPT,
  USER_PROMPT,
  type DescriptionFields,
} from './prompt.js';
import { DeferredError, type StepHandler, type TaskQueue } from './queue.js';

export interface StepDeps {
  repos: Repositories;
  files: FileStore;
  search: SearchStore;
  settings: SettingsService;
  llm: Llm;
  embedder: Embedder;
  imaging: Imaging;
  queue: TaskQueue;
  embeddingConcurrency: number;
}

/** Formats both providers accept directly; anything else goes as the JPEG display copy. */
const PROVIDER_FORMATS: Record<string, LlmImage['mime']> = { jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };
/**
 * Larger originals go as the 2560 px JPEG display copy. This keeps well under DeepSeek's 32 MiB image limit and
 * bounds memory: with hundreds of requests in flight, each holds its image and its base64 copy.
 */
const MAX_ORIGINAL_BYTES = 5 * 1024 * 1024;
/**
 * The providers shrink an image to about one megapixel, so in a very tall or wide one (a scrolling screenshot) text
 * becomes unreadable. From this shape and size on, the image is described in pieces.
 */
const LONG_IMAGE = { ratio: 3, longEdge: 2400 };
const PIECES = { aspect: 1.6, overlap: 0.12, maxPieces: 10, shortEdge: 1200 };
/** n8n requests in flight. Each one makes a few calls to Baserow, whose cloud allows ten at a time. */
const N8N_CONCURRENCY = 3;

/** Describes the photo with the AI model and stores the draft (never the user's text). */
export class DescribeStep implements StepHandler {
  constructor(private readonly d: StepDeps) {}

  concurrency(): number {
    return this.d.settings.get().captionConcurrency;
  }

  async run(task: ClaimedTask): Promise<{ provider: string }> {
    const { repos, settings, search, queue } = this.d;
    if (!settings.get().captionsEnabled) throw new ServiceUnavailableError('AI descriptions are turned off in Settings', 60_000);
    // Checked right before the photo leaves the machine: a photo removed from the library is never sent.
    if (!repos.assets.isInUse(task.assetId)) throw new DeferredError('The photo is no longer in the library');
    const files = repos.assets.files(task.assetId);
    if (!files) throw new RejectedError('The photo no longer exists');

    const lastTry = task.attempts >= queue.opts.maxAttempts;
    const r = isLong(files) ? await this.describeInPieces(files, lastTry) : await this.describe([await this.loadImage(files)], USER_PROMPT, lastTry);
    repos.tx(() => {
      if (!repos.assets.exists(task.assetId)) return;
      repos.descriptions.saveAi(task.assetId, { ...r.value, provider: r.provider, model: r.model, promptRevision: PROMPT_REVISION }, nowIso());
      search.refreshText(task.assetId);
      queue.again(task.assetId, 'text_embedding');
      if (settings.n8nTarget()) queue.again(task.assetId, 'enrichment');
    });
    queue.kick();
    return { provider: r.provider };
  }

  private describe(images: LlmImage[], prompt: string, lastTry: boolean, shortPrompt = SHORT_PROMPT): Promise<LlmResult<DescriptionFields>> {
    return this.d.llm.generate({ instructions: SYSTEM_PROMPT, prompt, shortPrompt, images, schema: DESCRIPTION_SCHEMA, parse: parseDescription }, { lastTry });
  }

  /** Describes each piece of a long image, then has the model write one description from those. */
  private async describeInPieces(f: AssetFiles, lastTry: boolean): Promise<LlmResult<DescriptionFields>> {
    // The display copy is already shrunk, so the original is cut whenever sharp can read it.
    const source = SHARP_NATIVE.has(f.format as ImageFormat) ? f.objectKey : f.derivativeKey;
    if (!source) throw new RejectedError('No decodable copy of this photo exists');
    const pieces = await this.d.imaging.slice(await this.d.files.read(source), PIECES);
    const side = (f.height ?? 0) >= (f.width ?? 0) ? 'top to bottom' : 'left to right';
    const parts = await Promise.all(
      pieces.map((data, i) => {
        const prompt = piecePrompt(i + 1, pieces.length, side);
        return this.describe([{ mime: 'image/jpeg', data }], prompt, lastTry, prompt);
      }),
    );
    const merge = mergePrompt(parts.map((p) => p.value));
    const whole = await this.describe([], merge, lastTry, merge);
    return { ...whole, value: { ...whole.value, text: joinPieceText(parts.map((p) => p.value.text)) } };
  }

  private async loadImage(f: AssetFiles): Promise<LlmImage> {
    const mime = PROVIDER_FORMATS[f.format];
    if (mime && f.byteSize <= MAX_ORIGINAL_BYTES) return { mime, data: await this.d.files.read(f.objectKey) };
    if (!f.derivativeKey) throw new RejectedError('No browser-compatible copy of this photo exists');
    return { mime: 'image/jpeg', data: await this.d.files.read(f.derivativeKey) };
  }
}

function isLong(f: AssetFiles): boolean {
  if (!f.width || !f.height) return false;
  const long = Math.max(f.width, f.height);
  return long >= LONG_IMAGE.longEdge && long / Math.min(f.width, f.height) >= LONG_IMAGE.ratio;
}

/**
 * Sends a finished AI description through the n8n workflow, which tidies it, sorts it into categories by the rules
 * table in Baserow, and keeps the record there. Updates the AI draft only; a user's description is neither sent nor
 * changed.
 */
export class TidyStep implements StepHandler {
  constructor(private readonly d: StepDeps) {}

  concurrency(): number {
    return N8N_CONCURRENCY;
  }

  async run(task: ClaimedTask): Promise<{ provider: string } | void> {
    const { repos, settings, search, queue } = this.d;
    const target = settings.n8nTarget();
    if (!target) throw new ServiceUnavailableError('Connect n8n in Settings', 60_000);
    const superseded = () => repos.tasks.newerExists(task.assetId, 'enrichment', task.revision);
    const d = repos.descriptions.aiCaption(task.assetId);
    if (!d?.caption || superseded()) return;

    const r = await tidyText(target, { photoId: task.assetId, description: d.caption, tags: d.tags });
    repos.tx(() => {
      // While n8n was working the AI may have written a newer description; its own run follows this one.
      if (superseded() || !repos.assets.exists(task.assetId)) return;
      repos.descriptions.applyTidied(task.assetId, r, nowIso());
      search.refreshText(task.assetId);
      if (r.description !== d.caption || r.tags.join() !== d.tags.join()) queue.again(task.assetId, 'text_embedding');
    });
    queue.kick();
    return { provider: 'n8n' };
  }
}

/** Computes the image vector from the display copy. */
export class ImageEmbeddingStep implements StepHandler {
  constructor(private readonly d: StepDeps) {}

  concurrency(): number {
    return this.d.embeddingConcurrency;
  }

  async run(task: ClaimedTask): Promise<{ provider: string }> {
    const { repos, files, search, embedder, imaging } = this.d;
    search.assertModel(embedder);
    const f = repos.assets.files(task.assetId);
    if (!f) throw new RejectedError('The photo no longer exists');
    if (!f.derivativeKey) throw new RejectedError('No decodable copy of this photo exists');
    const jpeg = await imaging.resizeJpeg(await files.read(f.derivativeKey), EMBED_LONG_EDGE, 90);
    const vector = await embedder.embedImage(jpeg);
    repos.tx(() => {
      if (repos.assets.exists(task.assetId)) search.putImageVector(task.assetId, vector, embedder);
    });
    return { provider: embedder.modelId };
  }
}

/** Text of a photo's description as embedded: what it shows, its keywords, and the start of any text in it. */
function descriptionDocument(d: { manual: string | null; ai: string | null; tags: string; text: string | null }): string | null {
  const caption = d.manual ?? d.ai;
  if (!caption) return null;
  const parts = [caption.trim()];
  const tags = JSON.parse(d.tags) as string[];
  if (tags.length) parts.push(`Tags: ${tags.join(', ')}.`);
  if (d.text?.trim()) parts.push(`Text: ${d.text.trim().slice(0, 400)}`);
  return parts.join(' ');
}

/**
 * Embeds the description text into the same space as the image. Meaning search blends the two: on 5,000 COCO
 * photos an even blend lifted caption-query Recall@1 from 26% (image only) to 34%.
 */
export class DescriptionEmbeddingStep implements StepHandler {
  constructor(private readonly d: StepDeps) {}

  concurrency(): number {
    return this.d.embeddingConcurrency;
  }

  async run(task: ClaimedTask): Promise<{ provider: string } | void> {
    const { repos, search, embedder } = this.d;
    if (repos.tasks.newerExists(task.assetId, 'text_embedding', task.revision)) return; // a later change will be embedded instead
    const source = repos.descriptions.source(task.assetId);
    const doc = source ? descriptionDocument(source) : null;
    if (!doc) {
      search.deleteDescriptionVector(task.assetId);
      return;
    }
    const vector = await embedder.embedText(doc);
    repos.tx(() => {
      if (repos.assets.exists(task.assetId) && !repos.tasks.newerExists(task.assetId, 'text_embedding', task.revision)) search.putDescriptionVector(task.assetId, vector);
    });
    return { provider: embedder.modelId };
  }
}
