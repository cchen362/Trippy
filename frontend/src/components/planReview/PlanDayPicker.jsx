import { useLayoutEffect, useRef } from 'react';
import { Bookmark } from 'lucide-react';
import { dateOfDay, formatPill, keptUndated, nightGroups, plural } from '../../utils/planReview.js';

// Pills in a row on a phone; on a wider screen a list on the left, grouped by town.
export default function PlanDayPicker({ draft, selected, onSelect }) {
  const rowRef = useRef(null);

  useLayoutEffect(() => {
    const row = rowRef.current;
    const on = row?.querySelector('[aria-current="true"]');
    if (on) row.scrollLeft = on.offsetLeft - row.clientWidth / 2 + on.offsetWidth / 2;
  }, [selected]);

  const pill = (number, children, className = '') => (
    <button key={number} type="button" className={className} onClick={() => onSelect(number)} aria-current={selected === number ? 'true' : undefined}>
      {children}
    </button>
  );

  return (
    <nav ref={rowRef} className="plan-walk-pick" aria-label="Days">
      {nightGroups(draft).flatMap((group) => [
        <p key={`town:${group.days[0]}`} className="plan-walk-pick-town">
          {group.town}{' '}
          {group.nights > 0 && <span>{plural(group.nights, 'night')}</span>}
        </p>,
        ...group.days.map((number) => pill(number, <span>{formatPill(dateOfDay(draft, number))}</span>)),
      ])}
      {draft.undated.length > 0 && pill(0, <><Bookmark size={13} /><span>{`Later ${keptUndated(draft).length}`}</span></>, 'is-later')}
    </nav>
  );
}
