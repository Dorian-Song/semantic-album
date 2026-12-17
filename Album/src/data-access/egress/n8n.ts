import { RejectedError, ServiceUnavailableError } from '../../shared/service-errors.js';
import { answers, errorMessage, NoAnswerError, sendJson } from './http.js';

/** JSON contract with the "Album text" n8n workflow (n8n/workflow.mjs). Text only; photos are never sent. */
export interface TextRecord {
  photoId: string;
  description: string;
  tags: string[];
}

/** The tidied text, with the categories that the rules table in Baserow gives it. */
export interface TidiedText extends TextRecord {
  categories: string[];
}

export interface N8nTarget {
  webhookUrl: string;
  secret: string;
}

const deleteUrl = (webhookUrl: string) => `${webhookUrl.replace(/\/$/, '')}/delete`;
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

/**
 * Calls one of the workflow's webhooks. Problems that affect every photo (down, wrong secret, workflow not
 * published) are "unavailable"; a refused payload is "rejected"; a workflow error is transient.
 */
async function call(url: string, secret: string, body: unknown): Promise<unknown> {
  let reply;
  try {
    reply = await sendJson(url, { headers: { 'X-Album-Secret': secret }, body, timeoutMs: 60_000 });
  } catch (err) {
    if (err instanceof NoAnswerError) throw new ServiceUnavailableError(`n8n ${err.timedOut ? 'did not answer in time' : 'is not reachable'}`, 60_000);
    throw err;
  }
  if (reply.ok) return reply.json;
  const msg = errorMessage(reply.json) ?? `HTTP ${reply.status}`;
  if (reply.status === 401 || reply.status === 403) throw new ServiceUnavailableError('n8n rejected the webhook secret', 10 * 60_000);
  if (reply.status === 404) throw new ServiceUnavailableError('The n8n workflow is not published (webhook not found)', 5 * 60_000);
  if (reply.status === 400 || reply.status === 422) throw new RejectedError(`n8n rejected the request: ${msg}`);
  throw new Error(`n8n workflow error: ${msg}`);
}

/** Has the workflow tidy a description, sort it into categories, and keep the record in Baserow. */
export async function tidyText(target: N8nTarget, record: TextRecord): Promise<TidiedText> {
  const r = (await call(target.webhookUrl, target.secret, record)) as Partial<TidiedText> | null;
  if (!r || r.photoId !== record.photoId || typeof r.description !== 'string' || !r.description.trim() || !isStrings(r.tags) || !isStrings(r.categories)) {
    throw new Error('n8n returned an unexpected response; check the workflow');
  }
  return { photoId: r.photoId, description: r.description, tags: r.tags, categories: r.categories };
}

/** Deletes a photo's record in Baserow. */
export async function deleteRecord(target: N8nTarget, photoId: string): Promise<{ deleted: number }> {
  const r = (await call(deleteUrl(target.webhookUrl), target.secret, { photoId })) as { deleted?: unknown } | null;
  return { deleted: typeof r?.deleted === 'number' ? r.deleted : 0 };
}

export function n8nAnswers(webhookUrl: string): Promise<boolean> {
  return answers(new URL('/healthz', webhookUrl).toString());
}
