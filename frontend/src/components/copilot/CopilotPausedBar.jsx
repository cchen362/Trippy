import PauseBars from '../ai/PauseBars.jsx';
import AiResumeButton from '../ai/AiResumeButton.jsx';
import { useAiStatus } from '../../context/AiStatusContext.jsx';
import { aiPausedLine } from '../../utils/aiStatusText.js';

// D-43-10 (Plan 43): stands where the composer was while AI is off.
export default function CopilotPausedBar({ isDesktop }) {
  const { status, actionError } = useAiStatus();
  return (
    <div
      style={{
        background: 'var(--ink-mid)',
        borderTop: '1px solid var(--ink-border)',
        padding: '12px 16px',
        paddingBottom: 'calc(12px + var(--safe-bottom))',
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        flexShrink: 0,
      }}
    >
      <PauseBars />
      <p
        style={{
          flex: 1,
          minWidth: 0,
          margin: 0,
          minHeight: 44,
          display: 'flex',
          alignItems: 'center',
          fontFamily: "'Cormorant Garamond', serif",
          fontSize: isDesktop ? 18 : 16,
          lineHeight: 1.35,
          color: 'var(--cream-dim)',
        }}
      >
        {actionError ?? aiPausedLine(status)}
      </p>
      <AiResumeButton />
    </div>
  );
}
