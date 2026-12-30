import InterestTagPicker from '../trips/InterestTagPicker.jsx';
import { daysShown, dayOf, formatDay, keptBookings, keptPlaces, keptUndated, plural } from '../../utils/planReview.js';

// D-47-17 (Plan 47): how you travel is asked last, after the plan itself.
export default function StepYou({ draft, onChange }) {
  const set = (key, value) => onChange((current) => ({ ...current, [key]: value }));
  const bookings = keptBookings(draft).length;
  const places = daysShown(draft).reduce((n, number) => n + keptPlaces(draft, dayOf(draft, number)).length, 0);
  const later = keptUndated(draft).length;
  const summary = [
    `${formatDay(draft.startDate)} – ${formatDay(draft.endDate)}`,
    bookings && plural(bookings, 'booking'),
    places && plural(places, 'place'),
    later && `${later} for later`,
  ].filter(Boolean).join(' · ');

  return (
    <>
      <p className="plan-walk-intro">
        Discover and the co-pilot use this to suggest places that suit you. Skip it if you like. You can change it later.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <InterestTagPicker selected={draft.interestTags} onChange={(tags) => set('interestTags', tags)} />
        <div className="plan-walk-dates sm:col-span-2">
          <label className="block min-w-0">
            <span className="modal-label">Travellers</span>
            <select value={draft.travellers} onChange={(event) => set('travellers', event.target.value)} className="modal-input">
              <option value="solo">Solo</option>
              <option value="couple">Couple</option>
              <option value="family">Family</option>
              <option value="friends">Friends</option>
            </select>
          </label>
          <label className="block min-w-0">
            <span className="modal-label">Pace</span>
            <select value={draft.pace} onChange={(event) => set('pace', event.target.value)} className="modal-input">
              <option value="slow">Slow</option>
              <option value="moderate">Moderate</option>
              <option value="fast">Fast</option>
            </select>
          </label>
        </div>
      </div>
      <div className="plan-walk-ready">
        <p>{draft.title}</p>
        <p>{summary}</p>
      </div>
    </>
  );
}
