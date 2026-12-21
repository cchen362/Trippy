import { Paperclip } from 'lucide-react';
import { tzFromIata } from '../../utils/airports.js';
import { namedDetailsOf } from '../../utils/bookingDetails.js';
import { formatTime, formatShortDate, costLineText } from './bookingCardUtils.js';
import {
  airportPlaceName, dayOffset, formatDuration, legDesignator, legIata, mergeExpenseSummaries,
  placeCity, resolvedAirlineName, terminalShort,
} from './bookingDisplay.js';
import CardConditions from './CardConditions.jsx';
import { cardConditionLines, conditionsAriaSuffix, readingAriaSuffix } from './cardConditions.js';

// A journey of two or more legs (D-40-1, D-40-21, D-40-22): one card, not one button. The header
// opens nothing, because no single booking stands behind it; each leg row opens that leg's sheet.

function stationName(leg, side) {
  const dj = leg.detailsJson || {};
  const name = side === 'origin' ? (dj.originStation || leg.origin) : (dj.destinationStation || leg.destination);
  return (name || '').trim().toUpperCase();
}

function legZone(leg, side) {
  if (leg.type !== 'flight') return (side === 'origin' ? leg.originTz : leg.destinationTz) || null;
  const stored = side === 'origin' ? leg.originTz : leg.destinationTz;
  return stored || tzFromIata(legIata(leg, side)) || null;
}

function legMeta(leg, minutes) {
  const named = namedDetailsOf(leg.type, leg.detailsJson);
  const parts = [formatDuration(minutes)];
  if (leg.type === 'flight') {
    const dep = terminalShort(leg.terminalOrStation);
    const arr = terminalShort(named.arrivalTerminal);
    if (dep && arr) parts.push(`${dep} \u2192 ${arr}`);
    else if (dep) parts.push(`${dep} \u2192`);
    else if (arr) parts.push(`\u2192 ${arr}`);
    parts.push(named.cabin);
  } else {
    parts.push(named.seatClass);
  }
  parts.push(named.seat);
  return parts.filter(Boolean);
}

function legRoute(leg) {
  const flight = leg.type === 'flight';
  const from = flight ? legIata(leg, 'origin') : stationName(leg, 'origin');
  const to = flight ? legIata(leg, 'destination') : stationName(leg, 'destination');
  const dep = formatTime(leg.startDatetime, legZone(leg, 'origin'));
  const arr = formatTime(leg.endDatetime, legZone(leg, 'destination'));
  return {
    text: `${[from, dep].filter(Boolean).join(' ')} \u2192 ${[to, arr].filter(Boolean).join(' ')}`,
    offset: dayOffset(leg.startDatetime, leg.endDatetime),
    from,
    to,
  };
}

function combinedReading(legIds, readingStatus) {
  const states = legIds.map((id) => readingStatus[id]);
  if (states.includes('reading')) return 'reading';
  if (states.includes('slow')) return 'slow';
  return undefined;
}

