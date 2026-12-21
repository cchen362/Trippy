import { useState } from 'react';
import { Check, FileText } from 'lucide-react';
import DocumentViewer from '../documents/DocumentViewer.jsx';
import NavigateIcon from './NavigateIcon.jsx';
import StatusPill from './StatusPill.jsx';
import {
  actionsOf, bodyOf, documentLabel, eyebrowOf, focusBooking, goldRule, metaOf, opensSheet, timeOf,
} from './nowBlockParts.js';

// Plan 41 W3. D-41-1 (Plan 41): the Now block is the one framed panel on Today, in the obsidian material.
// It draws the model's `now` item and decides nothing: every word comes from the model or Plan's wording.

// D-41-5 (Plan 41): the photo is a place's alone, the stored URL reused and never fetched; the credit matches StopCard's.
function PhotoCredit({ attribution }) {
  if (!attribution?.photographer) return null;
  return (
    <p className="td-credit">
      PHOTO —{' '}
      <a href={attribution.photographerUrl} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>
        {attribution.photographer}
      </a>
      {' / '}
      <a href={attribution.unsplashUrl} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>
        Unsplash
      </a>
    </p>
  );
}

// §3.8, F-41-17: Ticket offers every document of the booking in focus, never just the first.
function TicketAction({ booking, onView, listOpen, onToggle }) {
  const documents = booking?.documents || [];
  if (documents.length === 0) return null;
  const stop = (fn) => (event) => { event.stopPropagation(); fn(); };
  return (
    <>
      <button type="button" className="td-act" onClick={stop(() => (documents.length === 1 ? onView(documents[0]) : onToggle()))}
        aria-expanded={documents.length > 1 ? listOpen : undefined}>
        <FileText size={14} />
        Ticket
      </button>
      {documents.length > 1 && listOpen && (
        <div className="td-docs">
          {documents.map((doc, i) => (
            <button key={doc.url} type="button" className="td-act" onClick={stop(() => onView(doc))}>
              <FileText size={14} />
              {documentLabel(doc, i)}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

export default function NowBlock({ item, now, muteEyebrow = false, mapConfig = null, onOpenBooking, onTick, ticking = false }) {
  const [viewing, setViewing] = useState(null);
  const [listOpen, setListOpen] = useState(false);
  if (!item) return null;

  const opens = opensSheet(item);
  const eyebrow = eyebrowOf(item);
  const time = timeOf(item);
  // D-41-3 (Plan 41): one gold element: the countdown, else the eyebrow's first word; muted when the next fixed time is close.
  const { count, goldEyebrow, muteEyebrow: muted } = goldRule(item, now, muteEyebrow);
  const meta = metaOf(item);
  const body = bodyOf(item);
  const actions = actionsOf(item, mapConfig);
  const photo = item.kind === 'place' ? item.photo : null;
  const open = () => onOpenBooking?.(focusBooking(item));
  // D-41-6 (Plan 41): at most two conditions, from the booking's own documents.
  const conditions = item.conditions || [];

  const ariaLabel = opens ? `${item.title || 'Now'}. Opens details.` : undefined;
  const interactive = opens
    ? {
      role: 'button',
      tabIndex: 0,
      'aria-label': ariaLabel,
      onClick: open,
      onKeyDown: (event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          open();
        }
      },
    }
    : {};

  const renderAction = (action, index) => {
    switch (action.type) {
      case 'navigate':
        return <NavigateIcon key={`n${index}`} variant="action" stop={action.stop} label={action.label} mapConfig={mapConfig} />;
      case 'ticket':
        return <TicketAction key={`t${index}`} booking={action.booking} listOpen={listOpen} onToggle={() => setListOpen((v) => !v)} onView={setViewing} />;
      case 'status':
        return <StatusPill key={`s${index}`} variant="action" booking={action.booking} />;
      case 'done':
        // D-41-7 (Plan 41): Done is a quiet button, never gold.
        return (
          <button key={`d${index}`} type="button" className="td-act" disabled={ticking}
            onClick={(event) => { event.stopPropagation(); onTick?.(item); }}>
            <Check size={14} />
            Done
          </button>
        );
      default:
        return null;
    }
  };

  return (
    <>
      <section className={`td-now td-fade${opens ? ' is-tappable' : ''}`} aria-label={opens ? undefined : 'Now'} {...interactive}>
        {photo?.url && (
          <>
            <img className="td-photo" src={photo.url} alt="" />
            <div className="td-overlay" />
          </>
        )}
        {opens && <span className="td-chevron" aria-hidden="true">&rsaquo;</span>}
        <div className="td-now-in">
          {eyebrow.length > 0 && (
            <p className={`td-now-eyebrow${muted ? ' is-mute' : ''}`}>
              {eyebrow.map((word, i) => <span key={`${word}-${i}`} className={i === 0 && goldEyebrow ? 'td-gold' : undefined}>{word}</span>)}
            </p>
          )}
          {(time || count) && (
            <div className="td-timerow">
              {time && <span className="td-time">{time}</span>}
              {count && <span className="td-count">{count}</span>}
              {time && item.zoneLabel && <span className="td-zone">{item.zoneLabel}</span>}
            </div>
          )}
          {item.title && <h2 className="td-now-title">{item.title}</h2>}
          {body && <p className="td-now-body">{body}</p>}
          {(meta.plain.length > 0 || meta.ref) && (
            <p className="td-now-meta">
              {meta.plain.map((value, i) => <span key={`${value}-${i}`}>{value}</span>)}
              {meta.ref && <span className="is-quiet">{meta.ref}</span>}
            </p>
          )}
          {conditions.length > 0 && (
            <ul className="td-conditions">
              {conditions.map((c) => <li key={c.key}><b>{c.label}</b> · {c.value}</li>)}
            </ul>
          )}
          {photo?.url && <PhotoCredit attribution={photo.attribution} />}
          {actions.length > 0 && <div className="td-actions">{actions.map(renderAction)}</div>}
        </div>
      </section>
      {viewing && <DocumentViewer document={viewing} onClose={() => setViewing(null)} />}
    </>
  );
}
