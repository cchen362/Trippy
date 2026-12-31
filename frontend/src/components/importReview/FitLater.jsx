import { Bookmark } from 'lucide-react';
import PlanPlaceRow from '../planReview/PlanPlaceRow.jsx';

// The places without a day (D-47-3, Plan 47), as laterRows gives them.
export default function FitLater({ rows, lone, onToggle }) {
  return (
    <>
      {!lone && <header className="plan-walk-dayhead"><h3>Saved for later</h3></header>}
      <p className="plan-walk-hint">
        {lone
          ? 'They wait in Saved. Each empty day of your trip offers them, one tap to add.'
          : 'Your plan gives these no day. They wait in Saved, and an empty day offers them.'}
      </p>
      <ul>
        {rows.map((row) => (
          <PlanPlaceRow
            key={row.ref}
            place={{ title: row.name, note: row.sub }}
            ring={<Bookmark size={13} />}
            ringClass="is-mark"
            status={row.note}
            held={row.status === 'held'}
            removed={row.status === 'removed'}
            onToggle={row.canToggle ? () => onToggle(row.ref) : null}
          />
        ))}
      </ul>
    </>
  );
}
