import { useEffect, useRef } from 'react';
import { useAiStatus } from '../context/AiStatusContext.jsx';

// Runs `onReturn` once each time AI comes back while the screen is open, never on mount (Plan 43).
export function useWhenAiReturns(onReturn) {
  const { off } = useAiStatus();
  const wasOffRef = useRef(off);
  const callbackRef = useRef(onReturn);
  callbackRef.current = onReturn;

  useEffect(() => {
    if (wasOffRef.current && !off) callbackRef.current();
    wasOffRef.current = off;
  }, [off]);
}
