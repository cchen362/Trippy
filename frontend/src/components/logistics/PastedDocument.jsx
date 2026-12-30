import { useEffect, useRef } from 'react';
import CaptureThumb from '../import/CaptureThumb.jsx';

// D-47-22 (Plan 47): a pasted or dropped document is shown and asked about first, because this sheet has no "Read it" to
// stop a stray paste. The focus moves to the answer, which also brings the question into view on a long sheet.
export default function PastedDocument({ item, bookingTitle, saving, onKeep, onLeave }) {
  const keepRef = useRef(null);
  useEffect(() => { keepRef.current?.focus(); }, [item.id]);

  return (
    <div className="capture-ask">
      <CaptureThumb item={item} />
      <p className="min-w-0">Add {item.picture ? 'this picture' : <q>{item.name}</q>} to {bookingTitle}?</p>
      <div>
        <button ref={keepRef} type="button" className="plan-walk-outline" onClick={onKeep} disabled={saving}>{saving ? 'Adding…' : 'Add it'}</button>
        <button type="button" className="plan-walk-btn is-bare" onClick={onLeave} disabled={saving}>Not this</button>
      </div>
    </div>
  );
}
