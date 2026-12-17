-- Both providers are called at their official addresses (src/infra/settings/env.ts), so the addresses saved here are
-- no longer read; they are reset so that no other address stays behind. The n8n request limit is now fixed in code.
UPDATE model_config SET deepseek_base_url = 'https://api.deepseek.com', openai_base_url = 'https://api.openai.com/v1';
-- The n8n workflow has a new contract and address; setup.mjs connects it again.
UPDATE model_config SET n8n_webhook_url = NULL;
