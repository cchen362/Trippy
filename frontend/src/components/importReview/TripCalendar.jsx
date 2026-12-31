const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const classOf = (cell) => [
  'fit-day', cell.isTrip && 'is-trip', cell.inPlan && 'is-plan', cell.isFirst && 'is-first', cell.isOver && 'is-over',
].filter(Boolean).join(' ');

// The trip's weeks: what the plan adds to each day, and a dot for what is there already.
export default function TripCalendar({ caption, cells, hasNew, onStart }) {
  return (
    <>
      <p className="fit-month">{caption}</p>
      <div className="fit-cal">
        {WEEKDAYS.map((day) => <span key={day} className="wd">{day}</span>)}
        {cells.map((cell) => (
          <button
            key={cell.date}
            type="button"
            className={classOf(cell)}
            disabled={!cell.canStart}
            aria-label={cell.name}
            aria-pressed={cell.isFirst}
            onClick={() => onStart(cell.date)}
          >
            {cell.month && <span className="fit-mon">{cell.month}</span>}
            {cell.label}
            <span className="fit-new">{cell.added ? `+${cell.added}` : ''}</span>
            <span className="fit-has">{Array.from({ length: Math.min(cell.has, 4) }, (_, i) => <b key={i} />)}</span>
          </button>
        ))}
      </div>
      <p className="plan-walk-hint fit-key">
        {hasNew && <><em>+</em> new places &nbsp;·&nbsp; </>}
        <span className="fit-has"><b /><b /></span> already there
      </p>
    </>
  );
}
