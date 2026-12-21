// The six-dot grip a Plan row is dragged by. A 44px target; pointer-versus-touch behaviour comes in
// through dragHandleProps from Timeline.
export default function DragHandle({ dragHandleProps }) {
  return (
    <span
      {...dragHandleProps}
      className="timeline-drag-handle cursor-grab active:cursor-grabbing"
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(2, 4px)',
        placeContent: 'center',
        gap: '3px',
        minWidth: '44px',
        minHeight: '44px',
        padding: '10px',
      }}
    >
      {[...Array(6)].map((_, i) => (
        <span key={i} style={{ width: 4, height: 4, borderRadius: '50%', background: 'var(--cream-mute)' }} />
      ))}
    </span>
  );
}
