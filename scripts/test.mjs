#!/usr/bin/env node
// End-to-end test of the backend: `pnpm test`. Starts Album on an empty temporary library, with stand-ins for DeepSeek,
// OpenAI and n8n, and drives it through its REST API. Needs no keys, no network and no GPU, and changes nothing.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const sharp = createRequire(path.join(root, 'server/package.json'))('sharp');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'album-test-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- stand-ins for the outside services ----------

const seen = { deepseek: [], openai: [], n8n: [], deleted: [] };
let rules = { animals: ['dog'], nature: ['tree'] };
let badAnswers = 0; // how many of DeepSeek's next answers are not JSON

function serve(handler) {
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      const raw = Buffer.concat(chunks).toString();
      const [status, body] = await handler(req, raw ? JSON.parse(raw) : null);
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() })));
}

/** Answers like a vision model: the photo's main colour decides what it "shows". */
async function describe(body) {
  const parts = body.input[0].content;
  const prompt = parts.find((p) => p.type === 'input_text').text;
  const image = parts.find((p) => p.type === 'input_image');
  const piece = /piece (\d+) of (\d+)/.exec(prompt);
  if (!image) return { prompt, answer: { caption: 'A long chat about a trip.', objects: ['message'], tags: ['chat'], kind: 'screenshot', text: '' } };
  const { data, info } = await sharp(Buffer.from(image.image_url.split(',')[1], 'base64')).raw().toBuffer({ resolveWithObject: true });
  const [r, g, b] = data.subarray(0, 3);
  if (piece) return { prompt, size: info, answer: { caption: `Part ${piece[1]}.`, objects: [], tags: ['chat'], kind: 'screenshot', text: `line ${piece[1]}\nline ${Number(piece[1]) + 1}` } };
  const what = r > g && r > b ? 'dog' : g > b ? 'tree' : 'boat';
  return { prompt, size: info, answer: { caption: `A ${what} outdoors.`, objects: [what], tags: ['outdoors'], kind: 'photo', text: '' } };
}
const reply = (text) => [200, { status: 'completed', model: 'test-model', output_text: text }];

const deepseek = await serve(async (_req, body) => {
  const d = await describe(body);
  seen.deepseek.push(d);
  if (badAnswers > 0 && badAnswers--) return reply('Sorry, here is the description: …');
  return reply(JSON.stringify(d.answer));
});
const openai = await serve(async (_req, body) => {
  const d = await describe(body);
  seen.openai.push(d);
  return reply(JSON.stringify(d.answer));
});
const n8n = await serve(async (req, body) => {
  if (req.url === '/healthz') return [200, { status: 'ok' }];
  if (req.headers['x-album-secret'] !== 'test-secret') return [403, { message: 'wrong secret' }];
  if (req.url.endsWith('/delete')) return seen.deleted.push(body.photoId), [200, { deleted: 1 }];
  seen.n8n.push(body);
  const words = `${body.description} ${body.tags.join(' ')}`.toLowerCase();
  return [200, { ...body, categories: Object.keys(rules).filter((c) => rules[c].some((w) => words.includes(w))) }];
});

// ---------- the app ----------

const port = await new Promise((resolve) => {
  const s = http.createServer().listen(0, '127.0.0.1', () => {
    const p = s.address().port;
    s.close(() => resolve(p));
  });
});
const base = `http://127.0.0.1:${port}`;
let log = '';
const app = spawn(process.execPath, [path.join(root, 'node_modules/tsx/dist/cli.mjs'), path.join(root, 'server/bootstrap/main.ts')], {
  env: {
    ...process.env,
    PORT: String(port),
    DATA_DIR: dataDir,
    ALBUM_ENV_FILE: 'none',
    DEEPSEEK_BASE_URL: deepseek.url,
    OPENAI_BASE_URL: openai.url,
    DEEPSEEK_API_KEY: 'test-deepseek-key-1234',
    OPENAI_API_KEY: 'test-openai-key-5678',
    N8N_WEBHOOK_SECRET: '',
    VLLM_ENABLED: 'false',
    ASSET_GRACE_HOURS: '24',
  },
});
for (const stream of [app.stdout, app.stderr]) stream.on('data', (d) => (log += d));

