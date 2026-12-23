import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { aiApi } from '../services/aiApi.js';
import { friendlyError } from '../utils/apiError.js';

// Plan 43: whether Trippy may use AI for the signed-in person, as the server last said. The server is the lock (every
// model call is refused there); this only decides what a screen shows in place of an AI action. So an unknown status
// (still loading, offline) reads as "not off": the screen looks as it always did and a refused call corrects it.
const AiStatusContext = createContext(null);

const isRefusal = (err) => Boolean(err?.ai) && (err.code === 'ai_paused' || err.code === 'ai_locked');

export function AiStatusProvider({ children }) {
  const [status, setStatus] = useState(null);
  const [settled, setSettled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState(null);
  // Only the newest answer counts: a slow read must not undo a resume or a refusal that came after it.
  const requestIdRef = useRef(0);

  const accept = useCallback((next) => {
    requestIdRef.current += 1;
    setStatus(next);
    setSettled(true);
    setActionError(null);
  }, []);

  const refresh = useCallback(async () => {
    const requestId = (requestIdRef.current += 1);
    try {
      const next = await aiApi.status();
      if (requestId === requestIdRef.current) accept(next);
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      console.error('[ai] status failed:', err?.message || err);
      setSettled(true);
    }
  }, [accept]);

  // Hand it any error from an AI route. True when it was an AI refusal, whose status is then what the screens show.
  const reportRefusal = useCallback((err) => {
    if (!isRefusal(err)) return false;
    accept(err.ai);
    return true;
  }, [accept]);

  const act = useCallback(async (call) => {
    setBusy(true);
    setActionError(null);
    try {
      accept(await call());
      return true;
    } catch (err) {
      if (!reportRefusal(err)) setActionError(friendlyError(err));
      return false;
    } finally {
      setBusy(false);
    }
  }, [accept, reportRefusal]);

  const pause = useCallback(() => act(aiApi.pause), [act]);
  const resume = useCallback(() => act(aiApi.resume), [act]);

  // Read on sign-in and each time the app comes back to the foreground, where a new day may have started or ended a lock.
  useEffect(() => {
    refresh();
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      requestIdRef.current += 1;
    };
  }, [refresh]);

  const value = useMemo(() => ({
    status,
    settled,
    off: Boolean(status) && status.state !== 'on',
    busy,
    actionError,
    refresh,
    reportRefusal,
    pause,
    resume,
  }), [status, settled, busy, actionError, refresh, reportRefusal, pause, resume]);

  return <AiStatusContext.Provider value={value}>{children}</AiStatusContext.Provider>;
}

export function useAiStatus() {
  const ctx = useContext(AiStatusContext);
  if (!ctx) throw new Error('useAiStatus must be used within AiStatusProvider');
  return ctx;
}
