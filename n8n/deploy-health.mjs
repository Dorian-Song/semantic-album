#!/usr/bin/env node
// Deploys the "Album health check" workflow to n8n through its public API and publishes it.
//
//   node n8n/deploy-health.mjs
//
// Reads the repository .env (Album/.env): N8N_BASE_URL, N8N_API_KEY, DEEPSEEK_API_KEY, BASEROW_URL, BASEROW_TOKEN,
// BASEROW_TABLE_INCIDENTS (written by baserow/app/build-app.mjs), API_PORT, REPLICA_PORT, and optionally
// DEEPSEEK_BASE_URL, DEEPSEEK_MODEL and HEALTH_INTERVAL_MINUTES (default 5).
// n8n must reach the backend on 127.0.0.1, so n8n/compose.yaml uses host networking.
// Safe to repeat: the workflow and its two credentials are reused (found through the existing workflow's nodes).
import fs from 'node:fs';
import { BASEROW_CREDENTIAL, buildHealthWorkflow, DEEPSEEK_CREDENTIAL, HEALTH_WORKFLOW_NAME } from './health-workflow.mjs';

const env = { ...process.env };
for (const line of fs.readFileSync(new URL('../Album/.env', import.meta.url), 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m && env[m[1]] === undefined) env[m[1]] = m[2];
}
for (const name of ['N8N_API_KEY', 'DEEPSEEK_API_KEY', 'BASEROW_URL', 'BASEROW_TOKEN', 'BASEROW_TABLE_INCIDENTS']) {
  if (!env[name]) {
    console.error(`${name} is not set in Album/.env`);
    process.exit(1);
  }
}
const n8nBase = (env.N8N_BASE_URL || 'http://localhost:5678').replace(/\/$/, '');

async function n8n(method, path, body) {
  const res = await fetch(`${n8nBase}/api/v1${path}`, {
    method,
    headers: { 'X-N8N-API-KEY': env.N8N_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`n8n ${method} ${path} → ${res.status}: ${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : null;
}

const workflows = (await n8n('GET', '/workflows?limit=100')).data;
const existing = workflows.find((w) => w.name === HEALTH_WORKFLOW_NAME && !w.isArchived);
const full = existing ? await n8n('GET', `/workflows/${existing.id}`) : null;
const credOf = (node) => full?.nodes.find((n) => n.name === node)?.credentials?.httpHeaderAuth?.id;

async function credential(name, id, header, value) {
  const body = { name, type: 'httpHeaderAuth', data: { name: header, value } };
  const c = id ? await n8n('PATCH', `/credentials/${id}`, body) : await n8n('POST', '/credentials', body);
  console.log(`${id ? 'updated' : 'created'} credential "${name}"`);
  return { id: c?.id ?? id, name };
}
const deepseek = await credential(DEEPSEEK_CREDENTIAL, credOf('Explain with DeepSeek'), 'Authorization', `Bearer ${env.DEEPSEEK_API_KEY}`);
const baserow = await credential(BASEROW_CREDENTIAL, credOf('Record incident'), 'Authorization', `Token ${env.BASEROW_TOKEN}`);

const definition = buildHealthWorkflow({
  minutes: Number(env.HEALTH_INTERVAL_MINUTES || 5),
  albumApi: `http://127.0.0.1:${env.API_PORT || 3200}`,
  replicaApi: `http://127.0.0.1:${env.REPLICA_PORT || 3201}`,
  baserowUrl: env.BASEROW_URL.replace(/\/$/, ''),
  tableId: Number(env.BASEROW_TABLE_INCIDENTS),
  deepseekUrl: (env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/$/, ''),
  deepseekModel: env.DEEPSEEK_MODEL || 'deepseek-flash',
  credentials: { deepseek, baserow },
});
const workflow = existing ? await n8n('PUT', `/workflows/${existing.id}`, definition) : await n8n('POST', '/workflows', definition);
await n8n('POST', `/workflows/${workflow.id}/publish`);
console.log(`${existing ? 'updated' : 'created'} and published "${HEALTH_WORKFLOW_NAME}" (${workflow.id}), every ${definition.nodes[0].parameters.rule.interval[0].minutesInterval} min`);

// Reviewable copy without secrets (credentials are referenced by id only).
fs.writeFileSync(new URL('./workflows/album-health-check.json', import.meta.url), JSON.stringify(definition, null, 2) + '\n');
