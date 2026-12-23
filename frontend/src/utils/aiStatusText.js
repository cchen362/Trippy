import { localIso } from './date.js';

// Plan 43: every sentence the paused states show, from the server's status object. Dates are the server's own
// calendar dates (`startDate`, `endDate`, `lockedUntilDate`), never worked out here from an instant.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const GREATER_CHINA = ['China', 'Hong Kong', 'Macau'];
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const joinNames = (names) => (
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
);

// "18 Jun"
export function shortDate(date) {
  const [, month, day] = date.split('-').map(Number);
  return `${day} ${MONTHS[month - 1]}`;
}

// "8 – 17 Jun", "28 Feb – 3 Mar", "2 Mar"
export function shortDateRange(startDate, endDate) {
  if (startDate === endDate) return shortDate(startDate);
  const sameMonth = startDate.slice(0, 7) === endDate.slice(0, 7);
  return `${sameMonth ? Number(startDate.slice(8)) : shortDate(startDate)} – ${shortDate(endDate)}`;
}

// The line that stands where an AI action was, while the state is 'locked' or 'paused'.
export function aiPausedLine(status) {
  if (status.state === 'locked') {
    return `AI is paused while you are in ${status.place}. It can be turned back on from ${shortDate(status.lockedUntilDate)}.`;
  }
  // D-43-13 (Plan 43): a pause made by hand has its own wording; nobody asks where the person is.
  return status.reason === 'region' ? `AI is paused until you have left ${status.place}.` : 'You paused AI.';
}

export function aiResumeLabel(status) {
  return status.reason === 'region' ? 'I’ve left' : 'Turn AI on';
}

export function questionHeadline(status) {
  return `Have you left ${status.place}?`;
}

// Leaving Hong Kong for Shenzhen is not leaving, so any of the three names all three; another place is named alone.
export function questionBody(status) {
  const places = status.place.split(/, | and /);
  const others = places.filter((name) => !GREATER_CHINA.includes(name));
  const outOf = others.length === places.length ? others : [...others, 'mainland China', 'Hong Kong', 'Macau'];
  const since = shortDate(status.pausedSinceDate ?? localIso(new Date(status.pausedSince)));
  return `AI has been paused since ${since}. Turn it back on only once you are out of ${joinNames(outOf)}.`;
}

// "8 – 17 Jun for your days in China"; each window keeps its own dates and place.
export function windowsPhrase(windows) {
  return joinNames(windows.map((w) => `${shortDateRange(w.startDate, w.endDate)} for your days in ${w.place}`));
}

export const tripWindows = (status, tripId) => (status?.upcoming ?? []).filter((w) => w.tripId === tripId);

// The windows that start within the next seven days.
export function windowsWithinAWeek(status, now = new Date()) {
  return (status?.upcoming ?? []).filter((w) => {
    const untilStart = Date.parse(w.start) - now.getTime();
    return untilStart > 0 && untilStart <= WEEK_MS;
  });
}

// The account sheet's sentence.
export function accountLine(status) {
  if (status.state !== 'on') return aiPausedLine(status);
  const next = status.upcoming[0];
  return next ? `AI is on. It pauses ${windowsPhrase([next])}.` : 'AI is on.';
}

export function noCountryLine(trips) {
  const names = joinNames(trips.map((trip) => trip.tripTitle));
  return trips.length === 1
    ? `${names} has no country, so Trippy cannot pause AI for it.`
    : `${names} have no country, so Trippy cannot pause AI for them.`;
}
