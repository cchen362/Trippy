import { useEffect, useRef, useState } from 'react';
import { useAiStatus } from '../../context/AiStatusContext.jsx';
import ModalShell, { useAnySheetOpen } from '../shell/ModalShell.jsx';
import { localIso } from '../../utils/date.js';
import { questionBody, questionHeadline, windowsPhrase, windowsWithinAWeek } from '../../utils/aiStatusText.js';

const BUTTON_CLASS = 'w-full sm:w-auto px-5 py-4 rounded-xl font-mono text-xs tracking-[0.22em] uppercase border';
const GOLD_BUTTON = { background: 'transparent', color: 'var(--gold)', borderColor: 'var(--gold-line)' };
const QUIET_BUTTON = { background: 'transparent', color: 'var(--cream-dim)', borderColor: 'var(--ink-border)' };

const isAsking = (status) => status?.state === 'paused' && status.reason === 'region';
const windowKey = (w) => `${w.tripId}|${w.startDate}`;

// Storage only remembers that a reminder was shown, so a browser that refuses it just shows the reminder again.
function readStored(key) {
  try {
    return localStorage.getItem(key);
  } catch (err) {
    console.error('[ai] storage read failed:', err?.message || err);
    return null;
  }
}

function writeStored(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch (err) {
    console.error('[ai] storage write failed:', err?.message || err);
  }
}

function readSeenWindows(key) {
  const stored = readStored(key);
  if (stored === null) return [];
  try {
    const seen = JSON.parse(stored);
    if (Array.isArray(seen)) return seen;
    console.error('[ai] stored reminders are not a list');
  } catch (err) {
    console.error('[ai] stored reminders unreadable:', err?.message || err);
  }
  return [];
}

// The sheet this status calls for, if it has not been shown; marked as shown here, as it opens.
function takePrompt(status, userId) {
  if (isAsking(status)) {
    // D-43-4 (Plan 43): asked once a calendar day on each device.
    const key = `trippy:aiAsked:${userId}`;
    const today = localIso();
    if (readStored(key) === today) return null;
    writeStored(key, today);
    return { type: 'question' };
  }
  if (status.state !== 'on') return null;
  const key = `trippy:aiReminded:${userId}`;
  const seen = readSeenWindows(key);
  const windows = windowsWithinAWeek(status).filter((w) => !seen.includes(windowKey(w)));
  if (windows.length === 0) return null;
  const current = status.upcoming.map(windowKey);
  writeStored(key, JSON.stringify([...seen.filter((k) => current.includes(k)), ...windows.map(windowKey)]));
  return { type: 'reminder', windows };
}

export default function AiPrompts({ userId }) {
  const { status, busy, actionError, resume } = useAiStatus();
  const anySheetOpen = useAnySheetOpen();
  const [prompt, setPrompt] = useState(null);
  // Each status object is decided on once, which also keeps StrictMode's second effect run from undoing the first.
  const decidedRef = useRef(null);

  useEffect(() => {
    if (prompt?.type === 'question' && !isAsking(status)) {
      setPrompt(null);
      return;
    }
    // Never on top of another sheet: the decision waits until it closes.
    if (!status || prompt || anySheetOpen || decidedRef.current === status) return;
    decidedRef.current = status;
    setPrompt(takePrompt(status, userId));
  }, [status, prompt, anySheetOpen, userId]);

  const close = () => setPrompt(null);

  if (prompt?.type === 'question' && isAsking(status)) {
    return (
      <ModalShell
        open
        onRequestClose={close}
        zBase={230}
        maxWidth="xl"
        headline={questionHeadline(status)}
        footer={
          <div className="flex flex-col sm:flex-row-reverse gap-3">
            <button
              type="button"
              onClick={async () => { if (await resume()) close(); }}
              disabled={busy}
              className={BUTTON_CLASS}
              style={{ ...GOLD_BUTTON, opacity: busy ? 0.6 : 1 }}
            >
              I’ve left, turn AI on
            </button>
            <button type="button" onClick={close} className={BUTTON_CLASS} style={QUIET_BUTTON}>Not yet</button>
          </div>
        }
      >
        <div className="pb-5 sm:pb-7">
          <p className="font-body text-lg" style={{ color: 'var(--cream-dim)' }}>{questionBody(status)}</p>
          {actionError && <p role="alert" className="mt-3 font-mono text-xs" style={{ color: '#e05a5a' }}>{actionError}</p>}
        </div>
      </ModalShell>
    );
  }

  if (prompt?.type === 'reminder') {
    return (
      <ModalShell
        open
        onRequestClose={close}
        zBase={230}
        maxWidth="xl"
        headline="Before you go."
        footer={
          <div className="flex flex-col sm:flex-row-reverse gap-3">
            <button type="button" onClick={close} className={BUTTON_CLASS} style={GOLD_BUTTON}>OK</button>
          </div>
        }
      >
        <div className="pb-5 sm:pb-7">
          <p className="font-body text-lg" style={{ color: 'var(--cream-dim)' }}>
            AI pauses {windowsPhrase(prompt.windows)}. Import bookings and open Discovery before then.
          </p>
        </div>
      </ModalShell>
    );
  }

  return null;
}
