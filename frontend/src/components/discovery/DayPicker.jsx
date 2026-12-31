import { useRef } from 'react';
import AnchoredList from '../common/AnchoredList.jsx';
import { dayDisplayLabel } from '../../utils/dayGeo.js';

// Parses a 'YYYY-MM-DD' calendar date string as local (device) midnight rather
// than UTC midnight. `new Date('YYYY-MM-DD')` parses as UTC, which renders as
// the previous day in negative-UTC-offset timezones — this avoids that bug.
function parseLocalDateParts(dateStr) {
  const [year, month, day] = dateStr.split('-').map(Number);
  return new Date(year, month - 1, day);
}

export default function DayPicker({ days, suggestion, onAddToDay, onClose, anchorRef }) {
  // A city on every row says nothing in a one-city trip.
  const severalCities = new Set(days.map(dayDisplayLabel).filter(Boolean)).size > 1;

  return (
    <AnchoredList
      anchorRef={anchorRef}
      onClose={onClose}
      role="dialog"
      label="Add to day"
      className="day-picker"
      head={<p className="day-picker-head">Add to day</p>}
      listClassName="day-picker-list"
    >
      {days.map((day) => {
        const city = severalCities ? dayDisplayLabel(day) : '';
        return (
          <button
            key={day.id}
            type="button"
            className="day-picker-row"
            onClick={() => { onAddToDay(day.id, suggestion); onClose(); }}
          >
            <span className="day-picker-number">{`Day ${(day.dayIndex ?? 0) + 1}`}</span>
            {day.date && (
              <span className="day-picker-date">
                {parseLocalDateParts(day.date).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}
              </span>
            )}
            {city && <span className="day-picker-city">{city}</span>}
          </button>
        );
      })}
    </AnchoredList>
  );
}
