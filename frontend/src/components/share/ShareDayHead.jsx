import { dayLongLabel } from './shareOutline.js';

// The desktop right pane's heading for the chosen day: "Sunday 24 January" over the day's city.
export default function ShareDayHead({ day }) {
  return (
    <header>
      <p className="share-day-eye">{dayLongLabel(day.date)}</p>
      <h2 className="share-day-city">{day.resolvedCity || day.city}</h2>
    </header>
  );
}
