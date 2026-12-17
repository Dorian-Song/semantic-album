#!/usr/bin/env node
// Sets up the low-code side of Semantic Album: the tables in Baserow and the workflow in n8n, then connects the app.
//
//   node n8n/setup.mjs            set up, or update after a change; safe to repeat
//   node n8n/setup.mjs --share    also make read-only public links to both tables. Anyone with a link can read every
//                                 description in the table, so use it with the demo library only.
//
// Reads and writes Album/.env. Before the first run: start n8n (docker compose up -d), create an API key there
// (Settings → n8n API) as N8N_API_KEY, and register at https://baserow.io. The script asks for the Baserow e-mail and
// password once, to create the tables and an access token; only the token is saved.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import readline from 'node:readline/promises';
import { Writable } from 'node:stream';
import { buildWorkflow, DELETE_PATH, TEXT_PATH, WORKFLOW_NAME } from './workflow.mjs';

const ENV_FILE = new URL('../Album/.env', import.meta.url);
if (!fs.existsSync(ENV_FILE)) throw new Error('Album/.env does not exist yet; run `pnpm start` in Album/ once');
process.loadEnvFile(ENV_FILE);
const env = process.env;
const share = process.argv.includes('--share');

function saveEnv(values) {
  let text = fs.readFileSync(ENV_FILE, 'utf8');
  for (const [name, value] of Object.entries(values)) {
    env[name] = String(value);
    const line = `${name}=${value}`;
    const pattern = new RegExp(`^${name}=.*$`, 'm');
    text = pattern.test(text) ? text.replace(pattern, () => line) : `${text.replace(/\n*$/, '\n')}${line}\n`;
  }
  fs.writeFileSync(ENV_FILE, text, { mode: 0o600 });
}

async function request(service, method, url, headers, body) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${service}: ${method} ${new URL(url).pathname} answered ${res.status}: ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
}

async function ask(question, hidden = false) {
  const output = new Writable({ write: (chunk, _enc, done) => (output.muted || process.stdout.write(chunk), done()) });
  const rl = readline.createInterface({ input: process.stdin, output, terminal: true });
  const reply = rl.question(question);
  output.muted = hidden;
  const value = (await reply).trim();
  rl.close();
  if (hidden) process.stdout.write('\n');
  return value;
}

// ---------- Baserow ----------

const baserowUrl = (env.BASEROW_URL || 'https://api.baserow.io').replace(/\/$/, '');
/** The website that shows public views; on a self-hosted Baserow it is the same address as the API. */
const baserowWeb = baserowUrl === 'https://api.baserow.io' ? 'https://baserow.io' : baserowUrl;
const DATABASE = 'Semantic Album';

async function setUpBaserow() {
  const email = env.BASEROW_EMAIL || (await ask('Baserow e-mail: '));
  const password = env.BASEROW_PASSWORD || (await ask('Baserow password: ', true));
  const { access_token: jwt } = await request('Baserow', 'POST', `${baserowUrl}/api/user/token-auth/`, {}, { email, password });
  const api = (method, path, body) => request('Baserow', method, `${baserowUrl}/api${path}`, { Authorization: `JWT ${jwt}` }, body);

  const [workspace] = await api('GET', '/workspaces/');
  if (!workspace) throw new Error('This Baserow account has no workspace yet; open Baserow once in the browser');
  const apps = await api('GET', `/applications/workspace/${workspace.id}/`);
  const database = apps.find((a) => a.type === 'database' && a.name === DATABASE) ?? (await api('POST', `/applications/workspace/${workspace.id}/`, { type: 'database', name: DATABASE, init_with_data: false }));
  const tables = await api('GET', `/database/tables/database/${database.id}/`);

  let rules = tables.find((t) => t.name === 'Category rules');
  if (!rules) {
    const rows = Object.entries(JSON.parse(fs.readFileSync(new URL('./rules.json', import.meta.url), 'utf8')));
    rules = await api('POST', `/database/tables/database/${database.id}/`, { name: 'Category rules', data: [['Category', 'Words'], ...rows], first_row_header: true });
    console.log(`Baserow: created "Category rules" with ${rows.length} rules`);
  }
  let photos = tables.find((t) => t.name === 'Photos');
  if (!photos) {
    photos = await api('POST', `/database/tables/database/${database.id}/`, { name: 'Photos', data: [['Description', 'Tags', 'Photo ID']], first_row_header: true });
    await api('POST', `/database/fields/table/${photos.id}/`, { name: 'Categories', type: 'link_row', link_row_table_id: rules.id, has_related_field: true });
    console.log('Baserow: created "Photos"');
  }
  if (!env.BASEROW_TOKEN) {
    const token = await api('POST', '/database/tokens/', { name: 'Semantic Album', workspace: workspace.id });
    saveEnv({ BASEROW_TOKEN: token.key });
  }
  saveEnv({ BASEROW_URL: baserowUrl, BASEROW_TABLE_RULES: rules.id, BASEROW_TABLE_PHOTOS: photos.id });

  if (share) {
    for (const table of [photos, rules]) {
      const [view] = (await api('GET', `/database/views/table/${table.id}/`)).filter((v) => v.type === 'grid');
      // A public view shows only the columns marked visible in it, and none are by default.
      const columns = await api('GET', `/database/fields/table/${table.id}/`);
      await api('PATCH', `/database/views/${view.id}/field-options/`, { field_options: Object.fromEntries(columns.map((c) => [c.id, { hidden: false }])) });
      const shared = await api('PATCH', `/database/views/${view.id}/`, { public: true });
      console.log(`Baserow: anyone can read "${table.name}" at ${baserowWeb}/public/grid/${shared.slug}`);
    }
  }
}

