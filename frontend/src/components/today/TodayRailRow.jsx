import { useState } from 'react';
import { Check } from 'lucide-react';
import PlanEyebrow from '../timeline/PlanEyebrow.jsx';
import PlanArrivalLine from '../timeline/PlanArrivalLine.jsx';
import { clockIn } from './todayText.js';

const firstLine = (note) => String(note || '').split('\n').find((line) => line.trim()) || '';

// One row of the rest of the day, in Plan's text look. `readOnly` is a row inside the earlier fold: no tick, no Undo
// here (the fold draws that), and it is dimmed by the list that holds it.
// D-41-7 (Plan 41): a place is ticked off here, quietly; a booking's stop, a journey, an arrival line and the hotel never carry a tick.
// D-41-5 (Plan 41): a row carries no photo; the photo belongs to the Now block alone.
export default function TodayRailRow({ item, restZoneLabel = null, here = null, readOnly = false, onOpenBooking, onTick, tickingId = null }) {
  const [open, setOpen] = useState(false);

  if (item.kind === 'arrival') {
    return <PlanArrivalLine line={{ kind: 'arrival', journey: item.journey, legs: item.legs }} />;
  }

  if (item.kind === 'place') {
    const body = firstLine(item.note);
    const expandable = Boolean(item.note || item.duration);
    const ticking = tickingId === item.id;
    const canTick = !readOnly && item.tickable && !item.ticked;
    const zoneLabel = item.zoneLabel && item.zoneLabel !== restZoneLabel ? item.zoneLabel : null;
    const title = <h3 className="plan-line-title">{item.title}</h3>;
    const bodyEl = body ? <p className="plan-line-body">{body}</p> : null;
    return (
      <div className={`plan-line${item.time ? '' : ' td-notime'}${canTick ? ' has-tick' : ''}`}>
        <span className="plan-dot" />
        {item.time && (
          <div className="plan-line-head">
            <PlanEyebrow time={item.time} labels={zoneLabel ? [zoneLabel] : []} />
          </div>
        )}
        {expandable ? (
          <button type="button" className="plan-line-text" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {title}
            {bodyEl}
          </button>
        ) : (
          <>
            {title}
            {bodyEl}
          </>
        )}
        {canTick && (
          <button type="button" className="td-tick-btn" aria-label={`Done with ${item.title}`} disabled={ticking} onClick={() => onTick?.(item, true)}>
            <i><Check size={14} /></i>
          </button>
        )}
        {open && expandable && (
          <div className="td-row-open">
            {item.note && <p className="plan-line-body">{item.note}</p>}
            {item.duration && <p className="plan-line-meta"><span>{item.duration}</span></p>}
          </div>
        )}
        {readOnly && item.ticked && item.doneAt && here && (
          <p className="plan-line-meta"><span>done {clockIn(new Date(item.doneAt), here.zone)}</span></p>
        )}
      </div>
    );
  }

  if (item.kind === 'journey') {
    const text = item.text;
    const target = item.focusLeg || item.legs?.[0] || item.booking;
    return (
      <div className="plan-line">
        <span className="plan-dot" />
        <div className="plan-line-head">
          <PlanEyebrow time={text.time} labels={text.eyebrow} />
        </div>
        <button type="button" className="plan-line-text" onClick={() => onOpenBooking?.(target)}>
          <h3 className="plan-line-title">{text.title}</h3>
          {text.body && <p className="plan-line-body">{text.body}</p>}
          {text.meta?.length > 0 && (
            <p className="plan-line-meta">{text.meta.map((m, i) => <span key={i}>{m}</span>)}</p>
          )}
        </button>
      </div>
    );
  }

  if (item.kind === 'booking' || item.kind === 'checkout') {
    const label = item.kind === 'checkout' ? 'Check out by' : item.booking?.type;
    return (
      <div className="plan-line">
        <span className="plan-dot" />
        <div className="plan-line-head">
          <PlanEyebrow time={item.time} labels={[label]} />
        </div>
        <button type="button" className="plan-line-text" onClick={() => onOpenBooking?.(item.booking)}>
          <h3 className="plan-line-title">{item.title}</h3>
        </button>
      </div>
    );
  }

  // checkin and hotel never reach the rest of the day: the model shows each once, as Now or Tonight.
  return null;
}
