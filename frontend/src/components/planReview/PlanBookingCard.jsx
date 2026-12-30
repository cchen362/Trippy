import { useState } from 'react';
import { X } from 'lucide-react';
import { bookingNote, bookingWhen, formatDay, plural } from '../../utils/planReview.js';

function Note({ note, onEdit, onEndOn, onStartOn }) {
  if (note.kind === 'assumed') {
    return (
      <p className="plan-walk-note">
        {note.from
          ? <>The nights are assumed from <q>{note.from}</q>. Edit them if you sleep elsewhere.</>
          : 'The nights are assumed. Edit them if you sleep elsewhere.'}
      </p>
    );
  }
  if (note.kind === 'no_time') {
    return (
      <p className="plan-walk-note">
        Your plan gives no departure time, so it shows on no day yet.{' '}
        <button type="button" className="plan-walk-fix" onClick={onEdit}>Add the time</button>
      </p>
    );
  }
  const after = note.kind === 'after';
  return (
    <p className="plan-walk-note">
      {after ? 'This is after your trip ends, so it shows on no day.' : 'This is before your trip starts, so it shows on no day.'}{' '}
      <button type="button" className="plan-walk-fix" onClick={() => (after ? onEndOn(note.date) : onStartOn(note.date))}>
        {`${after ? 'End' : 'Start'} the trip on ${formatDay(note.date)}`}
      </button>
    </p>
  );
}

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
      {note && <Note note={note} onEdit={onEdit} onEndOn={onEndOn} onStartOn={onStartOn} />}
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
