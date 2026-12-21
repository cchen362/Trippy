import { useState } from 'react';
import { JourneyLegList, JourneyRowBody } from '../timeline/JourneyRowText.jsx';
import PlanEyebrow from '../timeline/PlanEyebrow.jsx';
import { journeyRowText } from '../timeline/planJourneys.js';

// A journey's row on the shared page: the same words as Plan's JourneyRow, read-only. D-42-2: it
// carries route, times, airline and number only (the public legs hold nothing else, F-42-27), so
// there is no Navigate, no drag and no Remove. A single leg has nothing to open: plain text, no chevron.
export default function ShareJourneyRow({ journey, legs }) {
  const [open, setOpen] = useState(false);
  const text = journeyRowText(journey, legs);
  const canOpen = legs.length > 1;

  return (
    <div className="plan-line" data-testid="journey-row">
      <span className="plan-dot" />
      <div className="plan-line-head">
        <PlanEyebrow time={text.time} labels={text.eyebrow} />
        {canOpen && (
          <button
            type="button"
            className="share-chev"
            aria-hidden="true"
            tabIndex={-1}
            data-open={open}
            onClick={() => setOpen((value) => !value)}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
        )}
      </div>
      {canOpen ? (
        <button type="button" className="plan-line-text" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
          <JourneyRowBody text={text} />
        </button>
      ) : (
        <div className="plan-line-text share-line-static">
          <JourneyRowBody text={text} />
        </div>
      )}
      {canOpen && open && (
        <div className="plan-line-open">
          <JourneyLegList text={text} />
        </div>
      )}
    </div>
  );
}
