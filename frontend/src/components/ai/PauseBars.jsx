// The mark of a paused AI action: two bars, muted. Plan 43 (approved mockup, plan43-ai-pause.html).
export default function PauseBars({ style }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 14 14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      aria-hidden="true"
      style={{ color: 'var(--cream-mute)', flexShrink: 0, ...style }}
    >
      <path d="M5 3v8M9 3v8" />
    </svg>
  );
}
