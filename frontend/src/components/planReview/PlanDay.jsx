import DayMapBox from './DayMapBox.jsx';
import PlanPlaceRow from './PlanPlaceRow.jsx';
import { bookingLines, dateOfDay, dayOf, formatDay, toggleRemoved, townOfDay } from '../../utils/planReview.js';

export default function PlanDay({ draft, number, check, onChange }) {
  const { places } = dayOf(draft, number);
  const lines = bookingLines(draft, number);
  const { pins, failed } = check;
  const added = places.flatMap((place, i) => (draft.removed[place.ref] ? [] : [{ ref: place.ref, number: i + 1 }]));

  return (
    <>
      <header className="plan-walk-dayhead">
        <h3>{townOfDay(draft, number)}</h3>
        <p>
          <b>{`Day ${number}`}</b>
          {` · ${formatDay(dateOfDay(draft, number))}`}
        </p>
      </header>
      {lines.length > 0 && <p className="plan-walk-from">{`${lines.join('. ')}.`}</p>}

      <DayMapBox places={added} check={check} resetKey={number} />

      {places.length === 0 && <p className="plan-walk-hint">Nothing on this day yet.</p>}
      <ul>
        {places.map((place, i) => {
          const pin = pins[place.ref]?.pin;
          const none = pin === 'no_pin';
          return (
            <PlanPlaceRow
              key={place.ref}
              place={place}
              time={place.time}
              ring={none ? '–' : i + 1}
              ringClass={none ? 'is-none' : !pin && !failed ? 'is-waiting' : ''}
              status={none ? 'Not found on the map. Kept without a pin.' : null}
              removed={Boolean(draft.removed[place.ref])}
              onToggle={() => onChange((current) => toggleRemoved(current, place.ref))}
            />
          );
        })}
      </ul>
    </>
  );
}
