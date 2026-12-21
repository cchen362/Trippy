import { Fragment } from 'react';

// The words of a journey row, drawn by Plan's JourneyRow and the shared page's ShareJourneyRow from
// the same journeyRowText result, so the two can never word a journey differently (D-40-2, D-40-19).

export function JourneyRowBody({ text }) {
  return (
    <>
      <h3 className="plan-line-title">{text.title}</h3>
      {text.body && <p className="plan-line-body">{text.body}</p>}
      {text.meta.length > 0 && (
        <p className="plan-line-meta">{text.meta.map((item, i) => <span key={i}>{item}</span>)}</p>
      )}
    </>
  );
}

export function JourneyLegList({ text }) {
  return text.legLines.map((leg, i) => (
    <Fragment key={i}>
      <p className="plan-line-leg">
        <b>{leg.designator}</b> {leg.route}{leg.offset ? <sup>{leg.offset}</sup> : null}
      </p>
      {text.layovers[i] && <p className="plan-line-lay">{text.layovers[i].text}</p>}
    </Fragment>
  ));
}
