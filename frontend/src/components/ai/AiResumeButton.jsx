import { useAiStatus } from '../../context/AiStatusContext.jsx';
import { aiResumeLabel } from '../../utils/aiStatusText.js';
import AiTextButton from './AiTextButton.jsx';

// The way back to AI (D-43-4, Plan 43). While locked there is nothing a person can do, so there is no button (D-43-1).
export default function AiResumeButton() {
  const { status, busy, resume } = useAiStatus();
  if (status?.state !== 'paused') return null;
  return <AiTextButton gold disabled={busy} onClick={resume}>{aiResumeLabel(status)}</AiTextButton>;
}
