import PauseBars from '../ai/PauseBars.jsx';
import AiResumeButton from '../ai/AiResumeButton.jsx';
import { useAiStatus } from '../../context/AiStatusContext.jsx';
import { aiPausedLine } from '../../utils/aiStatusText.js';

// D-43-10 (Plan 43): stands where the paste and file boxes were while AI is off.
export default function ImportPaused() {
  const { status, actionError } = useAiStatus();
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
      <PauseBars style={{ marginTop: 7 }} />
      <p className="font-body text-lg" style={{ flex: 1, minWidth: 0, color: 'var(--cream-dim)' }}>
        {actionError ?? aiPausedLine(status)}
      </p>
      <AiResumeButton />
    </div>
  );
}
