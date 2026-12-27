import { Bookmark } from 'lucide-react';

// D-44-10 (Plan 44): a day with rows shows one line under its date for what is saved and not yet planned.
export default function PlanSavedLine({ count, city, onOpen }) {
  return (
    <button type="button" className="plan-saved-link" onClick={onOpen}>
      <Bookmark size={12} strokeWidth={1.6} aria-hidden="true" />
      <span>{count} saved for {city} · not planned yet <span aria-hidden="true">→</span></span>
    </button>
  );
}
