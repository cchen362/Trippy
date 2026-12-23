import { useEffect, useState } from 'react';
import { LogOut, KeyRound } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import ModalShell from '../shell/ModalShell.jsx';
import IntegrationsPanel from '../integrations/IntegrationsPanel.jsx';
import { useAiStatus } from '../../context/AiStatusContext.jsx';
import { accountLine, noCountryLine } from '../../utils/aiStatusText.js';
import AiResumeButton from '../ai/AiResumeButton.jsx';
import AiTextButton from '../ai/AiTextButton.jsx';

function getInitials(displayName) {
  if (!displayName) return '?';
  return displayName
    .trim()
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

const AI_TEXT = { fontFamily: "'Cormorant Garamond', serif", lineHeight: 1.35, color: 'var(--cream-dim)' };

// The person's own AI state, with the one control it allows: none while locked (D-43-1, Plan 43).
function AiAccountRow() {
  const { status, busy, actionError, pause } = useAiStatus();
  if (!status) return null;
  const noCountry = status.tripsWithoutCountry;

  return (
    <>
      <div className="flex items-center justify-between gap-4" style={{ marginBottom: noCountry.length > 0 ? 8 : 20 }}>
        <p style={{ ...AI_TEXT, fontSize: 18, flex: 1, minWidth: 0, margin: 0 }}>{actionError ?? accountLine(status)}</p>
        {status.state === 'on' && <AiTextButton onClick={pause} disabled={busy}>Pause AI</AiTextButton>}
        <AiResumeButton />
      </div>
      {noCountry.length > 0 && (
        <p style={{ ...AI_TEXT, fontSize: 16, margin: '0 0 20px' }}>{noCountryLine(noCountry)}</p>
      )}
    </>
  );
}

export default function UserAccountButton() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [integrationsOpen, setIntegrationsOpen] = useState(false);
  const { refresh } = useAiStatus();

  useEffect(() => {
    if (open) refresh();
  }, [open, refresh]);

  if (!user) return null;

  const handleSignOut = async () => {
    setSigningOut(true);
    await logout();
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-10 h-10 inline-flex items-center justify-center rounded-full border"
        style={{ borderColor: 'var(--ink-border)', color: 'var(--cream-dim)', background: 'rgba(255,255,255,0.02)' }}
        aria-label="Open account menu"
        title="Account"
      >
        <span className="font-mono text-[13px] leading-none tracking-[0.05em]">
          {getInitials(user.display_name)}
        </span>
      </button>

      <ModalShell open={open} onRequestClose={() => setOpen(false)} zBase={230} eyebrow="Account" headline={user.display_name} maxWidth="xl">
            <p className="font-mono text-[10px] tracking-[0.18em] uppercase mb-5" style={{ color: 'var(--cream-mute)' }}>
              @{user.username}
            </p>
            <AiAccountRow />
            <button
              type="button"
              onClick={() => setIntegrationsOpen(true)}
              className="w-full flex items-center gap-3 px-4 py-3 rounded-xl border font-mono text-xs tracking-[0.22em] uppercase mb-3"
              style={{
                borderColor: 'var(--ink-border)',
                color: 'var(--cream-dim)',
                background: 'rgba(255,255,255,0.02)',
              }}
            >
              <KeyRound size={15} />
              Integrations
            </button>

            <div className="border-t mb-5" style={{ borderColor: 'var(--ink-border)' }} />

            <button
              type="button"
              onClick={handleSignOut}
              disabled={signingOut}
              className="w-full flex items-center gap-3 px-4 py-3 rounded-xl border font-mono text-xs tracking-[0.22em] uppercase"
              style={{
                borderColor: 'var(--ink-border)',
                color: signingOut ? 'var(--cream-mute)' : 'var(--cream-dim)',
                background: 'rgba(255,255,255,0.02)',
                opacity: signingOut ? 0.6 : 1,
              }}
            >
              <LogOut size={15} />
              {signingOut ? 'Signing out…' : 'Sign out'}
            </button>
      </ModalShell>

      <IntegrationsPanel open={integrationsOpen} onRequestClose={() => setIntegrationsOpen(false)} />
    </>
  );
}
