import { tokenState } from './tokenState.js';

function formatDate(iso) {
  return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function timeAgo(iso) {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function expiryNotice(token, { state, daysLeft }) {
  if (state === 'expired') {
    return `Expired on ${formatDate(token.expiresAt)}. Create a new token to connect again.`;
  }
  if (state === 'expiring') {
    const days = daysLeft === 1 ? '1 day' : `${daysLeft} days`;
    return `Expires in ${days}, on ${formatDate(token.expiresAt)}. Create a new token and swap it in before then.`;
  }
  return null;
}

function datesLine(token, state) {
  if (state === 'revoked') return `revoked ${formatDate(token.revokedAt)}`;
  const expires = state === 'expired'
    ? null
    : `expires ${token.expiresAt ? formatDate(token.expiresAt) : 'never'}`;
  return [
    `created ${formatDate(token.createdAt)}`,
    expires,
    `last used ${token.lastUsedAt ? timeAgo(token.lastUsedAt) : 'never'}`,
  ].filter(Boolean).join(' · ');
}

export default function TokenRow({
  token, scopeTitles, confirming, saving, onConnect, onAskConfirm, onCancel, onRevoke, onDelete,
}) {
  const status = tokenState(token, Date.now());
  const { state } = status;
  const revoked = state === 'revoked';
  const notice = expiryNotice(token, status);
  const dim = revoked || state === 'expired' ? 0.5 : 1;
  const canConnect = Boolean(onConnect) && (state === 'live' || state === 'expiring');

  return (
    <div className="integration-item px-4 pt-3 pb-2">
      <div className="min-w-0" style={{ opacity: dim }}>
        <p className="font-body text-lg break-words" style={{ color: 'var(--cream)' }}>
          {token.name}
        </p>
        <p className="font-mono text-[11px] break-all" style={{ color: 'var(--cream-dim)' }}>
          {token.tokenPrefix}…
        </p>
        <p className="font-mono text-[11px] leading-relaxed mt-2" style={{ color: 'var(--cream-dim)' }}>
          {token.scopes.map((scope) => scopeTitles[scope] || scope).join(' · ')}
        </p>
      </div>
      {/* Outside the dimmed part: on an expired token this is the line that says what to do. */}
      {notice && (
        <p className="font-body text-[17px] leading-snug mt-2" style={{ color: 'var(--cream)' }}>
          {notice}
        </p>
      )}
      <p className="font-mono text-[10px] tracking-[0.18em] uppercase leading-relaxed mt-2" style={{ color: 'var(--cream-mute)', opacity: dim }}>
        {datesLine(token, state)}
      </p>

      <div className="flex flex-wrap items-center justify-end gap-2 mt-2">
        {confirming ? (
          <>
            <button type="button" onClick={onCancel} className="integration-btn integration-quiet">
              Cancel
            </button>
            <button
              type="button"
              onClick={revoked ? onDelete : onRevoke}
              disabled={saving}
              className="integration-btn modal-danger-text modal-danger-border"
              style={{ opacity: saving ? 0.45 : 1 }}
            >
              {saving ? (revoked ? 'Deleting…' : 'Revoking…') : 'Confirm?'}
            </button>
          </>
        ) : (
          <>
            {canConnect && (
              <button type="button" onClick={onConnect} className="integration-btn integration-quiet mr-auto -ml-3">
                How to connect
              </button>
            )}
            <button
              type="button"
              onClick={onAskConfirm}
              disabled={saving}
              className="integration-btn modal-danger-text modal-danger-border"
              style={{ opacity: saving ? 0.45 : 1 }}
            >
              {revoked ? 'Delete' : 'Revoke'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
