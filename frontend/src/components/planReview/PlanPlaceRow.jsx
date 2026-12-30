import { X } from 'lucide-react';

// One place of the review. `ring` is what stands before its name; a removed place keeps its row, with Put back.
export default function PlanPlaceRow({ place, ring, ringClass = '', time, status, removed, onToggle }) {
  return (
    <li className={`plan-walk-place${removed ? ' is-gone' : ''}`}>
      <span className={`plan-walk-ring ${ringClass}`} aria-hidden="true">{ring}</span>
      <div className="min-w-0">
        <p className="plan-walk-name">
          {time && <span>{time}</span>}
          {place.title}
        </p>
        {!removed && place.note && <p className="plan-walk-sub">{place.note}</p>}
        {!removed && status && <p className="plan-walk-status">{status}</p>}
      </div>
      {removed
        ? <button type="button" className="plan-walk-act plan-walk-back" onClick={onToggle}>Put back</button>
        : <button type="button" className="plan-walk-x" onClick={onToggle} aria-label={`Remove ${place.title}`}><X size={15} /></button>}
    </li>
  );
}
