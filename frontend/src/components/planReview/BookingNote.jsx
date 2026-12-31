import { formatDay } from '../../utils/planReview.js';

// The one note of a reviewed booking, as bookingNote gives it.
export default function BookingNote({ note, onEdit, onEndOn, onStartOn }) {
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
