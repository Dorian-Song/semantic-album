import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { ServiceState } from '../../api/health';
import { reapplyRules } from '../../api/processing';
import { testN8n, updateSettings, type N8nTestResult, type Settings, type SettingsUpdate } from '../../api/settings';
import { Icon } from '../common/Icon';
import { FormError } from '../common/states';
import { SecretField } from './SecretField';
import { FormRow, SettingsCard, StatusPill } from './SettingsCard';

/** Optional: categories from the rules table in Baserow, applied by the n8n "Album text" workflow. */
export function CategorySettings({ settings, service }: { settings: Settings; service: ServiceState | undefined }) {
  const qc = useQueryClient();
  const [url, setUrl] = useState(settings.n8n.webhookUrl ?? '');
  const [secret, setSecret] = useState<string | undefined>(undefined);
  const [saved, setSaved] = useState(false);
  const [result, setResult] = useState<N8nTestResult | null>(null);

  const save = useMutation({
    mutationFn: (u: SettingsUpdate) => updateSettings(u),
    onSuccess: (s) => {
      qc.setQueryData(['settings'], s);
      void qc.invalidateQueries({ queryKey: ['processing'] });
      void qc.invalidateQueries({ queryKey: ['health'] });
      setSecret(undefined);
      setSaved(true);
    },
  });
  const test = useMutation({ mutationFn: testN8n, onSuccess: setResult, onError: (e) => setResult({ ok: false, message: (e as Error).message }) });
  const apply = useMutation({ mutationFn: reapplyRules, onSuccess: () => void qc.invalidateQueries({ queryKey: ['processing'] }) });
  const connected = !!settings.n8n.webhookUrl && settings.n8n.secret.saved;
  const status = !connected ? (
    <StatusPill tone="off">Not connected</StatusPill>
  ) : service === 'ok' ? (
    <StatusPill tone="ok">Connected</StatusPill>
  ) : (
    <StatusPill tone="warn">Not reachable</StatusPill>
  );

  return (
    <SettingsCard id="categories-heading" icon="workflow" title="Categories" subtitle="Rules in a Baserow table, applied by an n8n workflow. Optional." status={status}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          setResult(null);
          save.mutate({ n8n: { webhookUrl: url.trim() || null, ...(secret !== undefined ? { secret } : {}) } });
        }}
      >
        <FormRow label="Webhook URL" htmlFor="n8n-url">
          <input id="n8n-url" value={url} onChange={(e) => (setSaved(false), setUrl(e.target.value))} placeholder="http://localhost:5678/webhook/album-text" spellCheck={false} />
        </FormRow>
        <FormRow label="Secret" htmlFor="n8n-secret">
          <SecretField
            id="n8n-secret"
            state={settings.n8n.secret}
            value={secret}
            onChange={(v) => (setSaved(false), setSecret(v))}
            onRemove={() => save.mutate({ n8n: { secret: null } })}
            busy={save.isPending}
          />
        </FormRow>
        <div className="test-row">
          <button type="button" className="btn btn-soft" disabled={!connected || test.isPending} onClick={() => test.mutate()}>
            <Icon name="refresh" size={16} /> {test.isPending ? 'Testing…' : 'Test connection'}
          </button>
          <button type="button" className="btn btn-soft" disabled={!connected || apply.isPending} onClick={() => apply.mutate()}>
            <Icon name="workflow" size={16} /> Apply rules to all photos
          </button>
          <div role="status">
            {result?.ok && (
              <p className="test-ok small">
                <Icon name="checkCircle" size={16} /> Works: “{result.description}” is in {result.categories.join(', ') || 'no category'}.
              </p>
            )}
            {result && !result.ok && <p className="form-error small">{result.message}</p>}
            {apply.isSuccess && <p className="muted small">Sorting {apply.data.queued.toLocaleString()} photos again.</p>}
          </div>
        </div>
        <FormError error={save.error ?? apply.error} />
        <div className="form-actions">
          {saved && !save.isPending && (
            <span className="test-ok small" role="status">
              <Icon name="check" size={16} /> Saved
            </span>
          )}
          <button type="submit" className="btn btn-primary" disabled={save.isPending}>
            <Icon name="check" /> {save.isPending ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </SettingsCard>
  );
}
