import { ChevronDown } from 'lucide-react';
import ShareDayPanel from './ShareDayPanel.jsx';
import { cityHeadNights, dayDateLabel, dayRow } from './shareOutline.js';

function DateColumn({ date, isToday }) {
  return (
    <span className="share-day-date">
      {isToday && <span className="share-today-dot" aria-hidden="true" />}
      {dayDateLabel(date)}
      {isToday && <span className="share-today-word">Today</span>}
    </span>
  );
}

function RowText({ row }) {
  return (
    <span className="share-day-text">
      <span className="share-day-line">{row.line}</span>
      {row.names && <span className="share-day-names">{row.names}</span>}
    </span>
  );
}

// D-42-1: the page opens as an outline, one row per day under the city it resolves to. On a phone a
// row opens its day in place (renderDay fills the panel); on desktop a row chooses the day shown in the
// right pane and the outline holds no panels. A free day is a row with no control. Today is the one
// gold on the outline: a dot, and the word under the date.
export default function ShareOutline({
  groups, todayDate = null, openDates, onToggleDay, chosenDate = null, variant = 'phone', renderDay,
}) {
  const desktop = variant === 'desktop';

  return (
    <div className="share-outline">
      {groups.map((group) => (
        <section key={group.key} className="share-city">
          <h2 className="share-city-head">
            {group.city}
            <span className="share-city-nights">{cityHeadNights(group.nights)}</span>
          </h2>
          {group.stayNames.length > 0 && <p className="share-city-stay">{group.stayNames.join(', ')}</p>}
          <ul className="share-days">
            {group.days.map((model) => {
              const { day, entries } = model;
              const row = dayRow(entries);
              const isToday = todayDate === day.date;

              if (row.free) {
                return (
                  <li key={day.id} id={day.date} data-date={day.date} className="share-day is-free">
                    <div className="share-day-row">
                      <DateColumn date={day.date} isToday={isToday} />
                      <RowText row={row} />
                    </div>
                  </li>
                );
              }

              const open = !desktop && openDates.has(day.date);
              const chosen = desktop && chosenDate === day.date;
              const panelId = `share-day-${day.date}`;
              return (
                <li
                  key={day.id}
                  id={day.date}
                  data-date={day.date}
                  className={`share-day${open ? ' is-open' : ''}${chosen ? ' is-chosen' : ''}`}
                >
                  <button
                    type="button"
                    className="share-day-row"
                    onClick={() => onToggleDay(day.date)}
                    {...(desktop
                      ? { 'aria-current': chosen ? 'true' : undefined }
                      : { 'aria-expanded': open, 'aria-controls': panelId })}
                  >
                    <DateColumn date={day.date} isToday={isToday} />
                    <RowText row={row} />
                    <span className="share-day-chev"><ChevronDown size={18} strokeWidth={1.5} aria-hidden="true" /></span>
                  </button>
                  {!desktop && <ShareDayPanel open={open} panelId={panelId}>{renderDay?.(model)}</ShareDayPanel>}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
