import { formatTime, formatShortDate, tzAbbr, costLineText } from './bookingCardUtils.js';
import { namedDetailsOf } from '../../utils/bookingDetails.js';
import { dayOffset, formatDuration } from './bookingDisplay.js';
import TicketStubCard from './TicketStubCard.jsx';
import { cardConditionLines, conditionsAriaSuffix, readingAriaSuffix } from './cardConditions.js';

function formatStationName(name) {
  if (!name) return '\u2014';
  return name.trim().toUpperCase();
}

export default function TrainBookingCard({ booking, facts, reading, arrived, onOpen, minutes }) {
  const dj = booking.detailsJson || {};
  const named = namedDetailsOf('train', dj);

  const originStation = dj.originStation || booking.origin || '';
  const destStation = dj.destinationStation || booking.destination || '';
  const trainNumber = dj.trainNumber || '';
  const originCity = dj.originCity || booking.origin || '';
  const destCity = dj.destinationCity || booking.destination || '';
  // D-40-22: class stands as the cabin does on a flight card, and the seat; nothing else is shown.
  const detailLine = [named.seatClass, named.seat && `Seat ${named.seat}`].filter(Boolean);

  // The train number lives between the stations; the eyebrow names the route only, so the
  // number is never printed twice.
  const eyebrow = originCity && destCity
    ? `${originCity.toUpperCase()} \u2192 ${destCity.toUpperCase()}`
    : (trainNumber ? 'Train' : booking.title);

  const originTz = booking.originTz || null;
  const destTz   = booking.destinationTz || null;

  const routeLabel = originStation && destStation
    ? `${formatStationName(originStation)} to ${formatStationName(destStation)}`
    : booking.title;

  const conditionLines = cardConditionLines(facts);

  return (
    <TicketStubCard
      cardClassName="logistics-transit-card-wide"
      ariaLabel={`Train booking: ${routeLabel}.${conditionsAriaSuffix(conditionLines)}${readingAriaSuffix(reading)} Opens details.`}
      eyebrow={eyebrow}
      leftCode={formatStationName(originStation)}
      leftCodeClassName="logistics-route-code-station"
      centerGlyph={trainNumber}
      rightCode={formatStationName(destStation)}
      rightCodeClassName="logistics-route-code-station"
      leftTime={formatTime(booking.startDatetime, originTz)}
      rightTime={formatTime(booking.endDatetime, destTz)}
      leftLabel="DEPART"
      rightLabel="ARRIVE"
      leftDate={formatShortDate(booking.startDatetime, originTz)}
      rightDate={formatShortDate(booking.endDatetime, destTz)}
      rightDayOffset={dayOffset(booking.startDatetime, booking.endDatetime)}
      duration={formatDuration(minutes)}
      detailLine={detailLine}
      leftTzBadge={tzAbbr(originTz, booking.startDatetime)}
      rightTzBadge={tzAbbr(destTz, booking.endDatetime)}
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
