// Album health check — turns DeepSeek's answer into a Baserow row. Runs once for each item.
// If the AI call failed, the incident is still recorded with the raw signals and a fixed text.
const incident = $('Assess').item.json;
let ai = null;
try {
  const text = ($json.output ?? []).flatMap((o) => o.content ?? []).filter((c) => c.type === 'output_text').map((c) => c.text).join('');
  const a = JSON.parse(text);
  if (typeof a.title === 'string' && typeof a.summary === 'string' && typeof a.action === 'string') ai = a;
} catch {
  // fall through to the fixed text
}
const clip = (s, n) => String(s).slice(0, n);
return {
  json: {
    Title: clip(ai?.title ?? incident.signals.map((s) => s.code).join(', '), 120),
    Status: 'Open',
    Severity: incident.severity,
    Signals: incident.signals.map((s) => `[${s.severity}] ${s.text}`).join('\n'),
    Summary: clip(ai?.summary ?? 'AI summary unavailable; see the signals.', 1000),
    'Suggested action': clip(ai?.action ?? 'Check the signals above and the service logs.', 1000),
    Signature: incident.signature,
    Opened: incident.checkedAt,
    'AI model': ai ? String($json.model ?? '') : 'none',
  },
};
