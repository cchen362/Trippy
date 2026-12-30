// Wall-clock dates and times as a person reads them: "Thu 8 Apr 2027, 10:40 am". Trippy's booking times are the clock
// on the wall where they happen, so every function reads the text as printed; none goes through a time zone.
//
// The year is always given unless the caller passes `knownYear`, the year its reader already knows: a booking that is a
// year off must never read like one that is right.

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MOMENT = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/;
const DAY_MS = 24 * 60 * 60 * 1000;

function read(text) {
  const match = typeof text === 'string' ? MOMENT.exec(text) : null;
  if (!match) return null;
  const [year, month, day] = match.slice(1, 4).map(Number);
  const ms = Date.UTC(year, month - 1, day);
  if (month < 1 || month > 12 || new Date(ms).getUTCDate() !== day) return null;
  return {
    year, ms, date: match[0].slice(0, 10), clock: match[4] ? `${match[4]}:${match[5]}` : null,
    words: `${DAYS[new Date(ms).getUTCDay()]} ${day} ${MONTHS[month - 1]}`,
  };
}

const withYear = (moment, knownYear) => (moment.year === knownYear ? moment.words : `${moment.words} ${moment.year}`);

/** "14:05" as "2:05 pm". Anything that is not a clock time comes back as it is. */
export function clockInWords(clock) {
  const match = /^(\d{2}):(\d{2})$/.exec(clock ?? '');
  if (!match || Number(match[1]) > 23) return clock;
  const hour = Number(match[1]);
  return `${hour % 12 || 12}:${match[2]} ${hour < 12 ? 'am' : 'pm'}`;
}

/** The day of a date or a date with a time: "Thu 8 Apr 2027". */
export function dayInWords(text, { knownYear } = {}) {
  const moment = read(text);
  return moment ? withYear(moment, knownYear) : text;
}

/** The day and, when the text holds one, the time: "Thu 8 Apr 2027, 10:40 am". */
export function momentInWords(text, { knownYear } = {}) {
  const moment = read(text);
  if (!moment) return text;
  return `${withYear(moment, knownYear)}${moment.clock ? `, ${clockInWords(moment.clock)}` : ''}`;
}

/** The time alone, or null when the text holds none. */
export function timeInWords(text) {
  const clock = read(text)?.clock;
  return clock ? clockInWords(clock) : null;
}

/** "Thu 8 Apr, 10:40 am to 12:05 pm"; the end repeats the day only when it is another one. */
export function spanInWords(start, end, { knownYear } = {}) {
  const from = read(start);
  const to = read(end);
  if (!from || !to) return momentInWords(start, { knownYear });
  if (from.date === to.date) return `${momentInWords(start, { knownYear })}${to.clock ? ` to ${clockInWords(to.clock)}` : ''}`;
  return `${momentInWords(start, { knownYear })} to ${momentInWords(end, { knownYear: from.year })}`;
}

/** A range of whole days, with a shared year said once at the end: "Thu 8 Apr to Sun 11 Apr 2027". */
export function dayRangeInWords(start, end, { knownYear } = {}) {
  const from = read(start);
  const to = read(end);
  if (!from || !to || from.date === to.date) return dayInWords(start, { knownYear });
  return `${withYear(from, from.year === to.year ? from.year : knownYear)} to ${withYear(to, knownYear)}`;
}

/** Any number of days, with neighbours joined into one range: "Wed 7 Apr and Mon 12 Apr to Wed 14 Apr". */
export function daysInWords(dates, { knownYear } = {}) {
  const runs = [];
  for (const date of [...dates].sort()) {
    const last = runs.at(-1);
    if (last && read(date)?.ms - read(last.end)?.ms === DAY_MS) last.end = date;
    else runs.push({ start: date, end: date });
  }
  return listInWords(runs.map((run) => dayRangeInWords(run.start, run.end, { knownYear })));
}

/** The one year every given date falls in, for `knownYear`; undefined when they differ. */
export function sharedYear(...dates) {
  const years = new Set(dates.map((date) => read(date)?.year));
  return years.size === 1 ? [...years][0] : undefined;
}

/** "A", "A and B", "A, B and C". */
export function listInWords(items) {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}
