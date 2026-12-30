import PlanBookingCard from './PlanBookingCard.jsx';
import { startTripOn, toggleRemoved } from '../../utils/planReview.js';

export default function StepBookings({ draft, onChange, onEdit }) {
  return (
    <ul className="plan-walk-bookings">
      {draft.bookings.map((entry) => (
        <PlanBookingCard
          key={entry.id}
          draft={draft}
          entry={entry}
          onEdit={() => onEdit(entry.id)}
          onToggle={() => onChange((current) => toggleRemoved(current, entry.id))}
          onEndOn={(endDate) => onChange((current) => ({ ...current, endDate }))}
          onStartOn={(startDate) => onChange((current) => startTripOn(current, startDate))}
        />
      ))}
    </ul>
  );
}
