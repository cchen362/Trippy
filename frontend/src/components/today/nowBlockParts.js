import { airportCoordinates } from '../../utils/airports.js';
import { resolveDeepLinkTarget } from '../../utils/deepLinkTarget.js';
import { legIata } from '../logistics/bookingDisplay.js';
import { countdownText, minutesBetween, weekdayOf } from './todayText.js';

// The words and the one decision about each of the Now block's parts, as pure functions of the model's item, so
// the component only draws. Journey wording is never written here: it is item.text, from Plan (F-41-33).

const held = (value) => (typeof value === 'string' ? value.trim() !== '' : value != null);

export function countdownOf(item, now) {
  if (!item?.countdownTo) return '';
  return countdownText(minutesBetween(now, item.countdownTo), item.countdownKind);
}

// Whether the block opens the booking sheet (a place does not: it has no sheet, section 3.8).
export function opensSheet(item) {
  return Boolean(item) && item.kind !== 'place' && Boolean(item.booking || item.focusLeg);
}

// The booking the sheet and Ticket are about: a journey's focus leg, else the item's booking.
export function focusBooking(item) {
  return item?.kind === 'journey' ? item.focusLeg : item?.booking || null;
}

export function eyebrowOf(item) {
  switch (item.kind) {
    case 'journey': return item.text?.eyebrow || [];
    case 'place': return item.time ? [item.stop?.type].filter(held) : ['Up next'];
    case 'booking': return [item.booking?.type].filter(held);
    case 'checkin': return ['Hotel'];
    case 'checkout': return ['Hotel', 'Check out by'];
    case 'hotel': return ['Tonight'];
    default: return [];
  }
}

export function timeOf(item) {
  if (item.kind === 'journey') return item.text?.time || '';
  return item.time || '';
}

export function bodyOf(item) {
  switch (item.kind) {
    case 'journey': return item.text?.body || '';
    case 'place': return item.note || '';
    case 'checkin': return held(item.checkInTime) ? `Check-in from ${item.checkInTime}.` : '';
    case 'hotel': {
      const date = item.checkOut?.date;
      if (!date) return '';
      const day = weekdayOf(date);
      return item.checkOut.time ? `Check out by ${item.checkOut.time} on ${day}.` : `Check out on ${day}.`;
    }
    default: return '';
  }
}

// Plain meta strings, then the booking reference last and quiet. A value not held takes no space (D-40-5).
export function metaOf(item) {
  const plain = [];
  if (item.kind === 'journey') plain.push(...(item.text?.meta || []));
  if (item.kind === 'place' && held(item.duration)) plain.push(item.duration);
  const ref = focusBooking(item)?.confirmationRef;
  return { plain: plain.filter(held), ref: held(ref) ? `Ref ${ref}` : '' };
}

// D-41-3 (Plan 41): gold is the countdown, or the eyebrow when there is no countdown, or nothing when the next fixed time is soon.
export function goldRule(item, now, muteEyebrow) {
  const count = countdownOf(item, now);
  return { count, goldEyebrow: !count && !muteEyebrow, muteEyebrow: !count && Boolean(muteEyebrow) };
}

// D-41-4 (Plan 41): before a flight, Navigate goes to the departure airport; any other journey holds no pin, so none (D-40-5).
export function departureStop(item) {
  if (item.kind !== 'journey' || item.phase !== 'before' || item.focusLeg?.type !== 'flight') return null;
  const origin = item.legs?.[0];
  const iata = legIata(origin, 'origin');
  const point = airportCoordinates(iata);
  if (!point) return null;
  return { stop: { lat: point.lat, lng: point.lng, coordinateSystem: 'wgs84', countryCode: null }, label: iata };
}

const canStatus = (booking) => Boolean(booking?.type === 'flight' && booking?.detailsJson?.carrierCode && booking?.detailsJson?.flightNumber && booking?.startDatetime);

// What the action row holds, in order: Navigate, Ticket, Status; Done only for a place. A button that would draw
// nothing (no known pin, no document, no flight number) is not listed, so the row can be empty and then is not drawn (D-40-5).
export function actionsOf(item, mapConfig = null) {
  const focus = focusBooking(item);
  const actions = [];
  if (item.kind === 'journey') {
    const departure = departureStop(item);
    if (departure) actions.push({ type: 'navigate', ...departure });
    actions.push({ type: 'ticket', booking: focus });
    if (item.phase !== 'on-the-way') actions.push({ type: 'status', booking: focus });
  } else if (item.kind === 'place') {
    actions.push({ type: 'navigate', stop: item.stop, label: item.title });
    if (item.tickable) actions.push({ type: 'done' });
  } else if (item.kind === 'booking' || item.kind === 'checkin') {
    if (item.stop) actions.push({ type: 'navigate', stop: item.stop, label: item.title });
    actions.push({ type: 'ticket', booking: focus });
  } else if (item.kind === 'checkout') {
    actions.push({ type: 'ticket', booking: focus });
  } else if (item.kind === 'hotel') {
    if (item.stop) actions.push({ type: 'navigate', stop: item.stop, label: item.title });
  }
  return actions.filter((action) => {
    if (action.type === 'navigate') return Boolean(resolveDeepLinkTarget(action.stop, mapConfig));
    if (action.type === 'ticket') return (action.booking?.documents || []).length > 0;
    if (action.type === 'status') return canStatus(action.booking);
    return true;
  });
}

export const documentLabel = (doc, index) => doc.filename || (doc.mediaType === 'application/pdf' ? `Document ${index + 1}` : `Photo ${index + 1}`);

