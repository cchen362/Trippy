import { countdownText } from './todayText.js';

// D-41-6 (Plan 41): one Due line, shown only for a deadline within 24 hours of the trip's clock; never gold.
export default function DueLine({ due, dayDate }) {
  if (!due) return null;
  const titles = due.titles || [];
  const text = titles.length > 0 ? `${due.label} \u00b7 ${titles.join(', ')}` : due.label;
  // A date-only deadline has no minutes: the model already placed it today or tomorrow on the trip's clock.
  const count = due.minutesAway != null
    ? countdownText(due.minutesAway)
    : (due.at.slice(0, 10) === dayDate ? 'Today' : 'Tomorrow');

  return (
    <div className="td-due">
      <span className="td-due-label">Due</span>
      <span className="td-due-text">{text}</span>
      {count && <span className="td-due-count">{count}</span>}
    </div>
  );
}
