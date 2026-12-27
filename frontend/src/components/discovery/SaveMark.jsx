import { Bookmark } from 'lucide-react';

// D-44-6 (Plan 44): the save mark, one button in the card heading.
// D-44-7 (Plan 44): three looks, filled for yours, outlined for a trip-mate's, faint for nobody's.
export default function SaveMark({ mark }) {
  const { look, label, disabled, onToggle } = mark;
  return (
    <button
      type="button"
      className={`discovery-card-save${look === 'none' ? '' : ` is-${look}`}`}
      aria-pressed={look === 'mine'}
      aria-label={label}
      disabled={disabled}
      onClick={onToggle}
    >
      <Bookmark size={17} strokeWidth={1.6} aria-hidden="true" />
    </button>
  );
}
