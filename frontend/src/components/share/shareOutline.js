import { arrivalLineText, journeyRowText, transitLineText } from '../timeline/planJourneys.js';
import { placeCity } from '../logistics/bookingDisplay.js';

// The words and grouping of the shared page's outline (Plan 42 W3). Everything here is a pure function
// of what buildShareDays returns plus the trip's public fields, so a row's sentence and an open day's
// content are built from the same entries and cannot disagree.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const EN_DASH = '\u2013';
const NAMES_SHOWN = 3;

// A stored YYYY-MM-DD is a calendar date, never an instant: split it, never hand it to Date.parse (UTC).
function parts(iso) {
  const [year, month, day] = String(iso || '').split('-').map(Number);
  if (!year || !month || !day) return null;
  return { year, month, day };
}

// "23 \u2013 29 January 2027", "28 May \u2013 3 June 2026", "28 December 2026 \u2013 3 January 2027".
export function formatTripRange(startDate, endDate) {
  const a = parts(startDate);
  const b = parts(endDate);
  if (!a) return '';
  const full = (p) => `${p.day} ${MONTHS[p.month - 1]} ${p.year}`;
  if (!b || (a.year === b.year && a.month === b.month && a.day === b.day)) return full(a);
  if (a.year !== b.year) return `${full(a)} ${EN_DASH} ${full(b)}`;
  if (a.month !== b.month) return `${a.day} ${MONTHS[a.month - 1]} ${EN_DASH} ${full(b)}`;
  return `${a.day} ${EN_DASH} ${full(b)}`;
}

// "23 \u2013 29 January 2027 \u00b7 7 days \u00b7 London". `places` names where the trip is spent (tripCities);
// without it the trip's destinations are used. The places part is left out when there are none.
export function mastheadLine(trip, dayCount, places = trip?.destinations) {
  const range = formatTripRange(trip?.startDate, trip?.endDate);
  const days = `${dayCount} ${dayCount === 1 ? 'day' : 'days'}`;
  const named = (places || []).filter(Boolean).join(', ');
  return [range, days, named].filter(Boolean).join(' \u00b7 ');
}

// The cities the trip is spent in, in order: a city group with a night booked or a place to see. A
// day that only lands back home (London's Friday in Singapore) names no destination, which is how the
// approved mockup reads ("\u00b7 London"). With no such group the trip's own destinations stand.
export function tripCities(groups, trip) {
  const cities = [];
  for (const group of groups) {
    const spent = group.nights > 0 || group.days.some(({ entries }) => entries.some((entry) => entry.kind === 'place' && !entry.isStay));
    if (spent && group.city && !cities.includes(group.city)) cities.push(group.city);
  }
  return cities.length > 0 ? cities : (trip?.destinations || []);
}

// "SAT 23": weekday and day of the month, the date column of an outline row.
export function dayDateLabel(date) {
  const p = parts(date);
  if (!p) return '';
  return `${WEEKDAYS_LONG[new Date(p.year, p.month - 1, p.day).getDay()].slice(0, 3).toUpperCase()} ${p.day}`;
}

// "Sunday 24 January": the desktop right pane's eyebrow for the chosen day.
export function dayLongLabel(date) {
  const p = parts(date);
  if (!p) return '';
  const weekday = WEEKDAYS_LONG[new Date(p.year, p.month - 1, p.day).getDay()];
  return `${weekday} ${p.day} ${MONTHS[p.month - 1]}`;
}

// The city a journey leaves from, by the rule Plan's own journey text uses (planJourneys cityOf): a
// train, bus or ferry names the city its booking holds, a flight the city of its departure airport.
function originCity(journey, legs) {
  if (journey.type !== 'flight') {
    const held = legs[0]?.detailsJson?.originCity;
    if (typeof held === 'string' && held.trim()) return held.trim();
  }
  return placeCity(journey.origin);
}

const placesClause = (count) => `${count} ${count === 1 ? 'place' : 'places'}`;

// The outline row for one day, by rule from the day's entries (D-42-1, D-42-3):
//   a journey leaving     "Singapore to London \u00b7 departs 21:00"
//   a journey landing     "Arrive 07:10"      (plus " \u00b7 from London" when nothing else is said)
//   a day in the air      "On the way to London"
//   places                "12 places"         (the hotel's own card is not a place)
//   only a stay           "Check in \u00b7 <hotel>"
//   nothing               "Free day"
// names holds the first three place titles, with an ellipsis when there are more.
export function dayRow(entries = []) {
  const clauses = [];
  let arrivalOnly = null;
  for (const entry of entries) {
    if (entry.kind === 'journey') {
      const text = journeyRowText(entry.journey, entry.legs);
      clauses.push(text.time ? `${text.title} \u00b7 departs ${text.time}` : text.title);
    } else if (entry.kind === 'line' && entry.line.kind === 'arrival') {
      const text = arrivalLineText(entry.line.journey, entry.line.legs);
      clauses.push(text.time ? `Arrive ${text.time}` : 'Arrive');
      arrivalOnly = entry.line;
    } else if (entry.kind === 'line') {
      clauses.push(transitLineText(entry.line.journey, entry.line.legs, entry.line.date).title);
    }
  }

  const places = entries.filter((entry) => entry.kind === 'place' && !entry.isStay);
  const names = places.slice(0, NAMES_SHOWN).map((entry) => entry.stop.title).join(', ') + (places.length > NAMES_SHOWN ? '\u2026' : '');

  if (places.length > 0) clauses.push(placesClause(places.length));
  else if (clauses.length === 1 && arrivalOnly) {
    const from = originCity(arrivalOnly.journey, arrivalOnly.legs);
    if (from) clauses.push(`from ${from}`);
  }
  if (clauses.length > 0) return { line: clauses.join(' \u00b7 '), names, free: false };

  const stay = entries.find((entry) => entry.kind === 'place' && entry.isStay);
  if (stay) return { line: `Check in \u00b7 ${stay.stop.title}`, names: '', free: false };
  const transit = entries.find((entry) => entry.kind === 'transit');
  if (transit) return { line: transit.stop.title, names: '', free: false };
  return { line: 'Free day', names: '', free: true };
}

// "\u00b7 4 nights" after a city's name; nothing when the trip names no stay there.
export function cityHeadNights(nights) {
  if (!nights || nights < 1) return '';
  return ` \u00b7 ${nights} ${nights === 1 ? 'night' : 'nights'}`;
}

// D-42-1: days group under the city they resolve to. Consecutive days of one city are one group, so a
// city visited twice is two groups, in trip order. A group's nights and hotel names come from the stays
// whose first night falls on one of its days (stays arrive from the response, D-42-3).
export function cityGroups(shareDays, stays = []) {
  const groups = [];
  for (const shareDay of shareDays) {
    const city = shareDay.day.resolvedCity || shareDay.day.city || '';
    const last = groups[groups.length - 1];
    if (last && last.city === city) last.days.push(shareDay);
    else groups.push({ key: `${city}-${groups.length}`, city, nights: 0, stayNames: [], days: [shareDay] });
  }
  for (const group of groups) {
    const dates = new Set(group.days.map(({ day }) => day.date));
    for (const stay of stays) {
      if (!dates.has(stay.firstNight)) continue;
      group.nights += Number(stay.nights) || 0;
      group.stayNames.push(stay.name);
    }
  }
  return groups;
}
