import PlanArrivalLine from '../timeline/PlanArrivalLine.jsx';
import PlanRail from '../timeline/PlanRail.jsx';
import ShareJourneyRow from './ShareJourneyRow.jsx';
import SharePlaceCard from './SharePlaceCard.jsx';
import ShareTransitLine from './ShareTransitLine.jsx';

function entryKey(entry) {
  if (entry.kind === 'line') return `line-${entry.line.kind}-${entry.line.journey.id}`;
  return `${entry.kind}-${entry.stop.id}`;
}

// One open day: Plan's rail with each entry of buildShareDays drawn by its kind. Nothing here edits.
export default function ShareDayTimeline({ entries, mapConfig }) {
  return (
    <PlanRail>
      <div className="space-y-4">
        {entries.map((entry) => (
          <div key={entryKey(entry)} className="list-none">
            {entry.kind === 'journey' && <ShareJourneyRow journey={entry.journey} legs={entry.legs} />}
            {entry.kind === 'line' && <PlanArrivalLine line={entry.line} />}
            {entry.kind === 'transit' && <ShareTransitLine stop={entry.stop} />}
            {entry.kind === 'place' && <SharePlaceCard stop={entry.stop} mapConfig={mapConfig} />}
          </div>
        ))}
      </div>
    </PlanRail>
  );
}
