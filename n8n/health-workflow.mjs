// Builds the "Album health check" workflow definition. deploy-health.mjs fills in the per-instance values.
//
// Every 5 minutes: probe the primary and replica APIs → read open incidents from Baserow → decide (assess-health.js)
//   new problem  → DeepSeek writes a plain-language summary and next steps → record an incident row in Baserow
//   problem gone → mark the open incident Resolved
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';

const code = (file) => fs.readFileSync(new URL(`./code/${file}`, import.meta.url), 'utf8');

export const HEALTH_WORKFLOW_NAME = 'Album health check';
export const DEEPSEEK_CREDENTIAL = 'DeepSeek API key';
export const BASEROW_CREDENTIAL = 'Baserow database token';

export const AI_INSTRUCTIONS = `You are the on-call assistant for Semantic Album, a photo library that runs on one computer.
Components: the primary API (port 3200: writes, imports, processing queues, search), a read-only replica (port 3201: serves
album and photo reads behind an HTTPS gateway), a local embedding server (vLLM with Qwen3-VL-Embedding-2B: needed for Meaning
search, search by image and indexing new photos) and a SQLite database. Word search and browsing work without the embedding server.
If the replica is down, the gateway sends its reads to the primary: users notice nothing, but there is no spare capacity left.
You receive failed health checks. Reply with JSON only: {"title": "<at most 80 characters>", "summary": "<2-3 sentences for the
album admin: what users will notice and what still works>", "action": "<1-3 concrete next steps, numbered>"}.
Use only the signals given. Do not invent causes; if the cause is unknown, say so.`;

/**
 * @param {{ minutes?: number, albumApi: string, replicaApi: string, baserowUrl: string, tableId: number, deepseekUrl: string, deepseekModel: string,
 *           credentials: { deepseek: { id: string, name: string }, baserow: { id: string, name: string } } }} c
 */
export function buildHealthWorkflow(c) {
  const rows = `${c.baserowUrl}/api/database/rows/table/${c.tableId}`;
  const baserowAuth = { httpHeaderAuth: c.credentials.baserow };
  const probe = (name, url, x) => ({
    id: randomUUID(),
    name,
    type: 'n8n-nodes-base.httpRequest',
    typeVersion: 4.2,
    position: [x, 0],
    onError: 'continueRegularOutput',
    parameters: { url, options: { timeout: 5000, response: { response: { fullResponse: true, neverError: true } } } },
  });
  const isAction = (name, action, x, y) => ({
    id: randomUUID(),
    name,
    type: 'n8n-nodes-base.if',
    typeVersion: 2.2,
    position: [x, y],
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [{ id: randomUUID(), leftValue: '={{ $json.action }}', rightValue: action, operator: { type: 'string', operation: 'equals' } }],
        combinator: 'and',
      },
      options: {},
    },
  });
  const nodes = [
    {
      id: randomUUID(),
      name: 'Every 5 minutes',
      notes: 'Interval set by deploy-health.mjs (HEALTH_INTERVAL_MINUTES, default 5).',
      type: 'n8n-nodes-base.scheduleTrigger',
      typeVersion: 1.2,
      position: [0, 0],
      parameters: { rule: { interval: [{ field: 'minutes', minutesInterval: c.minutes ?? 5 }] } },
    },
    probe('Check primary API', `${c.albumApi}/api/health`, 220),
    probe('Check replica API', `${c.replicaApi}/api/health`, 440),
    {
      id: randomUUID(),
      name: 'Open incidents',
      type: 'n8n-nodes-base.httpRequest',
      typeVersion: 4.2,
      position: [660, 0],
      // No onError: if open incidents cannot be read, the run stops (and shows as failed) rather than opening duplicates.
      parameters: {
        url: `${rows}/?user_field_names=true&size=200`,
        authentication: 'genericCredentialType',
        genericAuthType: 'httpHeaderAuth',
        options: { timeout: 10000 },
      },
      credentials: baserowAuth,
    },
    { id: randomUUID(), name: 'Assess', type: 'n8n-nodes-base.code', typeVersion: 2, position: [880, 0], parameters: { jsCode: code('assess-health.js') } },
    isAction('New problem?', 'open', 1100, -120),
    isAction('Problem gone?', 'resolve', 1100, 120),
    {
      id: randomUUID(),
      name: 'Build AI request',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [1320, -120],
      parameters: {
        mode: 'runOnceForEachItem',
        jsCode: `const MODEL = ${JSON.stringify(c.deepseekModel)};\nconst INSTRUCTIONS = ${JSON.stringify(AI_INSTRUCTIONS)};\n${code('build-ai-request.js')}`,
      },
    },
    {
      id: randomUUID(),
      name: 'Explain with DeepSeek',
      type: 'n8n-nodes-base.httpRequest',
      typeVersion: 4.2,
      position: [1540, -120],
      onError: 'continueRegularOutput',
      parameters: {
        method: 'POST',
        url: `${c.deepseekUrl}/responses`,
        authentication: 'genericCredentialType',
        genericAuthType: 'httpHeaderAuth',
        sendBody: true,
        specifyBody: 'json',
        jsonBody: '={{ JSON.stringify($json.body) }}',
        options: { timeout: 60000 },
      },
      credentials: { httpHeaderAuth: c.credentials.deepseek },
    },
    { id: randomUUID(), name: 'Read AI answer', type: 'n8n-nodes-base.code', typeVersion: 2, position: [1760, -120], parameters: { mode: 'runOnceForEachItem', jsCode: code('read-ai-answer.js') } },
    {
      id: randomUUID(),
      name: 'Record incident',
      type: 'n8n-nodes-base.httpRequest',
      typeVersion: 4.2,
      position: [1980, -120],
      parameters: {
        method: 'POST',
        url: `${rows}/?user_field_names=true`,
        authentication: 'genericCredentialType',
        genericAuthType: 'httpHeaderAuth',
        sendBody: true,
        specifyBody: 'json',
        jsonBody: '={{ JSON.stringify($json) }}',
        options: {},
      },
      credentials: baserowAuth,
    },
    {
      id: randomUUID(),
      name: 'Mark resolved',
      type: 'n8n-nodes-base.httpRequest',
      typeVersion: 4.2,
      position: [1320, 120],
      parameters: {
        method: 'PATCH',
        url: `=${rows}/{{ $json.rowId }}/?user_field_names=true`,
        authentication: 'genericCredentialType',
        genericAuthType: 'httpHeaderAuth',
        sendBody: true,
        specifyBody: 'json',
        jsonBody: "={{ JSON.stringify({ Status: 'Resolved', Resolved: $now.toISO() }) }}",
        options: {},
      },
      credentials: baserowAuth,
    },
  ];

  const link = (node) => ({ node, type: 'main', index: 0 });
  const connections = {
    'Every 5 minutes': { main: [[link('Check primary API')]] },
    'Check primary API': { main: [[link('Check replica API')]] },
    'Check replica API': { main: [[link('Open incidents')]] },
    'Open incidents': { main: [[link('Assess')]] },
    Assess: { main: [[link('New problem?'), link('Problem gone?')]] },
    'New problem?': { main: [[link('Build AI request')], []] },
    'Build AI request': { main: [[link('Explain with DeepSeek')]] },
    'Explain with DeepSeek': { main: [[link('Read AI answer')]] },
    'Read AI answer': { main: [[link('Record incident')]] },
    'Problem gone?': { main: [[link('Mark resolved')], []] },
  };
  return { name: HEALTH_WORKFLOW_NAME, nodes, connections, settings: { executionOrder: 'v1' } };
}
