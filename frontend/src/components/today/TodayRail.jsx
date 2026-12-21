import { useState } from 'react';
import { Check } from 'lucide-react';
import TodayRailRow from './TodayRailRow.jsx';
import { clockIn, weekdayOf } from './todayText.js';

const titleOf = (item) => (item.kind === 'journey' ? item.text?.title || item.title : item.title);

// D-41-7 (Plan 41): what is passed or ticked folds into one line; only a ticked place can be undone, and the parent re-reads the trip (no optimistic tick).
function EarlierFold({ earlier, here, restZoneLabel, onOpenBooking, onTick, tickingId }) {
  const [open, setOpen] = useState(false);
  const summary = earlier.map((item, i) => {
    const title = titleOf(item);
    let tail = null;
    if (item.ticked && item.doneAt) {
      tail = <> <Check size={12} aria-hidden="true" /> done {clockIn(new Date(item.doneAt), here.zone)}</>;
    } else if (item.time) {
      tail = `, ${item.time}`;
    }
    return <span key={`${item.kind}-${item.id}`}>{i > 0 ? ' \u00b7 ' : ''}{title}{tail}</span>;
  });

  return (
    <div>
      <button type="button" className="td-earlier" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <i>{earlier.length} earlier</i> {'\u00b7'} {summary}
      </button>
      {open && (
        <div className="td-earlier-list">
          {earlier.map((item) => (
            <div key={`${item.kind}-${item.id}`}>
              <TodayRailRow
                item={item}
                restZoneLabel={restZoneLabel}
                here={here}
                readOnly
                onOpenBooking={onOpenBooking}
              />
              {item.ticked && (
                <button
                  type="button"
                  className="td-undo"
                  disabled={tickingId === item.id}
                  onClick={() => onTick?.(item, false)}
                >
                  Undo
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// The rest of the day (section 3.4): Plan's rows on Plan's rail, with the earlier fold ahead of them.
export default function TodayRail({
  earlier = [], rest = [], restZoneLabel = null, calm = null, here, dayDate = null,
  onOpenBooking, onTick, tickingId = null,
}) {
  if (rest.length === 0 && calm === 'nothing-else') {
    return <p className="td-calm">Nothing else on the clock today.</p>;
  }
  if (earlier.length === 0 && rest.length === 0) return null;

  const label = restZoneLabel
    ? `The rest of ${dayDate ? weekdayOf(dayDate) : 'today'} \u00b7 ${restZoneLabel}`
    : 'The rest of today';

  return (
    <section className="td-rail" aria-label="The rest of today">
      <p className="td-rail-label">{label}</p>
      <div className="td-tl">
        {earlier.length > 0 && (
          <EarlierFold
            earlier={earlier}
            here={here}
            restZoneLabel={restZoneLabel}
            onOpenBooking={onOpenBooking}
            onTick={onTick}
            tickingId={tickingId}
          />
        )}
        {rest.map((item) => (
          <TodayRailRow
            key={`${item.kind}-${item.id}`}
            item={item}
            restZoneLabel={restZoneLabel}
            here={here}
            onOpenBooking={onOpenBooking}
            onTick={onTick}
            tickingId={tickingId}
          />
        ))}
      </div>
    </section>
  );
}
