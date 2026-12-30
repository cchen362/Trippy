import PlanDay from './PlanDay.jsx';
import PlanDayPicker from './PlanDayPicker.jsx';
import SavedForLater from './SavedForLater.jsx';
import { dateOfDay, daysShown, formatDay, keptUndated, planLength, plural, townOfDay } from '../../utils/planReview.js';

// D-47-20 (Plan 47): one day at a time, never all days in one scroll. The places without a day come after the last one, as `day` 0.
export default function StepDays({ draft, day, check, onSelectDay, onChange }) {
  if (planLength(draft) === 0) return <SavedForLater draft={draft} lone onChange={onChange} />;

  const shown = daysShown(draft);
  const hasLater = draft.undated.length > 0;
  const selected = shown.includes(day) || (day === 0 && hasLater) ? day : shown[0] ?? 0;
  const at = shown.indexOf(selected);
  const next = selected === 0 ? null : at < shown.length - 1 ? shown[at + 1] : hasLater ? 0 : null;

  return (
    <div className="plan-walk-two">
      <PlanDayPicker draft={draft} selected={selected} onSelect={onSelectDay} />
      <div className="min-w-0">
        {selected === 0
          ? <SavedForLater draft={draft} onChange={onChange} />
          : <PlanDay draft={draft} number={selected} check={check} onChange={onChange} />}
        {check.failed && selected !== 0 && (
          <p className="plan-walk-status">
            The map check stopped. Your places are kept either way.{' '}
            <button type="button" className="plan-walk-fix" onClick={check.retry}>Check again</button>
          </p>
        )}
        {next !== null && (
          <button type="button" className="plan-walk-nextday" onClick={() => onSelectDay(next)}>
            <span>Next</span>
            <b>{next ? townOfDay(draft, next) : 'Saved for later'}</b>
            <span>{`${next ? formatDay(dateOfDay(draft, next)) : plural(keptUndated(draft).length, 'place')} ›`}</span>
          </button>
        )}
      </div>
    </div>
  );
}
