import FitBookingCard from './FitBookingCard.jsx';
import { bookingCards, reachTo, toggleItem } from '../../utils/importReview.js';

export default function StepBooked({ fit, onChange, onEdit }) {
  return (
    <ul className="plan-walk-bookings">
      {bookingCards(fit).map((card) => (
        <FitBookingCard
          key={card.id}
          card={card}
          onEdit={() => onEdit(card.id)}
          onToggle={() => onChange((current) => toggleItem(current, card.id))}
          onReach={(date) => onChange((current) => reachTo(current, date))}
        />
      ))}
    </ul>
  );
}
