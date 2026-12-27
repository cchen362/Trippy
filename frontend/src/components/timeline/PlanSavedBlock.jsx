import { CATEGORY_LABELS } from '../../utils/discoveryCategories.js';
import { saversLabel } from '../../utils/savedPlaces.js';

const SHOWN = 3;

function weekdayOf(date) {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString('en-GB', { weekday: 'long' });
}

// D-44-9 (Plan 44): an empty day offers up to three saved places, each added with one tap.
export default function PlanSavedBlock({ entries, city, date, addingKey, onAdd, onSeeAll }) {
  const weekday = weekdayOf(date);
  const single = entries.length === 1;

  return (
    <div className="plan-line plan-saved">
      <span className="plan-tick" />
      <p className="plan-line-eyebrow">
        <span>Saved for {city}</span>
        <span>{entries.length} not planned yet</span>
      </p>
      <p className="plan-line-body">
        Nothing is planned for {weekday}. {single ? 'Add it here, or see it in Discover.' : 'Add one here, or see them all.'}
      </p>
      <ul className="plan-saved-list">
        {entries.slice(0, SHOWN).map((entry) => {
          const { place, savedBy } = entry;
          const category = CATEGORY_LABELS[place.category];
          return (
            <li key={entry.key}>
              <div>
                <h3 className="plan-line-title">{place.name}</h3>
                <p className="plan-line-meta">
                  {category && <span>{category}</span>}
                  {place.estimatedDuration && <span>{place.estimatedDuration}</span>}
                  <span>{saversLabel(savedBy)}</span>
                </p>
              </div>
              <button
                type="button"
                className="plan-saved-add"
                aria-label={`Add ${place.name} to ${weekday}`}
                disabled={addingKey !== null}
                onClick={() => onAdd(entry)}
              >
                <span>{addingKey === entry.key ? 'Adding…' : '+ Add'}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <button type="button" className="plan-line-button" onClick={onSeeAll}>
        {single ? 'See it in Saved →' : `See all ${entries.length} saved →`}
      </button>
    </div>
  );
}
