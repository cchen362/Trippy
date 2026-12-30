import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import { integrationsApi } from '../../services/integrationsApi.js';
import { friendlyError } from '../../utils/apiError.js';
import ModalShell from '../shell/ModalShell.jsx';
import ClientSetup from './ClientSetup.jsx';
import CopyBlock from './CopyBlock.jsx';
import TokenRow from './TokenRow.jsx';
import { TOKEN_PLACEHOLDER } from './clients.js';

const EXPIRY_OPTIONS = [
  { value: 30, label: '30 days' },
  { value: 90, label: '90 days' },
  { value: 365, label: '1 year' },
  { value: null, label: 'No expiry' },
];

const DEFAULT_SCOPES = ['trips:read'];
const DEFAULT_EXPIRY = 90;

function emptyForm() {
  return { name: '', scopes: [...DEFAULT_SCOPES], expiresInDays: DEFAULT_EXPIRY };
}

export default function IntegrationsPanel({ open, onRequestClose }) {
  const [view, setView] = useState('list'); // 'list' | 'create' | 'reveal' | 'connect'
  const [setup, setSetup] = useState(null); // null until loaded
  const [connectName, setConnectName] = useState('');
  const [tokens, setTokens] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // Plan 28 W5.6: one confirmId does double duty for both Revoke (live rows)
  // and Delete (revoked rows) — a row only ever shows one of the two actions,
  // so the id alone disambiguates which confirm is pending.
  const [confirmId, setConfirmId] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [revealToken, setRevealToken] = useState('');
  const bodyRef = useRef(null);

  const load = async () => {
    setLoading(true);
    setError('');
    const [setupResult, listResult] = await Promise.allSettled([
      integrationsApi.setup(),
      integrationsApi.list(),
    ]);
    if (setupResult.status === 'fulfilled') setSetup(setupResult.value);
    if (listResult.status === 'fulfilled') setTokens(listResult.value.tokens || []);
    const failed = [listResult, setupResult].find((result) => result.status === 'rejected');
    if (failed) setError(friendlyError(failed.reason));
    setLoading(false);
  };

  useEffect(() => {
    if (open) load();
  }, [open]);

  useEffect(() => {
    if (!open) {
      setView('list');
      setConnectName('');
      setConfirmId(null);
      setForm(emptyForm());
      setRevealToken('');
      setError('');
    }
  }, [open]);

  // The sheet's scroll position outlives a view change; each view starts at its top.
  useLayoutEffect(() => {
    if (bodyRef.current) bodyRef.current.parentElement.scrollTop = 0;
  }, [view]);

  const toggleScope = (value) => {
    setForm((current) => ({
      ...current,
      scopes: current.scopes.includes(value)
        ? current.scopes.filter((s) => s !== value)
        : [...current.scopes, value],
    }));
  };

  const handleCreate = async () => {
    setSaving(true);
    setError('');
    try {
      const response = await integrationsApi.create({
        name: form.name.trim(),
        scopes: form.scopes,
        expiresInDays: form.expiresInDays,
      });
      setRevealToken(response.token);
      setView('reveal');
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleRevoke = async (id) => {
    setSaving(true);
    setError('');
    try {
      await integrationsApi.revoke(id);
      setConfirmId(null);
      await load();
    } catch (err) {
      setError(friendlyError(err));
      setConfirmId(null);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    setSaving(true);
    setError('');
    try {
      await integrationsApi.remove(id);
      setConfirmId(null);
      await load();
    } catch (err) {
      setError(friendlyError(err));
      setConfirmId(null);
    } finally {
      setSaving(false);
    }
  };

  const handleDone = () => {
    setRevealToken('');
    setView('list');
    load();
  };

  const openCreate = () => {
    setForm(emptyForm());
    setError('');
    setView('create');
  };

  const openConnect = (name) => {
    setConnectName(name);
    setConfirmId(null);
    setView('connect');
  };

  const scopes = setup?.scopes ?? [];
  const scopeTitles = Object.fromEntries(scopes.map((scope) => [scope.name, scope.title]));
  const createBlocked = saving || !form.name.trim() || form.scopes.length === 0;

  return (
    <ModalShell
      open={open}
      onRequestClose={onRequestClose}
      zBase={240}
      eyebrow="Integrations"
      headline="Connect an assistant"
      maxWidth="xl"
    >
      <div ref={bodyRef} className="integration-panel">
      {view === 'list' && (
        <div className="space-y-5">
          <p className="font-body text-lg" style={{ color: 'var(--cream-dim)' }}>
            An assistant you trust can read your trips and, if you allow it, change them.
            Each one connects with its own token, which you can revoke at any time.
          </p>

          {setup && (setup.address ? (
            <div>
              <span className="modal-label">Address</span>
              <CopyBlock value={setup.address} label="Copy address" />
            </div>
          ) : (
            <p className="font-body text-lg" style={{ color: 'var(--cream-dim)' }}>
              Connecting is switched off on this server.
            </p>
          ))}

          {loading ? (
            <p className="font-mono text-[11px] tracking-[0.22em] uppercase" style={{ color: 'var(--cream-mute)' }}>
              Loading tokens...
            </p>
          ) : tokens.length === 0 ? (
            <p className="font-body text-lg" style={{ color: 'var(--cream-mute)' }}>
              Nothing connected yet. Create a token, and Trippy shows you how to connect with it.
            </p>
          ) : (
            <div className="integration-list">
              {tokens.map((tok) => (
                <TokenRow
                  key={tok.id}
                  token={tok}
                  scopeTitles={scopeTitles}
                  confirming={confirmId === tok.id}
                  saving={saving}
                  onConnect={setup ? () => openConnect(tok.name) : null}
                  onAskConfirm={() => setConfirmId(tok.id)}
                  onCancel={() => setConfirmId(null)}
                  onRevoke={() => handleRevoke(tok.id)}
                  onDelete={() => handleDelete(tok.id)}
                />
              ))}
            </div>
          )}

          {error && <p className="modal-danger-text font-mono text-[11px]">{error}</p>}

          <button
            type="button"
            onClick={openCreate}
            disabled={!setup}
            className="modal-action w-full sm:w-auto"
            style={{ opacity: setup ? 1 : 0.5 }}
          >
            New token
          </button>
        </div>
      )}

      {view === 'create' && (
        <div className="space-y-5">
          <label className="block">
            <span className="modal-label">Name</span>
            <input
              className="modal-input"
              type="text"
              value={form.name}
              maxLength={64}
              placeholder="claude-code-laptop"
              onChange={(e) => setForm((current) => ({ ...current, name: e.target.value }))}
            />
          </label>

          <div>
            <span className="modal-label">What it may do</span>
            <div className="integration-list">
              {scopes.map((scope) => (
                <label key={scope.name} className="integration-item flex items-start gap-3 px-4 py-3">
                  <input
                    type="checkbox"
                    className="mt-1 shrink-0"
                    checked={form.scopes.includes(scope.name)}
                    onChange={() => toggleScope(scope.name)}
                    style={{ width: 18, height: 18, accentColor: 'var(--cream)', colorScheme: 'dark' }}
                  />
                  <span className="min-w-0">
                    <span className="block font-body text-lg leading-snug" style={{ color: 'var(--cream)' }}>
                      {scope.title}
                    </span>
                    <span className="block font-body text-base leading-snug" style={{ color: 'var(--cream-dim)' }}>
                      {scope.sentence}
                    </span>
                    <span className="block font-mono text-[10px] mt-1 break-all" style={{ color: 'var(--cream-mute)' }}>
                      {scope.name}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div>
            <span className="modal-label">Expires</span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {EXPIRY_OPTIONS.map((opt) => {
                const selected = form.expiresInDays === opt.value;
                return (
                  <button
                    key={String(opt.value)}
                    type="button"
                    onClick={() => setForm((current) => ({ ...current, expiresInDays: opt.value }))}
                    aria-pressed={selected}
                    className="min-h-[44px] rounded-xl border px-3 py-2 font-mono text-[10px] tracking-[0.18em] uppercase"
                    style={{
                      borderColor: selected ? 'var(--gold)' : 'var(--obsidian-border)',
                      color: selected ? 'var(--gold)' : 'var(--cream-dim)',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {error && <p className="modal-danger-text font-mono text-[11px]">{error}</p>}

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setView('list')}
              disabled={saving}
              className="integration-btn integration-quiet w-full sm:w-auto"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleCreate}
              disabled={createBlocked}
              className="modal-action w-full sm:w-auto"
              style={{ opacity: createBlocked ? 0.5 : 1 }}
            >
              {saving ? 'Creating…' : 'Create'}
            </button>
          </div>
        </div>
      )}

      {view === 'reveal' && (
        <div className="space-y-5">
          <div>
            <p className="modal-label">Your new token</p>
            <CopyBlock value={revealToken} label="Copy token" primary />
          </div>

          <p className="font-body text-lg" style={{ color: 'var(--cream-dim)' }}>
            Copy it now. Trippy keeps only a fingerprint of this token and cannot show
            it again.
          </p>

          <div>
            <p className="modal-label">Connect with it</p>
            <ClientSetup address={setup?.address ?? null} token={revealToken} />
          </div>

          <button type="button" onClick={handleDone} className="integration-btn integration-quiet w-full sm:w-auto">
            Done
          </button>
        </div>
      )}

      {view === 'connect' && (
        <div className="space-y-5">
          <button type="button" onClick={() => setView('list')} className="integration-btn integration-quiet -ml-3">
            <ChevronLeft size={14} aria-hidden="true" />
            Back
          </button>
          <p className="font-body text-lg break-words" style={{ color: 'var(--cream)' }}>
            {connectName}
          </p>
          <p className="font-body text-lg" style={{ color: 'var(--cream-dim)' }}>
            Trippy cannot show this token again. Where a step says {TOKEN_PLACEHOLDER}, put the one
            you copied. If you no longer have it, create a new token.
          </p>
          <ClientSetup address={setup?.address ?? null} />
        </div>
      )}
      </div>
    </ModalShell>
  );
}
