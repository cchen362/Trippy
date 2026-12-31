import DayMapBox from '../planReview/DayMapBox.jsx';
import PlanPlaceRow from '../planReview/PlanPlaceRow.jsx';
import { dayView } from '../../utils/importReview.js';

// One day as it will be: the trip's own stops, and the plan's places among them.
export default function FitDay({ fit, number, check, onToggle }) {
  const view = dayView(fit, number);

  return (
    <>
      <header className="plan-walk-dayhead">
        <h3>{view.town}</h3>
        <p>
          <b>{view.day}</b>
          {` · day ${number} of your plan`}
        </p>
      </header>
      {view.townLine && <p className="plan-walk-from">{view.townLine}</p>}
      {view.booked.length > 0 && <p className="plan-walk-from">{`${view.booked.join('. ')}.`}</p>}
      <DayMapBox places={view.pinned} check={check} resetKey={number} />
      {view.rows.length === 0 && <p className="plan-walk-hint">Nothing on this day yet.</p>}
      <ul>
        {view.rows.map((row) => {
          if (row.kind === 'trip') {
            return (
              <li key={row.id} className="fit-row">
                <i />
                <p>
                  {row.time && <span>{row.time}</span>}
                  {row.name}
                </p>
              </li>
            );
          }
          if (row.kind === 'held') {
            return (
              <PlanPlaceRow
                key={row.ref}
                place={{ title: row.name }}
                time={row.time}
                status={row.note}
                held
                onToggle={() => onToggle(row.ref)}
              />
            );
          }
          const pin = check.pins[row.ref]?.pin;
          const none = pin === 'no_pin';
          return (
            <PlanPlaceRow
              key={row.ref}
              place={{ title: row.name, note: row.sub }}
              time={row.time}
              ring={none ? '–' : row.number}
              ringClass={none ? 'is-none' : !pin && !check.failed ? 'is-waiting' : ''}
              status={none ? 'Not found on the map. Kept without a pin.' : null}
              removed={row.removed}
              onToggle={() => onToggle(row.ref)}
            />
          );
        })}
      </ul>
    </>
  );
}