async function call(method, url, body, headers = {}) {
  const form = body instanceof FormData;
  const res = await fetch(base + url, { method, headers: { ...(body && !form ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: form ? body : body && JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON
  }
  return { status: res.status, json, text, headers: res.headers };
}
async function until(what, check, ms = 20_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) {
    const value = await check();
    if (value) return value;
  }
  throw new Error(`timed out waiting for ${what}`);
}
/** fetch does not allow a foreign Host header, so this goes one level lower. */
const statusWithHost = (host) =>
  new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port, path: '/api/albums', headers: { Host: host } }, (r) => (r.resume(), resolve(r.statusCode))).on('error', reject));

const picture = (color, width = 320, height = 240) => sharp({ create: { width, height, channels: 3, background: color } }).png().toBuffer();
async function importPicture(albumId, name, data) {
  const job = await call('POST', '/api/imports', { albumId, files: [{ key: name, name, size: data.length }] });
  assert.equal(job.status, 201);
  const form = new FormData();
  form.append('file', new Blob([data]), name);
  assert.equal((await call('POST', `/api/imports/${job.json.id}/files?itemKey=${encodeURIComponent(name)}`, form)).status, 200);
  await call('POST', `/api/imports/${job.json.id}/finish`);
  return until(`${name} to appear`, async () => (await call('GET', `/api/albums/${albumId}/photos`)).json.items.find((p) => p.filename === name)?.id);
}
const photo = async (id) => (await call('GET', `/api/photos/${id}`)).json;
const described = (id) => until('a description', async () => ((await photo(id)).processing.caption?.state === 'succeeded' ? photo(id) : null));
const sorted = (id, state = 'succeeded') => until('categories', async () => ((await photo(id)).processing.enrichment?.state === state ? photo(id) : null));

let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`PASS  ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL  ${name}\n      ${String(err.stack ?? err).split('\n').slice(0, 4).join('\n      ')}`);
  }
}

