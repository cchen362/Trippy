// The wait while a plan is read: what was pasted, and what has been found in it so far.
export default function PlanReading({ excerpt, progress }) {
  const rows = [
    { name: 'Bookings', value: progress?.bookingsRead ? 'read' : 'reading', done: Boolean(progress?.bookingsRead) },
    { name: 'Places', value: `${progress?.places ?? 0} so far`, done: false },
  ];
  return (
    <div className="pb-5 sm:pb-7">
      {excerpt && <div className="plan-walk-excerpt">{excerpt}</div>}
      <ul className="plan-walk-manifest" aria-live="polite">
        {rows.map((row) => (
          <li key={row.name}>
            <i className={`plan-walk-dot ${row.done ? 'is-done' : 'is-live'}`} />
            <span className="plan-walk-manifest-name">{row.name}</span>
            <span className="plan-walk-manifest-value">{row.value}</span>
          </li>
        ))}
      </ul>
      <p className="plan-walk-hint">
        A long plan takes up to 40 seconds. You can close this: Trippy finishes reading, and the same plan opens at once when you paste it again.
      </p>
    </div>
  );
}
