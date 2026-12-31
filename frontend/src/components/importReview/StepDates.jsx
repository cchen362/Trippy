import AiPauseLine from '../ai/AiPauseLine.jsx';
import TripCalendar from './TripCalendar.jsx';
import { datesView, fitBlock, leaveOutside, nothingToAdd, startOn } from '../../utils/importReview.js';

// D-47-32 (Plan 47): the calendar of the trip says which day of it the plan starts on, and is how that is changed.
export default function StepDates({ fit, onChange, aiWindows, onSaveNow }) {
  const view = datesView(fit);
  const { outside } = view;
  const ready = !fitBlock(fit) && !nothingToAdd(fit);

  return (
    <div className="fit-two">
      <div className="fit-words">
        <p className="plan-walk-intro">{view.opening}</p>
        {outside ? (
          <div className="plan-walk-over">
            {outside.text}
            <div>
              <button type="button" className="plan-walk-outline" onClick={() => onChange((current) => ({ ...current, dates: outside.dates }))}>
                {outside.change}
              </button>
              <button type="button" className="plan-walk-act" onClick={() => onChange(leaveOutside)}>{outside.leave}</button>
            </div>
          </div>
        ) : <p className="fit-lead">{view.lead}</p>}
        {view.hints.map((hint) => <p key={hint} className="plan-walk-hint">{hint}</p>)}
        {aiWindows?.length > 0 && <AiPauseLine windows={aiWindows} />}
      </div>
      <div className="fit-when">
        <TripCalendar
          caption={view.caption}
          cells={view.cells}
          hasNew={view.hasNew}
          onStart={(date) => onChange((current) => startOn(current, date))}
        />
      </div>
      {ready && (
        <p className="plan-walk-fast fit-fast">
          Looks right already?{' '}
          <button type="button" onClick={onSaveNow}>Add it now</button>
        </p>
      )}
    </div>
  );
}