try {
  await until('the app to start', () => call('GET', '/api/health').then((r) => r.status === 200, () => false), 30_000);
  let album, dog, tree, boat, long;

  await test('other websites are refused, this computer is not', async () => {
    assert.equal((await call('GET', '/api/albums', undefined, { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await call('POST', '/api/albums', { name: 'x' }, { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await call('GET', '/api/albums', undefined, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    assert.equal(await statusWithHost('evil.example'), 403);
    assert.equal(await statusWithHost(`localhost:${port}`), 200);
    assert.equal((await call('GET', '/api/albums', undefined, { Origin: base })).status, 200);
  });

  await test('albums: create, rename, refuse duplicates and misspelled fields', async () => {
    const made = await call('POST', '/api/albums', { name: 'Holiday' });
    assert.equal(made.status, 201);
    album = made.json.id;
    assert.equal((await call('POST', '/api/albums', { name: 'holiday' })).status, 409);
    assert.equal((await call('POST', '/api/albums', { nmae: 'Typo' })).status, 400);
    assert.equal((await call('PATCH', `/api/albums/${album}`, { name: 'Summer' })).json.name, 'Summer');
    assert.equal((await call('GET', '/api/albums/nope')).status, 404);
    assert.equal((await call('GET', '/api/nope')).json.error.code, 'not_found');
  });

  await test('a repeated request with the same key acts once', async () => {
    const key = { 'Idempotency-Key': 'same-request-1' };
    const [a, b] = [await call('POST', '/api/albums', { name: 'Once' }, key), await call('POST', '/api/albums', { name: 'Once' }, key)];
    assert.equal(a.json.id, b.json.id);
    assert.equal((await call('DELETE', `/api/albums/${a.json.id}`)).status, 200);
  });

  await test('an imported photo is described', async () => {
    dog = await importPicture(album, 'a.png', await picture('#c02020'));
    const d = (await described(dog)).description;
    assert.equal(d.effective, 'A dog outdoors.');
    assert.equal(d.provider, 'deepseek');
    assert.deepEqual(d.categories, []);
  });

  await test('an unusable answer is asked for again before OpenAI is used', async () => {
    badAnswers = 1;
    const before = seen.deepseek.length;
    tree = await importPicture(album, 'b.png', await picture('#20a020'));
    assert.equal((await described(tree)).description.provider, 'deepseek');
    assert.equal(seen.deepseek.length - before, 2);
    assert.equal(seen.openai.length, 0);
  });

  await test('OpenAI describes the photo when DeepSeek fails twice', async () => {
    badAnswers = 2;
    boat = await importPicture(album, 'c.png', await picture('#2020c0'));
    const d = (await described(boat)).description;
    assert.equal(d.provider, 'openai');
    assert.equal(d.effective, 'A boat outdoors.');
  });

  await test('a very tall image is described in overlapping pieces', async () => {
    const before = seen.deepseek.length;
    long = await importPicture(album, 'chat.png', await picture('#eeeeee', 1080, 9000));
    const d = (await described(long)).description;
    const calls = seen.deepseek.slice(before);
    const pieces = calls.filter((c) => c.size);
    assert.equal(calls.length, pieces.length + 1);
    assert.ok(pieces.length >= 5 && pieces.length <= 10, `${pieces.length} pieces`);
    assert.ok(pieces.every((c) => c.size.width === 1080 && c.size.height <= 2000), 'pieces stay readable');
    assert.ok(pieces.reduce((n, c) => n + c.size.height, 0) > 9000, 'pieces overlap and cover everything');
    assert.equal(d.effective, 'A long chat about a trip.');
    // Each piece repeats one line of the next; joined, every line is there once and in order.
    assert.equal(d.text, Array.from({ length: pieces.length + 1 }, (_, i) => `line ${i + 1}`).join('\n'));
  });

  await test('a photo of ordinary shape is sent whole', async () => {
    const before = seen.deepseek.length;
    await described(await importPicture(album, 'wide.png', await picture('#30c030', 2600, 1200)));
    assert.equal(seen.deepseek.length - before, 1);
  });

  await test('without n8n nothing is sent to it, and rules cannot be applied', async () => {
    assert.equal(seen.n8n.length, 0);
    assert.equal((await photo(dog)).processing.enrichment, undefined);
    assert.equal((await call('GET', '/api/health')).json.services.n8n, 'not_configured');
    assert.equal((await call('POST', '/api/processing/enrichment/reapply-rules')).status, 400);
  });

  await test('settings hide secrets and refuse unknown fields', async () => {
    const r = await call('PUT', '/api/settings', { n8n: { webhookUrl: `${n8n.url}/webhook/album-text`, secret: 'test-secret' } });
    assert.equal(r.status, 200);
    assert.equal(r.json.deepseek.apiKey.last4, '1234');
    assert.ok(!r.text.includes('test-deepseek-key') && !r.text.includes('test-secret'));
    assert.equal((await call('PUT', '/api/settings', { deepseek: { baseUrl: 'https://evil.example' } })).status, 400);
    assert.equal((await call('POST', '/api/settings/test-n8n')).json.ok, true);
  });

  await test('categories come from the rules, and filter browsing and search', async () => {
    assert.equal((await call('POST', '/api/processing/enrichment/reapply-rules')).json.queued, 5);
    assert.deepEqual((await sorted(dog)).description.categories, ['animals']);
    assert.deepEqual((await sorted(tree)).description.categories, ['nature']);
    await sorted(long);
    const page = (await call('GET', '/api/photos?category=animals')).json;
    assert.deepEqual([page.total, page.items.map((p) => p.id)], [1, [dog]]);
    assert.deepEqual((await call('POST', '/api/search', { query: 'outdoors', mode: 'words', category: 'nature' })).json.items.map((p) => p.filename).sort(), ['b.png', 'wide.png']);
    assert.equal((await call('GET', '/api/search/facets')).json.categories.find((c) => c.category === 'animals').count, 1);
  });

  await test('changed rules reach old photos without asking DeepSeek again', async () => {
    const before = seen.deepseek.length;
    const sent = seen.n8n.length;
    rules = { ...rules, water: ['boat'] };
    await call('POST', '/api/processing/enrichment/reapply-rules');
    await until('the new category', async () => (await photo(boat)).description.categories.includes('water'));
    await until('all photos', () => seen.n8n.length === sent + 5);
    assert.equal(seen.deepseek.length, before);
  });

  await test("the user's text survives a new AI description, which is sorted again", async () => {
    const sent = seen.n8n.length;
    await call('PATCH', `/api/photos/${dog}/description`, { manualCaption: 'Rex at the lake' });
    assert.equal((await call('POST', `/api/photos/${dog}/caption`)).status, 202);
    await until('the new run', () => seen.n8n.length > sent);
    const d = (await sorted(dog)).description;
    assert.equal(d.effective, 'Rex at the lake');
    assert.equal(d.ai, 'A dog outdoors.');
    assert.ok(!seen.n8n.some((r) => r.description.includes('Rex')), 'the user text never goes to n8n');
  });

  await test('search finds words, corrects typos, and falls back when Meaning is off', async () => {
    assert.equal((await call('POST', '/api/search', { query: 'rex', mode: 'words' })).json.items[0].id, dog);
    assert.deepEqual((await call('POST', '/api/search', { query: 'outdors', mode: 'words' })).json.corrections, [{ from: 'outdors', to: 'outdoors' }]);
    const both = (await call('POST', '/api/search', { query: 'boat', mode: 'both' })).json;
    assert.deepEqual([both.fallbackToWords, both.items[0].id], [true, boat]);
  });

  await test('an album is exported as a ZIP', async () => {
    const job = await call('POST', '/api/exports', { albumIds: [album] });
    await until('the ZIP', async () => (await call('GET', `/api/exports/${job.json.id}`)).json.state === 'completed');
    const zip = await fetch(`${base}/api/exports/${job.json.id}/download`);
    assert.equal(Buffer.from(await zip.arrayBuffer()).subarray(0, 2).toString(), 'PK');
  });

  await test('a deleted photo is gone from albums and search', async () => {
    assert.equal((await call('DELETE', `/api/photos/${boat}`)).status, 204);
    assert.equal((await call('GET', `/api/photos/${boat}`)).status, 404);
    assert.equal((await call('POST', '/api/search', { query: 'boat', mode: 'words' })).json.total, 0);
  });

  if (fs.existsSync(path.join(root, 'web/dist/index.html'))) {
    await test('the web app is served, and its pages open directly', async () => {
      const [home, page] = [await call('GET', '/'), await call('GET', '/photos/some-id')];
      assert.equal(home.status, 200);
      assert.equal(page.text, home.text);
      const script = /src="(\/assets\/[^"]+\.js)"/.exec(home.text)[1];
      assert.match((await call('GET', script)).headers.get('cache-control'), /immutable/);
    });
  } else console.log('SKIP  the web app is not built (pnpm build)');
} catch (err) {
  failed++;
  console.log(err);
} finally {
  app.kill('SIGTERM');
  await Promise.race([new Promise((r) => app.on('exit', r)), sleep(12_000)]);
  for (const s of [deepseek, openai, n8n]) s.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
}
if (failed) console.log(`\n${failed} test(s) failed. The app's log:\n${log.split('\n').slice(-40).join('\n')}`);
else console.log('\nAll tests passed.');
process.exit(failed ? 1 : 0);
