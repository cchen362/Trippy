import FitDay from './FitDay.jsx';
import FitLater from './FitLater.jsx';
import MapCheckFailed from '../planReview/MapCheckFailed.jsx';
import NextDayButton from '../planReview/NextDayButton.jsx';
import PlanDayPicker from '../planReview/PlanDayPicker.jsx';
import { countsOf, dayList, laterRows, toggleItem } from '../../utils/importReview.js';
import { plural } from '../../utils/planReview.js';

// The days of the plan that fall in the trip, one at a time, then the places without a day as `day` 0.
export default function StepFitDays({ fit, day, check, onSelectDay, onChange }) {
  const onToggle = (id) => onChange((current) => toggleItem(current, id));
  const later = laterRows(fit);
  if (fit.days.length === 0) return <FitLater rows={later} lone onToggle={onToggle} />;

  const days = dayList(fit);
  const hasLater = later.length > 0;
  const laterCount = countsOf(fit).undated;
  const selected = days.some((d) => d.number === day) || (day === 0 && hasLater) ? day : days[0]?.number ?? 0;
  const at = days.findIndex((d) => d.number === selected);
  const next = selected === 0 ? null : days[at + 1] ?? (hasLater ? { number: 0 } : null);

  const groups = [];
  for (const { number, pill, town, isNewTown } of days) {
    if (isNewTown) groups.push({ town, nights: 0, days: [] });
    groups.at(-1).days.push({ number, label: pill });
  }

  return (
    <div className="plan-walk-two">
      <PlanDayPicker groups={groups} later={hasLater ? laterCount : null} selected={selected} onSelect={onSelectDay} />
      <div className="min-w-0">
        {selected === 0
          ? hasLater && <FitLater rows={later} onToggle={onToggle} />
          : <FitDay fit={fit} number={selected} check={check} onToggle={onToggle} />}
        {check.failed && selected !== 0 && <MapCheckFailed onRetry={check.retry} />}
        {next && (
          <NextDayButton
            name={next.number ? next.town : 'Saved for later'}
            detail={next.number ? next.day : plural(laterCount, 'place')}
            onClick={() => onSelectDay(next.number)}
          />
        )}
      </div>
    </div>
  );
}
