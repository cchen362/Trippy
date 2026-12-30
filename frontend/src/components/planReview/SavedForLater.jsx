import { Bookmark } from 'lucide-react';
import PlanPlaceRow from './PlanPlaceRow.jsx';
import { outsideTrip, toggleRemoved } from '../../utils/planReview.js';

// D-47-18 (Plan 47): a place without a day has no pin state here; it gets its pin when a day takes it.
export default function SavedForLater({ draft, lone, onChange }) {
  return (
    <>
      {!lone && <header className="plan-walk-dayhead"><h3>Saved for later</h3></header>}
      <p className="plan-walk-hint">
        {lone
          ? 'They wait in Saved. Each empty day of your trip offers them, one tap to add.'
          : 'Your plan gives these no day. They wait in Saved, and an empty day offers them.'}
      </p>
      <ul>
        {draft.undated.map((place) => (
          <PlanPlaceRow
            key={place.ref}
            place={place}
            ring={<Bookmark size={13} />}
            ringClass="is-mark"
            status={outsideTrip(draft, place) ? `Saved under ${place.city}, which is not in this trip yet.` : null}
            removed={Boolean(draft.removed[place.ref])}
            onToggle={() => onChange((current) => toggleRemoved(current, place.ref))}
          />
        ))}
      </ul>
    </>
  );
}
