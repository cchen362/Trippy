import { useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import AnchoredList from '../common/AnchoredList.jsx';
import { formatDay } from '../../utils/planReview.js';

// D-47-31 (Plan 47): Plan has one "+ Add", with one place for the open day or an import for the whole trip.
export default function AddMenu({ day, onAddPlace, onImport }) {
  const anchorRef = useRef(null);
  const [open, setOpen] = useState(false);

  // The focus goes back to the button first, so the sheet that opens returns it there when it closes.
  const choose = (action) => () => {
    anchorRef.current?.focus();
    setOpen(false);
    action();
  };

  let placeLine = 'Open a day first';
  if (day) placeLine = day.date ? `Search for one and put it on ${formatDay(day.date)}` : 'Search for one and put it on this day';

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        onClick={() => setOpen((was) => !was)}
        aria-haspopup="menu"
        aria-expanded={open}
        style={{
          fontFamily: "'DM Mono', monospace",
          fontSize: '11px',
          letterSpacing: '0.18em',
          textTransform: 'uppercase',
          color: 'var(--gold)',
          border: '1px solid rgba(201,168,76,0.4)',
          borderRadius: '999px',
          padding: '5px 14px',
          background: 'transparent',
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          gap: '7px',
        }}
      >
        <Plus size={13} />
        ADD
      </button>
      {open && (
        <AnchoredList anchorRef={anchorRef} onClose={() => setOpen(false)} prefer="below" role="menu" label="Add" className="add-menu">
          <button type="button" role="menuitem" onClick={choose(onAddPlace)} disabled={!day}>
            <b>A place</b>
            <span>{placeLine}</span>
          </button>
          <button type="button" role="menuitem" onClick={choose(onImport)}>
            <b>Import</b>
            <span>A plan, your notes or confirmations, for the whole trip</span>
          </button>
        </AnchoredList>
      )}
    </>
  );
}
