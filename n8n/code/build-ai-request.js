// Album health check — builds the DeepSeek request for a new problem. Runs once for each item.
// MODEL and INSTRUCTIONS are prepended by health-workflow.mjs. Only the health signals are sent: no photos, no library data.
const facts = { severity: $json.severity, signals: $json.signals, checkedAt: $json.checkedAt };
return {
  json: {
    body: {
      model: MODEL,
      instructions: INSTRUCTIONS,
      input: [{ role: 'user', content: [{ type: 'input_text', text: JSON.stringify(facts) }] }],
      text: { format: { type: 'json_object' } },
      reasoning: { effort: 'none' },
      max_output_tokens: 400,
      temperature: 0.1,
    },
  },
};
