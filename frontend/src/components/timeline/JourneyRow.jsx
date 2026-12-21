import { useEffect, useState } from 'react';
import { placeCity } from '../logistics/bookingDisplay.js';
import NavigateIcon from '../today/NavigateIcon.jsx';
import DragHandle from './DragHandle.jsx';
import { JourneyLegList, JourneyRowBody } from './JourneyRowText.jsx';
import PlanEyebrow from './PlanEyebrow.jsx';
import { journeyRowText, removeConfirmText } from './planJourneys.js';

// A journey's row in Plan, hosted by its first leg's stop (D-40-11). D-40-19: it is text, not a card:
// no border, no fill, no gold. A booking's stop is locked (D-39-20), so there is no note, time or
// Move here; the stop's stored note is not shown either (Plan 40 §3.4).
export default function JourneyRow({ stop, journey, legs, landingStop, expanded, onExpand, onDelete, dragHandleProps, mapConfig }) {
  const [confirming, setConfirming] = useState(false);
  const text = journeyRowText(journey, legs);

  useEffect(() => {
    if (!expanded) setConfirming(false);
  }, [expanded]);

  const destination = placeCity(journey.destination);

  return (
    <div className="plan-line" data-testid="journey-row">
      <span className="plan-dot" />
      <div className="plan-line-head">
        <PlanEyebrow time={text.time} labels={text.eyebrow} />
        <span className="plan-line-tools">
          <NavigateIcon stop={landingStop || stop} label={destination || text.title} mapConfig={mapConfig} tone="quiet" />
          <DragHandle dragHandleProps={dragHandleProps} />
        </span>
      </div>
      <button type="button" className="plan-line-text" onClick={() => onExpand(stop.id)} aria-expanded={expanded}>
        <JourneyRowBody text={text} />
      </button>

      {expanded && (
        <div className="plan-line-open">
          <JourneyLegList text={text} />
          {!confirming ? (
            <div className="plan-line-actions">
              <button type="button" onClick={() => setConfirming(true)}>Remove</button>
            </div>
          ) : (
            <div>
              {/* D-40-14: one Remove hides every leg of the journey; the backend does it in one request. */}
              <p className="plan-line-confirm">{removeConfirmText(legs)}</p>
              <div className="plan-line-actions">
                <button type="button" className="modal-danger-text" onClick={() => onDelete(stop.id)}>Remove?</button>
                <button type="button" onClick={() => setConfirming(false)}>Cancel</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
