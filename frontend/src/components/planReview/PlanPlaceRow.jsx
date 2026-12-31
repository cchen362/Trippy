import { Check, X } from 'lucide-react';

// One place of the review. `ring` is what stands before its name; a removed place keeps its row, with Put back.
// A `held` one is in the trip already: `status` says where, and `onToggle`, if it has one, adds it all the same.
export default function PlanPlaceRow({ place, ring, ringClass = '', time, status, removed, held, onToggle }) {
  let action = <button type="button" className="plan-walk-x" onClick={onToggle} aria-label={`Remove ${place.title}`}><X size={15} /></button>;
  if (removed) action = <button type="button" className="plan-walk-act plan-walk-back" onClick={onToggle}>Put back</button>;
  if (held) action = onToggle ? <button type="button" className="plan-walk-act plan-walk-back" onClick={onToggle}>Add too</button> : <span />;
  return (
    <li className={`plan-walk-place${removed ? ' is-gone' : ''}${held ? ' is-held' : ''}`}>
      <span className={`plan-walk-ring ${held ? '' : ringClass}`} aria-hidden="true">{held ? <Check size={14} /> : ring}</span>
      <div className="min-w-0">
        <p className="plan-walk-name">
          {time && <span>{time}</span>}
          {place.title}
        </p>
        {!removed && !held && place.note && <p className="plan-walk-sub">{place.note}</p>}
        {!removed && status && <p className="plan-walk-status">{status}</p>}
      </div>
      {action}
    </li>
  );
}
