import CaptureThumb from '../import/CaptureThumb.jsx';

// The wait while a plan is read: what was added, as in the box, and what has been found in it so far.
const LONG_PLAN = 'A long plan takes up to 40 seconds. You can close this: Trippy finishes reading, and the same plan opens at once when you add it again.';

export default function PlanReading({ items, text, progress, hint = LONG_PLAN }) {
  const rows = [
    { name: 'Bookings', value: progress?.bookingsRead ? 'read' : 'reading', done: Boolean(progress?.bookingsRead) },
    { name: 'Places', value: `${progress?.places ?? 0} so far`, done: false },
  ];
  return (
    <div className="pb-5 sm:pb-7">
      {items.length > 0 && (
        <ul className="capture-given">
          {items.map((item) => <li key={item.id} title={item.name}><CaptureThumb item={item} /></li>)}
        </ul>
      )}
      {text.trim() && <div className="plan-walk-excerpt">{text.trim()}</div>}
      <ul className="plan-walk-manifest" aria-live="polite">
        {rows.map((row) => (
          <li key={row.name}>
            <i className={`plan-walk-dot ${row.done ? 'is-done' : 'is-live'}`} />
            <span className="plan-walk-manifest-name">{row.name}</span>
            <span className="plan-walk-manifest-value">{row.value}</span>
          </li>
        ))}
      </ul>
      <p className="plan-walk-hint">{hint}</p>
    </div>
  );
}
