// Album health check — decides what changed since the last run. Runs once for all items.
// Inputs: the two health probes and the open incidents in Baserow. Output: one item per action,
//   { action: 'open', signature, severity, signals } — a new problem to explain and record
//   { action: 'resolve', rowId }                     — an open incident whose problem is gone
// Severity comes from fixed rules here; the AI only explains (see read-ai-answer.js).
const probe = (name) => {
  const r = $(name).first().json;
  if (r.error) return { reachable: false, detail: String(r.error.message ?? r.error).slice(0, 200) };
  const body = r.body ?? r;
  return { reachable: (r.statusCode ?? 200) < 500 || !!body?.services, status: r.statusCode ?? 200, body };
};
const primary = probe('Check primary API');
const replica = probe('Check replica API');

const signals = [];
const add = (code, severity, text) => signals.push({ code, severity, text });
if (!primary.reachable) add('primary_down', 'critical', `Primary API (127.0.0.1:3200) did not answer: ${primary.detail}`);
else {
  const s = primary.body?.services ?? {};
  if (s.database && s.database !== 'ok') add('database', 'critical', `Database check: ${s.database}`);
  if (s.embedding && !['ok', 'disabled'].includes(s.embedding)) add('embedding', 'warning', `Embedding server (vLLM, Qwen3-VL-Embedding-2B): ${s.embedding}`);
}
if (!replica.reachable) add('replica_down', 'warning', `Read-only replica (127.0.0.1:3201) did not answer: ${replica.detail}`);

const signature = signals.map((s) => s.code).sort().join('+');
const open = $('Open incidents').all()
  .flatMap((i) => i.json.results ?? [])
  .filter((row) => (row.Status?.value ?? row.Status) === 'Open');

const out = [];
for (const row of open) if (row.Signature !== signature) out.push({ json: { action: 'resolve', rowId: row.id } });
if (signals.length && !open.some((row) => row.Signature === signature)) {
  const severity = signals.some((s) => s.severity === 'critical') ? 'critical' : 'warning';
  out.push({ json: { action: 'open', signature, severity, signals, checkedAt: new Date().toISOString() } });
}
return out;