export default function JourneyCard({ journey, legs, factsByBooking = {}, readingStatus = {}, arrivedIds = [], onOpen }) {
  const first = legs[0];
  const last = legs[legs.length - 1];
  const flight = journey.type === 'flight';
  const stops = legs.length - 1;
  const stopsLabel = `${stops} ${stops === 1 ? 'stop' : 'stops'}`;

  const originCode = flight ? legIata(first, 'origin') : stationName(first, 'origin');
  const destCode = flight ? legIata(last, 'destination') : stationName(last, 'destination');
  const placeOf = (stored, code) => {
    const place = flight ? airportPlaceName(stored) : '';
    return place && place !== code ? place : '';
  };
  const placeLeft = placeOf(journey.origin, originCode);
  const placeRight = placeOf(journey.destination, destCode);

  const airlines = [...new Set(legs.map((leg) => resolvedAirlineName(leg)))];
  const sharedAirline = flight && airlines.length === 1 && airlines[0] ? airlines[0] : '';
  const eyebrow = sharedAirline ? sharedAirline.toUpperCase() : (flight ? 'Flight' : 'Train');

  const originZone = legZone(first, 'origin');
  const destZone = legZone(last, 'destination');
  const lastNamed = namedDetailsOf(last.type, last.detailsJson);
  const hasTimes = first.startDatetime || last.endDatetime;
  const depLabel = flight ? `DEPART \u00b7 ${originCode}` : 'DEPART';
  const arrLabel = flight ? `ARRIVE \u00b7 ${destCode}` : 'ARRIVE';

  const allFacts = legs.flatMap((leg) => factsByBooking[leg.id] || []);
  const conditionLines = cardConditionLines(allFacts);
  const reading = combinedReading(legs.map((leg) => leg.id), readingStatus);
  const arrived = legs.some((leg) => arrivedIds.includes(leg.id));
  const hasDocuments = legs.some((leg) => leg.documents?.length > 0);
  const ref = legs.map((leg) => leg.confirmationRef).find(Boolean) || '';
  const costLine = costLineText(mergeExpenseSummaries(legs.map((leg) => leg.expenseSummary)));

  const routeLabel = originCode && destCode ? `${originCode} to ${destCode}` : first.title;
  const ariaLabel = `${flight ? 'Flight' : 'Train'} journey: ${routeLabel}, ${stopsLabel}.${conditionsAriaSuffix(conditionLines)}${readingAriaSuffix(reading)}`;

  const rows = [];
  legs.forEach((leg, index) => {
    const route = legRoute(leg);
    const meta = legMeta(leg, journey.legs?.find((entry) => entry.id === leg.id)?.minutes);
    const designator = legDesignator(leg);
    const from = placeCity(leg.origin) || route.from;
    const to = placeCity(leg.destination) || route.to;
    rows.push(
      <button
        key={leg.id}
        type="button"
        className="logistics-leg"
        onClick={() => onOpen(leg)}
        aria-label={`${designator}, ${from} to ${to}. Opens details.`}
      >
        <span className="min-w-0">
          <span className="logistics-leg-head">
            <span className="logistics-leg-number">{designator}</span>
            <span className="logistics-leg-route">
              {route.text}
              {route.offset && <span className="logistics-day-offset">{route.offset}</span>}
            </span>
          </span>
          {meta.length > 0 && (
            <span className="logistics-leg-meta">
              {meta.map((item) => <span key={item}>{item}</span>)}
            </span>
          )}
        </span>
        <span className="logistics-leg-chevron" aria-hidden="true">&rsaquo;</span>
      </button>,
    );
    const layover = journey.layovers?.[index];
    if (index < legs.length - 1 && layover) {
      const where = placeCity(layover.place);
      const duration = formatDuration(layover.minutes);
      const text = [duration, where && (duration ? `in ${where}` : `In ${where}`)].filter(Boolean).join(' ');
      if (text) {
        rows.push(<p key={`layover-${leg.id}`} className="logistics-layover"><span>{text}</span></p>);
      }
    }
  });

  return (
    <article className="logistics-card logistics-journey-card" aria-label={ariaLabel}>
      <span className="logistics-keyline" aria-hidden="true" />
      {hasDocuments && (
        <Paperclip size={16} className="logistics-card-clip" aria-label="Documents attached" />
      )}
      <div className="logistics-journey-summary">
        <div className="logistics-card-top logistics-transit-top">
          <p className="logistics-eyebrow">{eyebrow}</p>
          <div className="logistics-route-grid">
            <span className={`logistics-route-code${flight ? '' : ' logistics-route-code-station'}`}>{originCode || '\u2014'}</span>
            <span className="logistics-route-center">{stopsLabel}</span>
            <span className={`logistics-route-code logistics-route-code-right${flight ? '' : ' logistics-route-code-station'}`}>{destCode || '\u2014'}</span>
          </div>
          {(placeLeft || placeRight || journey.minutes) && (
            <div className="logistics-route-grid logistics-route-places">
              <span className="logistics-route-place">{placeLeft}</span>
              <span className="logistics-duration">{formatDuration(journey.minutes)}</span>
              <span className="logistics-route-place text-right">{placeRight}</span>
            </div>
          )}
        </div>

        {hasTimes && (
          <div className="logistics-transit-body logistics-journey-times">
            <div className="logistics-time-grid">
              <div>
                <p className="logistics-time">{formatTime(first.startDatetime, originZone)}</p>
                <p className="logistics-time-label logistics-time-label-parts">
                  <span>{depLabel}</span>
                  {flight && terminalShort(first.terminalOrStation) && <span>{terminalShort(first.terminalOrStation)}</span>}
                </p>
                <p className="logistics-date">{formatShortDate(first.startDatetime, originZone)}</p>
              </div>
              <div className="text-right">
                <p className="logistics-time">
                  {formatTime(last.endDatetime, destZone)}
                  {dayOffset(first.startDatetime, last.endDatetime) && (
                    <span className="logistics-day-offset">{dayOffset(first.startDatetime, last.endDatetime)}</span>
                  )}
                </p>
                <p className="logistics-time-label logistics-time-label-parts">
                  <span>{arrLabel}</span>
                  {flight && terminalShort(lastNamed.arrivalTerminal) && <span>{terminalShort(lastNamed.arrivalTerminal)}</span>}
                </p>
                <p className="logistics-date">{formatShortDate(last.endDatetime, destZone)}</p>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="logistics-journey-legs">{rows}</div>

      <div className="logistics-journey-foot">
        <CardConditions lines={conditionLines} variant="journey" reading={reading} arrived={arrived} />
        <div className="logistics-footer-line" />
        {ref && (
          <div className="logistics-footer-row">
            <span className="logistics-footer-label">BOOKING REF</span>
            <span className="logistics-footer-value">{ref}</span>
          </div>
        )}
        <div className="logistics-footer-row" style={ref ? { marginTop: 6 } : undefined}>
          <span className="logistics-footer-label">COST</span>
          <span className="logistics-footer-value" style={{ color: 'var(--cream-dim)' }}>{costLine}</span>
        </div>
      </div>
    </article>
  );
}
