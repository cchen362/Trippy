import { useEffect, useRef, useState } from 'react';
import { takeFromPaste } from '../utils/clipboardPaste.js';

const holdsFiles = (event) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
const isField = (target) => Boolean(target?.closest?.('input, textarea, [contenteditable]'));

/**
 * Takes a paste or a dropped file anywhere on an open sheet (D-47-22, Plan 47). The listeners are on the document, because
 * a paste goes to whatever has the focus, which on opening is the Close button. While `accepting` is false nothing is
 * taken, but a dropped file is still caught, or the browser would open it in place of Trippy.
 * onFiles(files, { pasted }); onWords(words), for words pasted outside a field. Returns whether files are over the sheet.
 */
export function useSheetIntake({ open, accepting, onFiles, onWords }) {
  const [over, setOver] = useState(false);
  const latest = useRef(null);
  latest.current = { accepting, onFiles, onWords };

  useEffect(() => {
    if (!open) return undefined;
    let depth = 0; // dragenter and dragleave also fire for every element passed on the way

    const settle = (next) => { depth = Math.max(0, next); setOver(depth > 0 && latest.current.accepting); };
    const onPaste = (event) => {
      const now = latest.current;
      if (!now.accepting || !event.clipboardData) return;
      const taken = takeFromPaste(event.clipboardData);
      if (taken?.files) {
        event.preventDefault();
        now.onFiles(taken.files, { pasted: true });
      } else if (taken?.words && now.onWords && !isField(event.target)) {
        event.preventDefault();
        now.onWords(taken.words);
      }
    };
    const onEnter = (event) => { if (holdsFiles(event)) settle(depth + 1); };
    const onLeave = (event) => { if (holdsFiles(event)) settle(depth - 1); };
    const onOver = (event) => {
      if (!holdsFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = latest.current.accepting ? 'copy' : 'none';
    };
    const onDrop = (event) => {
      if (!holdsFiles(event)) return;
      event.preventDefault();
      settle(0);
      const files = Array.from(event.dataTransfer.files);
      if (latest.current.accepting && files.length) latest.current.onFiles(files, { pasted: false });
    };

    const listeners = { paste: onPaste, dragenter: onEnter, dragleave: onLeave, dragover: onOver, drop: onDrop };
    Object.entries(listeners).forEach(([type, listener]) => document.addEventListener(type, listener));
    return () => {
      Object.entries(listeners).forEach(([type, listener]) => document.removeEventListener(type, listener));
      setOver(false);
    };
  }, [open]);

  return over;
}
