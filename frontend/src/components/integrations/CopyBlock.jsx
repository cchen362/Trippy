import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';

const COPIED_MS = 1600;

export default function CopyBlock({ value, label, primary = false }) {
  const [status, setStatus] = useState('idle'); // 'idle' | 'copied' | 'failed'
  const timerRef = useRef(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    window.clearTimeout(timerRef.current);
    let copied = false;
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(value);
        copied = true;
      } catch (err) {
        console.error('[integrations] clipboard write failed', err);
      }
    }
    if (!mountedRef.current) return;
    setStatus(copied ? 'copied' : 'failed');
    if (copied) timerRef.current = window.setTimeout(() => setStatus('idle'), COPIED_MS);
  };

  const Icon = status === 'copied' ? Check : Copy;

  return (
    <div className="min-w-0">
      <code className="integration-code">{value}</code>
      <button
        type="button"
        onClick={handleCopy}
        className={primary
          ? 'modal-action inline-flex items-center justify-center gap-2 w-full sm:w-auto mt-3'
          : 'integration-btn integration-quiet mt-1'}
      >
        <Icon size={14} aria-hidden="true" />
        <span aria-live="polite">
          {status === 'copied' ? 'Copied' : status === 'failed' ? 'Select the text and copy it' : label}
        </span>
      </button>
    </div>
  );
}
