import { useState } from 'react';
import { X } from 'lucide-react';
import BookingNote from '../planReview/BookingNote.jsx';
import { plural } from '../../utils/planReview.js';

// One booking of bookingCards: held by the trip already, taken out, or going in.
export default function FitBookingCard({ card, onEdit, onToggle, onReach }) {
  const [notesOpen, setNotesOpen] = useState(false);
  const { status, title, type, when, reference, held, beside, note, assumptions } = card;

  // D-47-30 (Plan 47): what the trip already has is left out, says why, and goes in with one tap.
  if (status === 'held') {
    return (
      <li className="fit-held">
        <p className="plan-walk-type">{type}</p>
        <h4>{title}</h4>
        <p>{held}</p>
        <button type="button" className="plan-walk-act" onClick={onToggle}>Add it anyway</button>
      </li>
    );
  }
  if (status === 'removed') {
    return (
      <li className="plan-walk-booking is-gone">
        <h4>{title}</h4>
        <button type="button" className="plan-walk-act" onClick={onToggle}>Put back</button>
      </li>
    );
  }
  return (
    <li className="plan-walk-booking">
      <div className="plan-walk-booking-head">
        <p className="plan-walk-type">{type}</p>
        <button type="button" className="plan-walk-act" onClick={onEdit}>Edit</button>
        <button type="button" className="plan-walk-x" onClick={onToggle} aria-label={`Remove ${title}`}><X size={15} /></button>
      </div>
      <h4>{title}</h4>
      <p className="plan-walk-when">
        <span>{when}</span>
        {reference && <span className="plan-walk-ref">{reference}</span>}
      </p>
      {beside && <p className="plan-walk-note">{beside}</p>}
      {note && <BookingNote note={note} onEdit={onEdit} onEndOn={onReach} onStartOn={onReach} />}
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
