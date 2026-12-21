import { BOOKING_DETAILS, namedDetailsOf } from '../../utils/bookingDetails.js';
import { computeNights, formatShortDate, formatTime, tzAbbr } from './bookingCardUtils.js';
import { tzFromIata } from '../../utils/airports.js';
import {
  airportPlaceName, formatDayMonth, formatDuration, formatWeekdayLong, hasClockTime, legDesignator,
  heldAirportCode, legIata, placeCity, resolvedAirlineName, terminalLong, wallMinutesBetween,
} from './bookingDisplay.js';

// The content of a booking's detail sheet as plain data (Plan 40 W3, D-40-23): the schedule ladder,
// the large figures, the reference rows and the note. Only what Trippy holds is returned (D-40-5);
// a detail that is absent produces no row, no label and no placeholder.

export const TRANSIT_TYPES = ['flight', 'train', 'bus', 'ferry'];

const label = (key) => BOOKING_DETAILS[key].label;

function titleCase(text) {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

function pairs(entries) {
  return entries.filter(([, value]) => typeof value === 'string' && value.trim() !== '');
}

function zoneOf(booking, side) {
  const stored = side === 'origin' ? booking.originTz : booking.destinationTz;
  if (stored) return stored;
  return booking.type === 'flight' ? tzFromIata(legIata(booking, side)) || null : null;
}

function journeyContext(booking, journey, bookingsById) {
  if (!journey || journey.legIds.length < 2) return null;
  const index = journey.legIds.indexOf(booking.id);
  if (index === -1) return null;
  const noun = titleCase(booking.type);
  const count = journey.legIds.length;
  const firstLeg = bookingsById[journey.legIds[0]];
  const lastLeg = bookingsById[journey.legIds[count - 1]];
  const towards = index === 0
    ? `to ${airportPlaceName(journey.destination || lastLeg?.destination)}`
    : `from ${airportPlaceName(journey.origin || firstLeg?.origin)}`;
  return `${noun} ${index + 1} of ${count} ${towards}`;
}

function transitLadder(booking, journey, bookingsById, named) {
  const isFlight = booking.type === 'flight';
  const dj = booking.detailsJson || {};
  const originZone = zoneOf(booking, 'origin');
  const destZone = zoneOf(booking, 'destination');
  const originCode = isFlight ? heldAirportCode(booking, 'origin') : '';
  const destCode = isFlight ? heldAirportCode(booking, 'destination') : '';

  const nodeFor = (iso, zone, stored, code, terminal, station, city) => {
    const subParts = isFlight
      ? [code, terminalLong(terminal)]
      : [city && city.toLowerCase() !== (station || '').toLowerCase() ? city : '', tzAbbr(zone, iso) || ''];
    return {
      k: 'node',
      big: formatTime(iso, zone),
      small: formatShortDate(iso, zone),
      title: isFlight ? airportPlaceName(stored) : (station || stored || ''),
      sub: subParts.filter(Boolean).join(' \u00b7 '),
    };
  };

  const rows = [];
  const index = journey ? journey.legIds.indexOf(booking.id) : -1;
  const count = journey ? journey.legIds.length : 1;

  // D-40-24: the schedule continues into the layover and names the other leg.
  if (index > 0) {
    const previous = bookingsById[journey.legIds[index - 1]];
    const layover = journey.layovers?.[index - 1];
    if (previous) {
      rows.push({
        k: 'link',
        targetId: previous.id,
        label: `Open ${legDesignator(previous)}`,
        left: formatDuration(layover?.minutes),
        lines: [
          { kind: 'mono', text: layover?.place ? `In ${placeCity(layover.place)}` : '' },
          { kind: 'flight', text: `After ${legDesignator(previous)} from ${airportPlaceName(previous.origin)}` },
        ].filter((line) => line.text),
      });
    }
  }

  rows.push(nodeFor(
    booking.startDatetime, originZone, booking.origin, originCode, booking.terminalOrStation,
    dj.originStation || booking.origin, dj.originCity,
  ));
  const legMinutes = journey?.legs?.find((leg) => leg.id === booking.id)?.minutes;
  rows.push({ k: 'seg', left: formatDuration(legMinutes), right: isFlight ? (named.aircraft || '') : '' });
  rows.push(nodeFor(
    booking.endDatetime, destZone, booking.destination, destCode, named.arrivalTerminal,
    dj.destinationStation || booking.destination, dj.destinationCity,
  ));

  if (index !== -1 && index < count - 1) {
    const next = bookingsById[journey.legIds[index + 1]];
    const layover = journey.layovers?.[index];
    if (next) {
      rows.push({
        k: 'link',
        targetId: next.id,
        label: `Open ${legDesignator(next)}`,
        left: formatDuration(layover?.minutes),
        lines: [
          { kind: 'mono', text: layover?.place ? `In ${placeCity(layover.place)}` : '' },
          { kind: 'flight', text: `Then ${legDesignator(next)} to ${airportPlaceName(next.destination)}` },
        ].filter((line) => line.text),
      });
    }
  }
  return rows;
}

function hotelLadder(booking) {
  const zone = booking.originTz || null;
  const rows = [];
  const clock = (iso) => (hasClockTime(iso) ? formatTime(iso, zone) : '');
  if (booking.startDatetime) {
    const time = clock(booking.startDatetime);
    rows.push({
      k: 'node', event: true, big: formatDayMonth(booking.startDatetime), small: formatWeekdayLong(booking.startDatetime),
      title: 'Check-in', sub: time && time !== '00:00' ? `From ${time}` : '',
    });
  }
  if (booking.startDatetime && booking.endDatetime) {
    const nights = computeNights(booking.startDatetime, booking.endDatetime);
    rows.push({ k: 'seg', left: nights > 0 ? `${nights} ${nights === 1 ? 'night' : 'nights'}` : '', right: '' });
  }
  if (booking.endDatetime) {
    const time = clock(booking.endDatetime);
    rows.push({
      k: 'node', event: true, big: formatDayMonth(booking.endDatetime), small: formatWeekdayLong(booking.endDatetime),
      title: 'Check-out', sub: time && time !== '00:00' ? `By ${time}` : '',
    });
  }
  return rows;
}

function otherLadder(booking) {
  const zone = booking.originTz || null;
  const rows = [];
  const when = (iso) => (hasClockTime(iso)
    ? { big: formatTime(iso, zone), small: formatShortDate(iso, zone) }
    : { big: formatDayMonth(iso), small: formatWeekdayLong(iso) });
  const where = (booking.destination || '').trim();
  if (booking.startDatetime || where) {
    rows.push({ k: 'node', ...(booking.startDatetime ? when(booking.startDatetime) : { big: '', small: '' }), title: where, sub: '' });
  }
  if (booking.startDatetime && booking.endDatetime) {
    rows.push({ k: 'seg', left: formatDuration(wallMinutesBetween(booking.startDatetime, booking.endDatetime)), right: '' });
    rows.push({ k: 'node', event: true, ...when(booking.endDatetime), title: 'Ends', sub: '' });
  }
  return rows;
}

export function buildSheetModel(booking, { journey = null, bookingsById = {} } = {}) {
  const type = booking.type;
  const isTransit = TRANSIT_TYPES.includes(type);
  const dj = booking.detailsJson || {};
  const named = namedDetailsOf(type, dj);

  if (isTransit) {
    const isFlight = type === 'flight';
    const airline = isFlight ? resolvedAirlineName(booking) : '';
    const number = isFlight ? legDesignator(booking) : (named.trainNumber || '');
    const eyebrow = isFlight
      ? ([airline, number].filter(Boolean).join(' \u00b7 ') || 'Flight')
      : [titleCase(type), number].filter(Boolean).join(' \u00b7 ');
    const from = isFlight ? placeCity(booking.origin) : (dj.originCity || placeCity(booking.origin));
    const to = isFlight ? placeCity(booking.destination) : (dj.destinationCity || placeCity(booking.destination));
    const headline = from && to ? `${from} to ${to}` : booking.title;

    const figures = isFlight
      ? pairs([[label('seat'), named.seat], [label('cabin'), named.cabin], [label('fare'), named.fare]])
      : pairs([[label('seatClass'), named.seatClass], [label('coach'), named.coach], [label('seat'), named.seat]]);
    const rows = isFlight
      ? pairs([
        ['Booking ref', booking.confirmationRef], [label('agentReference'), named.agentReference],
        [label('baggage'), named.baggage], [label('operatedBy'), named.operatedBy],
        [label('ticketNumber'), named.ticketNumber], [label('loyaltyNumber'), named.loyaltyNumber],
      ])
      : pairs([
        ['Booking ref', booking.confirmationRef], [label('agentReference'), named.agentReference],
        [label('ticketNumber'), named.ticketNumber],
      ]);

    return {
      eyebrow,
      headline,
      context: journeyContext(booking, journey, bookingsById),
      lede: '',
      ladder: transitLadder(booking, journey, bookingsById, named),
      figures,
      rows,
      note: named.note || '',
    };
  }

  if (type === 'hotel') {
    const address = (dj.formattedAddress || dj.address || booking.destination || '').trim();
    return {
      eyebrow: 'Accommodation',
      headline: booking.title,
      context: null,
      lede: address && address !== booking.title ? address : '',
      ladder: hotelLadder(booking),
      figures: [],
      rows: pairs([
        ['Confirmation', booking.confirmationRef], [label('agentReference'), named.agentReference],
        [label('roomType'), named.roomType], [label('board'), named.board], [label('phone'), named.phone],
        ['Booked via', booking.bookingSource],
      ]),
      note: named.note || '',
    };
  }

  return {
    eyebrow: titleCase(type) || 'Other',
    headline: booking.title,
    context: null,
    lede: '',
    ladder: otherLadder(booking),
    figures: [],
    rows: pairs([
      ['Confirmation', booking.confirmationRef], [label('agentReference'), named.agentReference],
      ['Booked via', booking.bookingSource],
    ]),
    note: named.note || '',
  };
}
