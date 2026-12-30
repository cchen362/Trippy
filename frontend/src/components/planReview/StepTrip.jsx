import DestinationChipPicker from '../trips/DestinationChipPicker.jsx';
import AiPauseLine from '../ai/AiPauseLine.jsx';
import { addDays, changeStart, formatDay, lateDays, leaveDaysOut, plural } from '../../utils/planReview.js';

export default function StepTrip({ draft, onChange, opening, aiWindows, lookupCities, onSaveNow }) {
  const needStart = !draft.startDate;
  const late = lateDays(draft);
  const lastLate = late.length ? addDays(draft.startDate, late.at(-1) - 1) : '';
  const set = (key, value) => onChange((current) => ({ ...current, [key]: value }));
  // The chip picker updates with functions, so a late bounds answer never drops a chip.
  const setChips = (next) => onChange((current) => ({ ...current, chips: typeof next === 'function' ? next(current.chips) : next }));

  return (
    <>
      <p className="plan-walk-intro">{opening}</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <label className="block sm:col-span-2">
          <span className="modal-label">Trip title</span>
          <input value={draft.title} onChange={(event) => set('title', event.target.value)} className="modal-input" />
        </label>

        <DestinationChipPicker chips={draft.chips} onChange={setChips} lookupCities={lookupCities} placeholder="Add a town, then Enter" />

        <div className="plan-walk-dates sm:col-span-2">
          <label className="block min-w-0">
            <span className="modal-label">
              Start
              {needStart && <b className="plan-walk-needed"> · needed</b>}
            </span>
            <input
              type="date"
              value={draft.startDate}
              onChange={(event) => { const { value } = event.target; onChange((current) => changeStart(current, value)); }}
              className="modal-input"
              style={needStart ? { borderColor: 'var(--gold)' } : undefined}
            />
          </label>
          <label className="block min-w-0">
            <span className="modal-label">End</span>
            <input type="date" value={draft.endDate} onChange={(event) => set('endDate', event.target.value)} className="modal-input" />
          </label>
          {needStart && (
            <p className="plan-walk-hint plan-walk-full">
              {draft.dayCount
                ? `Your plan counts ${plural(draft.dayCount, 'day')} but gives no dates. Choose the first day and the rest falls into place.`
                : 'Your list has no dates. When are you going?'}
            </p>
          )}
        </div>
        {aiWindows?.length > 0 && <div className="sm:col-span-2"><AiPauseLine windows={aiWindows} /></div>}
      </div>

      {late.length > 0 && (
        <div className="plan-walk-over">
          {`Your plan has places on ${late.length > 1 ? `days ${late[0]} to ${late.at(-1)}` : `day ${late[0]}`}, after this end date.`}
          <div>
            <button type="button" className="plan-walk-outline" onClick={() => set('endDate', lastLate)}>{`End on ${formatDay(lastLate)}`}</button>
            <button type="button" className="plan-walk-act" onClick={() => onChange((current) => leaveDaysOut(current, late))}>
              {`Leave ${late.length > 1 ? 'those days' : 'that day'} out`}
            </button>
          </div>
        </div>
      )}

      {/* D-47-21 (Plan 47): someone who trusts the plan saves it from here, without walking through the steps. */}
      {onSaveNow && (
        <p className="plan-walk-fast">
          Looks right already?{' '}
          <button type="button" onClick={onSaveNow}>Save it now</button>
        </p>
      )}
    </>
  );
}
