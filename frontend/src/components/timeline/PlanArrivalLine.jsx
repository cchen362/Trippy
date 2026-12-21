import PlanEyebrow from './PlanEyebrow.jsx';
import { arrivalLineText, transitLineText } from './planJourneys.js';

// Where a journey lands, or that it is still on the way: a few lines of text hanging off the rail
// (D-40-2, D-40-19). It is not a stop, so it has no tools, cannot be dragged and takes no focus.
export default function PlanArrivalLine({ line }) {
  const text = line.kind === 'transit'
    ? transitLineText(line.journey, line.legs, line.date)
    : arrivalLineText(line.journey, line.legs);

  return (
    <div className="plan-line plan-arrival" data-testid="plan-arrival-line">
      <span className="plan-tick" />
      <div className="plan-line-head">
        <PlanEyebrow time={text.time} labels={text.eyebrow} />
      </div>
      <h3 className="plan-line-title">{text.title}</h3>
      {text.body && <p className="plan-line-body">{text.body}</p>}
      {text.meta.length > 0 && (
        <p className="plan-line-meta">{text.meta.map((item, i) => <span key={i}>{item}</span>)}</p>
      )}
    </div>
  );
}
