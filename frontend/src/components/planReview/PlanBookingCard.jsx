import { useState } from 'react';
import { X } from 'lucide-react';
import BookingNote from './BookingNote.jsx';
import { bookingNote, bookingWhen, plural } from '../../utils/planReview.js';

export default function PlanBookingCard({ draft, entry, onEdit, onToggle, onEndOn, onStartOn }) {
  const [notesOpen, setNotesOpen] = useState(false);
  const { data } = entry;

  if (draft.removed[entry.id]) {
    return (
      <li className="plan-walk-booking is-gone">
        <h4>{data.title}</h4>
        <button type="button" className="plan-walk-act" onClick={onToggle}>Put back</button>
      </li>
    );
  }

  const note = bookingNote(draft, entry);
  const assumptions = data.assumptions ?? [];
  return (
    <li className="plan-walk-booking">
      <div className="plan-walk-booking-head">
        <p className="plan-walk-type">{data.type}</p>
        <button type="button" className="plan-walk-act" onClick={onEdit}>Edit</button>
        <button type="button" className="plan-walk-x" onClick={onToggle} aria-label={`Remove ${data.title}`}><X size={15} /></button>
      </div>
      <h4>{data.title}</h4>
      <p className="plan-walk-when">
        <span>{bookingWhen(draft, entry)}</span>
        {data.confirmationRef && <span className="plan-walk-ref">{data.confirmationRef}</span>}
      </p>
      {note && <BookingNote note={note} onEdit={onEdit} onEndOn={onEndOn} onStartOn={onStartOn} />}
      {assumptions.length > 0 && (
        <>
          <button type="button" className="plan-walk-notes" onClick={() => setNotesOpen((open) => !open)} aria-expanded={notesOpen}>
            {plural(assumptions.length, 'note')}
          </button>
          {notesOpen && assumptions.map((text) => <p key={text} className="plan-walk-note">{text}</p>)}
        </>
      )}
    </li>
  );
}
