import TripRouteCover, { locatedCount } from '../trips/TripRouteCover.jsx';
import { mastheadLine } from './shareOutline.js';

// The top of the shared page: eyebrow, title, one line, and a route band when the trip has one.
// The eyebrow is gold unless the page spends its gold on Today (eyebrowGold false), so the page holds one gold.
export default function ShareMasthead({ trip, dayCount, places, eyebrowGold = true }) {
  // D-42-6: the cover is drawn at two or more located places; one place has no route to show.
  const showCover = locatedCount(trip.destinationsGeo) >= 2;
  return (
    <header className="share-mast">
      <p className={`share-eye ${eyebrowGold ? 'is-gold' : 'is-mute'}`}>Shared itinerary</p>
      <h1 className="share-title">{trip.title}</h1>
      <p className="share-line">{mastheadLine(trip, dayCount, places)}</p>
      {showCover && <TripRouteCover layout="masthead" destinationsGeo={trip.destinationsGeo} />}
    </header>
  );
}
