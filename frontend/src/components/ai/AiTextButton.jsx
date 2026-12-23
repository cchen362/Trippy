// The small outlined button beside an AI state line. `gold` only for the one that turns AI on: it is the single gold
// of a paused piece, an outline and never a fill (Plan 43 mockup).
export default function AiTextButton({ gold = false, disabled, onClick, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      style={{
        minHeight: 44,
        padding: '0 14px',
        border: `1px solid ${gold ? 'var(--gold-line)' : 'var(--ink-border)'}`,
        borderRadius: 12,
        background: 'transparent',
        color: gold ? 'var(--gold)' : 'var(--cream-dim)',
        fontFamily: "'DM Mono', monospace",
        fontSize: 11,
        letterSpacing: '0.14em',
        textTransform: 'uppercase',
        whiteSpace: 'nowrap',
        flexShrink: 0,
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.6 : 1,
      }}
    >
      {children}
    </button>
  );
}
