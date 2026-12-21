import { countdownText } from './todayText.js';

// D-41-3 (Plan 41): the next thing with a clock time sits under the Now block, in gold only when it is under an hour away.
export default function NextFixedLine({ nextFixed }) {
  if (!nextFixed) return null;
  const { item } = nextFixed;
  const name = item.kind === 'journey' ? item.text?.title || item.title : item.title;
  const count = countdownText(nextFixed.minutesAway);

  return (
    <div className="td-next">
      <span className="td-next-label">Next fixed time</span>
      <span className="td-next-time">{nextFixed.time}</span>
      <span className="td-next-name">{name}</span>
      {nextFixed.zoneLabel && <span className="td-next-count">{nextFixed.zoneLabel}</span>}
      {count && <span className={`td-next-count${nextFixed.soon ? ' is-soon' : ''}`}>{count}</span>}
    </div>
  );
}
