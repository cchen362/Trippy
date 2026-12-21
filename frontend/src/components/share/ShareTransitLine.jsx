import NoteText from '../timeline/NoteText.jsx';
import PlanEyebrow from '../timeline/PlanEyebrow.jsx';

// A transit stop that is not a booking ("Car to Changi"): Plan's subordinate text, no card and no
// photo, and no tools. An untimed stop shows no time.
export default function ShareTransitLine({ stop }) {
  return (
    <div className="plan-line">
      <span className="plan-dot" />
      <div className="plan-line-head">
        <PlanEyebrow time={stop.time} labels={['Transit']} />
      </div>
      <h3 className="plan-line-title">{stop.title}</h3>
      {stop.note && <NoteText text={stop.note} clampLines={2} />}
    </div>
  );
}
