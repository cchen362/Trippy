import { formatTime, formatShortDate, costLineText } from './bookingCardUtils.js';
import { tzFromIata } from '../../utils/airports.js';
import { namedDetailsOf } from '../../utils/bookingDetails.js';
import {
  airportPlaceName, dayOffset, formatDuration, legIata, resolvedAirlineName, terminalShort,
} from './bookingDisplay.js';
import TicketStubCard from './TicketStubCard.jsx';
import { cardConditionLines, conditionsAriaSuffix, readingAriaSuffix } from './cardConditions.js';

// `minutes` is the leg's flight time from its journey (D-40-10), absent when a zone is missing.
export default function FlightBookingCard({ booking, facts, reading, arrived, onOpen, minutes }) {
  const dj = booking.detailsJson || {};
  const named = namedDetailsOf('flight', dj);

  const originIata = legIata(booking, 'origin');
  const destIata = legIata(booking, 'destination');

  const carrierCode = dj.carrierCode || '';
  const flightNumber = dj.flightNumber || '';
  // F-40-19: the resolved name (stored, else the carrier-code table), never detailsJson alone.
  const airlineName = resolvedAirlineName(booking);

  // The flight number lives between the airport codes, as on a boarding pass; the eyebrow
  // names the airline only, so the number is never printed twice.
  const centerGlyph = carrierCode && flightNumber
    ? `${carrierCode} ${flightNumber}`
    : booking.title;

  const eyebrow = airlineName ? airlineName.toUpperCase() : 'Flight';

  const originTz = booking.originTz || tzFromIata(originIata) || null;
  const destTz   = booking.destinationTz || tzFromIata(destIata) || null;

  const leftTime = formatTime(booking.startDatetime, originTz);
  const rightTime = formatTime(booking.endDatetime, destTz);
  const leftDate = formatShortDate(booking.startDatetime, originTz);
  const rightDate = formatShortDate(booking.endDatetime, destTz);

  // Depart label includes the IATA for clarity (matches boarding-pass convention).
  const leftLabel = originIata ? `DEPART · ${originIata}` : 'DEPART';
  const rightLabel = destIata ? `ARRIVE · ${destIata}` : 'ARRIVE';

  // Graceful degradation: no times from lookup → show departure date instead.
  const hasTimes = leftTime || rightTime;

  const routeLabel = originIata && destIata
    ? `${originIata} to ${destIata}`
    : booking.title;

  const conditionLines = cardConditionLines(facts);

  // D-40-22: a card shows terminals, cabin and seat only; a detail Trippy does not hold takes no space (D-40-5).
  const placeOf = (stored, iata) => {
    const place = airportPlaceName(stored);
    return place && place !== iata ? place : '';
  };
  const detailLine = [named.cabin, named.seat && `Seat ${named.seat}`].filter(Boolean);

  return (
    <TicketStubCard
      ariaLabel={`Flight booking: ${routeLabel}.${conditionsAriaSuffix(conditionLines)}${readingAriaSuffix(reading)} Opens details.`}
      eyebrow={eyebrow}
      leftCode={originIata || '—'}
      rightCode={destIata || '—'}
      centerGlyph={centerGlyph}
      leftTime={hasTimes ? leftTime : (dj.departureDate || '')}
      rightTime={hasTimes ? rightTime : ''}
      leftLabel={hasTimes ? leftLabel : 'DEPARTURE DATE'}
      rightLabel={hasTimes ? rightLabel : ''}
      leftDate={hasTimes ? leftDate : ''}
      rightDate={hasTimes ? rightDate : ''}
      leftTerminal={hasTimes ? terminalShort(booking.terminalOrStation) : ''}
      rightTerminal={hasTimes ? terminalShort(named.arrivalTerminal) : ''}
      rightDayOffset={hasTimes ? dayOffset(booking.startDatetime, booking.endDatetime) : ''}
      placeLeft={placeOf(booking.origin, originIata)}
      placeRight={placeOf(booking.destination, destIata)}
      duration={formatDuration(minutes)}
      detailLine={detailLine}
      footerLeft={booking.confirmationRef ? 'BOOKING REF' : undefined}
      footerRight={booking.confirmationRef || undefined}
      costLine={costLineText(booking.expenseSummary)}
      conditions={conditionLines}
      conditionsReading={reading}
      conditionsArrived={arrived}
      connector
      hasDocuments={booking.documents?.length > 0}
      onClick={() => onOpen(booking)}
    />
  );
}
