import { windowsPhrase } from '../../utils/aiStatusText.js';

// D-43-12 and D-43-15 (Plan 43): the line under a trip form's dates that says when AI pauses for that trip.
export default function AiPauseLine({ windows }) {
  if (!windows?.length) return null;
  return (
    <p className="sm:col-span-2 -mt-2 font-mono text-[11px] tracking-[0.08em]" style={{ color: 'var(--cream-dim)' }}>
      AI pauses {windowsPhrase(windows)}.
    </p>
  );
}