if (share || !env.BASEROW_TOKEN || !env.BASEROW_TABLE_RULES || !env.BASEROW_TABLE_PHOTOS) await setUpBaserow();
const columns = await request('Baserow', 'GET', `${baserowUrl}/api/database/fields/table/${env.BASEROW_TABLE_PHOTOS}/`, { Authorization: `Token ${env.BASEROW_TOKEN}` });
const fields = Object.fromEntries(columns.map((f) => [f.name, f.id]));
for (const name of ['Description', 'Tags', 'Categories', 'Photo ID']) if (!fields[name]) throw new Error(`The Photos table in Baserow has no "${name}" column`);

// ---------- n8n ----------

const n8nUrl = (env.N8N_BASE_URL || 'http://localhost:5678').replace(/\/$/, '');
if (!env.N8N_API_KEY) throw new Error('Set N8N_API_KEY in Album/.env (in n8n: Settings → n8n API)');
const n8n = (method, path, body) => request('n8n', method, `${n8nUrl}/api/v1${path}`, { 'X-N8N-API-KEY': env.N8N_API_KEY }, body);

const existing = (await n8n('GET', `/workflows?limit=100&name=${encodeURIComponent(WORKFLOW_NAME)}`)).data.find((w) => w.name === WORKFLOW_NAME && !w.isArchived);
const deployed = existing && (await n8n('GET', `/workflows/${existing.id}`));
/** Reuses the credential the deployed workflow has, with the current values. */
async function credential(type, name, data) {
  const old = deployed?.nodes.find((x) => x.credentials?.[type])?.credentials[type].id;
  const saved = old ? await n8n('PATCH', `/credentials/${old}`, { name, type, data }) : await n8n('POST', '/credentials', { name, type, data });
  return { id: saved.id ?? old, name };
}
const secret = randomBytes(24).toString('base64url');
const definition = buildWorkflow({
  webhook: await credential('httpHeaderAuth', 'Album webhook secret', { name: 'X-Album-Secret', value: secret }),
  baserow: await credential('baserowTokenApi', 'Album Baserow token', { host: baserowUrl, token: env.BASEROW_TOKEN }),
  rules: { table: Number(env.BASEROW_TABLE_RULES) },
  photos: { table: Number(env.BASEROW_TABLE_PHOTOS), fields },
});
const workflow = existing ? await n8n('PUT', `/workflows/${existing.id}`, definition) : await n8n('POST', '/workflows', definition);
await n8n('POST', `/workflows/${workflow.id}/publish`);
console.log(`n8n: ${existing ? 'updated' : 'created'} the workflow "${WORKFLOW_NAME}"`);
// A copy for review and for importing by hand. It names credentials but holds no secrets.
fs.writeFileSync(new URL('./album-text.workflow.json', import.meta.url), `${JSON.stringify(definition, null, 2)}\n`);

// ---------- try it, then connect the app ----------

const webhookUrl = `${n8nUrl}/webhook/${TEXT_PATH}`;
const hook = (path, body) => request('workflow', 'POST', `${n8nUrl}/webhook/${path}`, { 'X-Album-Secret': secret }, body);
await new Promise((r) => setTimeout(r, 1500));
const probe = { photoId: 'setup-check', description: 'two dogs run along a beach', tags: ['Dogs', 'sea'] };
const first = await hook(TEXT_PATH, probe);
await hook(TEXT_PATH, probe); // the second time it must update the record, not add another
const { deleted } = await hook(DELETE_PATH, { photoId: probe.photoId });
console.log(`Test: "${first.description}" is in ${first.categories.join(', ') || 'no category'}; ${deleted} record written and deleted`);
if (deleted !== 1) throw new Error(`expected one record for the test photo, found ${deleted}`);

const app = `http://127.0.0.1:${env.PORT || 3200}`;
const connected = await request('Semantic Album', 'PUT', `${app}/api/settings`, {}, { n8n: { webhookUrl, secret } }).catch(() => null);
if (connected) console.log('Semantic Album is connected. On its Settings page, "Apply rules to all photos" sorts the photos it already has.');
else console.log(`Semantic Album is not running at ${app}. Start it and run this again, or enter these on its Settings page:\n  Webhook URL: ${webhookUrl}\n  Secret: ${secret}`);
