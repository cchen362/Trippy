import { useState } from 'react';
import NavigateIcon from '../today/NavigateIcon.jsx';
import NoteText from '../timeline/NoteText.jsx';
import StopPhoto from '../timeline/StopPhoto.jsx';
import { tokenizeNote } from '../../utils/noteLinks.js';
import { shareRenditionUrl } from './shareRendition.js';

const plainNote = (note) => tokenizeNote(note).map((segment) => segment.value).join('');

// A place on the shared page: Plan's card face, read-only. The photo is an <img> inside an open day
// only, lazy and at the 750px rendition (D-42-5). An untimed place shows no time (D-42-3: a hotel
// is sent without its clock time). D-42-7: the quiet Navigate sits on an open card only.
export default function SharePlaceCard({ stop, mapConfig }) {
  const [open, setOpen] = useState(false);
  const attribution = stop.unsplashPhotoUrl ? stop.photoAttribution : null;
  const pills = [stop.duration, stop.bestTime, stop.estimatedCost].filter(Boolean);

  return (
    <div className="relative pl-10">
      <span className="absolute left-[8px] top-8 w-[9px] h-[9px] rounded-full" style={{ background: 'var(--gold)' }} />
      <article className={`share-card${open ? ' is-open' : ''}`}>
        <StopPhoto stop={stop} src={shareRenditionUrl(stop.unsplashPhotoUrl)} loading="lazy" />
        {open && <div className="share-card-shade" />}
        <div className="share-card-in">
          <button type="button" className="share-card-toggle" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
            <span className="share-card-type">{stop.type}</span>
            <h3 className="share-card-title">{stop.title}</h3>
            {stop.time && <span className="share-card-time">{stop.time}</span>}
            {!open && stop.note && <span className="share-card-note">{plainNote(stop.note)}</span>}
          </button>
          {open && stop.note && <NoteText text={stop.note} clampLines={99} className="share-card-note-open" />}
          {open && (
            <div className="share-card-extra">
              {pills.length > 0 && (
                <p className="share-card-pills">{pills.map((pill) => <span key={pill}>{pill}</span>)}</p>
              )}
              <span className="share-card-nav">
                <NavigateIcon stop={stop} label={stop.title} mapConfig={mapConfig} tone="quiet" />
              </span>
            </div>
          )}
          {attribution && (
            <p className="share-card-credit">
              <a href={attribution.photographerUrl} target="_blank" rel="noopener noreferrer">{attribution.photographer}</a>
              {' / '}
              <a href={attribution.unsplashUrl} target="_blank" rel="noopener noreferrer">Unsplash</a>
            </p>
          )}
        </div>
      </article>
    </div>
  );
}
