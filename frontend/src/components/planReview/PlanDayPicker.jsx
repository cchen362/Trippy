import { useLayoutEffect, useRef } from 'react';
import { Bookmark } from 'lucide-react';
import { dateOfDay, formatPill, keptUndated, nightGroups, plural } from '../../utils/planReview.js';

// New Trip's days, grouped by town, and how many places wait without one.
const ofDraft = (draft) => ({
  groups: nightGroups(draft).map((group) => ({
    ...group, days: group.days.map((number) => ({ number, label: formatPill(dateOfDay(draft, number)) })),
  })),
  later: draft.undated.length > 0 ? keptUndated(draft).length : null,
});

// Pills in a row on a phone; on a wider screen a list on the left, grouped by town. Given `draft`, or `groups` and `later`.
export default function PlanDayPicker({ draft, groups, later, selected, onSelect }) {
  const shown = draft ? ofDraft(draft) : { groups, later };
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
      {shown.groups.flatMap((group) => [
        <p key={`town:${group.days[0].number}`} className="plan-walk-pick-town">
          {group.town}{' '}
          {group.nights > 0 && <span>{plural(group.nights, 'night')}</span>}
        </p>,
        ...group.days.map(({ number, label }) => pill(number, <span>{label}</span>)),
      ])}
      {shown.later !== null && pill(0, <><Bookmark size={13} /><span>{`Later ${shown.later}`}</span></>, 'is-later')}
    </nav>
  );
}
