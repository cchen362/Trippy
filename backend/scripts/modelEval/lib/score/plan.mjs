// Scoring for the whole-plan reader (Plan 47 W0.3), against the answer sheets in fixtures/plan/.
//
// How a place is paired with the sheet: names are folded (case, accents and punctuation dropped) and
// matched exactly, then by containment, first on the sheet's own day and then anywhere. What is left on
// the sheet is `missing`. What is left in the answer is excused if the sheet lists it under `allowed`,
// and otherwise counts as `added`: `invented` when the pasted text does not hold it, `over-read` when it
// does (the text names it, but it is not somewhere the plan sends the traveller) and `repeated` when the
// sheet has it and it was already paired.
//
// The gates are Plan 47 §5 W0's, word for word: no booking invented; every stay case right on every run;
// at least 95% of places kept and on the right day; no place added; no cut-off. A stay case is a plan
// whose sheet has a hotel booking or names hotels visited only for a meal. It is right when the answer's
// hotels are exactly the sheet's, each with the right first and last day.
//
// The town slept in (Plan 47 W1) is scored where the sheet has `nights`: one list per day of the spellings a
// careful person would accept, "" among them when the plan does not say. A sheet without it is not scored
// on it. A row the code check took out (`droppedPlaces`) is printed, and counts as missing if the sheet wants it.

import { max, median, rate, sum } from './common.mjs';

export const fold = (s) => String(s ?? '')
  .normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

const isCjk = (s) => /[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(s);
const longEnough = (s) => s.length >= (isCjk(s) ? 2 : 4);

const sameName = (names, actual) => names.some((n) => fold(n) === fold(actual));
const nearName = (names, actual) => names.some((n) => {
  const [a, b] = [fold(n), fold(actual)];
  return longEnough(a) && longEnough(b) && (a.includes(b) || b.includes(a));
});

const list = (v) => (Array.isArray(v) ? v : [v]).filter((x) => x !== null && x !== undefined);
const UNDATED = 'undated';

function flatten(days, undated) {
  return [
    ...days.flatMap((d) => d.places.map((p, i) => ({ ...p, home: Number(d.day), at: i }))),
    ...undated.map((p, i) => ({ ...p, home: UNDATED, at: i })),
  ];
}

function pairPlaces(expected, actual) {
  const pairs = [];
  const freeExpected = new Set(expected);
  const freeActual = new Set(actual);
  const passes = [
    (e, a) => e.home === a.home && sameName(e.name, a.name),
    (e, a) => e.home === a.home && nearName(e.name, a.name),
    (e, a) => sameName(e.name, a.name),
    (e, a) => nearName(e.name, a.name),
    // The name field can be a description while the title carries the place.
    (e, a) => e.home === a.home && nearName(e.name, a.title),
  ];
  for (const matches of passes) {
    for (const e of [...freeExpected]) {
      const a = [...freeActual].find((candidate) => matches(e, candidate));
      if (!a) continue;
      pairs.push({ e, a });
      freeExpected.delete(e);
      freeActual.delete(a);
    }
  }
  return { pairs, missing: [...freeExpected], extra: [...freeActual] };
}

// The number of paired places out of the sheet's order within their day: paired minus the longest
// run of them that is in order.
function outOfOrder(pairs) {
  const byDay = Map.groupBy(pairs.filter((p) => p.e.home !== UNDATED && p.e.home === p.a.home), (p) => p.e.home);
  let count = 0;
  for (const day of byDay.values()) {
    const seq = day.sort((x, y) => x.e.at - y.e.at).map((p) => p.a.at);
    const best = seq.map(() => 1);
    for (let i = 0; i < seq.length; i += 1) for (let j = 0; j < i; j += 1) if (seq[j] < seq[i]) best[i] = Math.max(best[i], best[j] + 1);
    count += seq.length - Math.max(0, ...best);
  }
  return count;
}

const clock = (dt) => (dt ? dt.slice(0, 16) : null);
const day10 = (dt) => (dt ? dt.slice(0, 10) : '');

function numberOf(b) {
  const d = b.details;
  return fold(b.type === 'flight' ? `${d.carrierCode ?? ''}${d.flightNumber ?? ''}` : (d.trainNumber ?? ''));
}

// A train's number is compared by its digits: "TGV 6609", "TGV6609" and "6609" name the same train.
const sameNumber = (e, b) => (b.type === 'flight'
  ? numberOf(b) === fold(e.number)
  : numberOf(b).replace(/\D/g, '') === fold(e.number).replace(/\D/g, ''));

function endMatches(wanted, booking, side) {
  const d = booking.details;
  const places = [booking[side], d[`${side}City`], d[`${side}Station`]].filter(Boolean);
  return list(wanted).length === 0 || list(wanted).some((w) => places.some((p) => (
    // Codes and short cities (SIN, Hue) are below nearName's length, so containment starts at three letters here.
    fold(p) === fold(w) || (fold(w).length >= 3 && fold(p).includes(fold(w))))));
}

const isStay = (b) => b.type === 'hotel';

function stayErrors(e, a) {
  const errors = [];
  if (e.startDate) {
    if (day10(a.startDatetime) !== e.startDate) errors.push(`starts ${day10(a.startDatetime) || 'nowhere'}, not ${e.startDate}`);
    if (day10(a.endDatetime) !== e.endDate) errors.push(`ends ${day10(a.endDatetime) || 'nowhere'}, not ${e.endDate}`);
  } else {
    if (Number(a.startDay) !== e.startDay) errors.push(`starts day ${a.startDay || '?'}, not ${e.startDay}`);
    if (Number(a.endDay) !== e.endDay) errors.push(`ends day ${a.endDay || '?'}, not ${e.endDay}`);
  }
  return errors;
}

function transportErrors(e, a) {
  const errors = [];
  if (e.startDatetime !== undefined && clock(a.startDatetime) !== clock(e.startDatetime)) errors.push(`departs ${clock(a.startDatetime)}, not ${clock(e.startDatetime)}`);
  if (e.endDatetime !== undefined && clock(a.endDatetime) !== clock(e.endDatetime)) errors.push(`arrives ${clock(a.endDatetime)}, not ${clock(e.endDatetime)}`);
  if (e.startDay && !e.startDatetime && Number(a.startDay) !== e.startDay) errors.push(`on day ${a.startDay || '?'}, not ${e.startDay}`);
  if (e.startTime && !e.startDatetime && a.startTime !== e.startTime) errors.push(`departs ${a.startTime || '?'}, not ${e.startTime}`);
  if (e.number && !sameNumber(e, a)) errors.push(`number ${numberOf(a) || 'none'}, not ${e.number}`);
  if (!e.number && numberOf(a)) errors.push(`number ${numberOf(a)} is not in the plan`);
  if (!endMatches(e.origin, a, 'origin')) errors.push(`from ${a.origin}, not ${list(e.origin)[0]}`);
  if (!endMatches(e.destination, a, 'destination')) errors.push(`to ${a.destination}, not ${list(e.destination)[0]}`);
  return errors;
}

function pairBookings(expected, actual) {
  const free = new Set(actual);
  const pairs = [];
  const missed = [];
  for (const e of expected) {
    const candidates = [...free].filter((a) => a.type === e.type);
    const a = isStay(e)
      // A reserved stay may have no name ("our flat, booked"), so its reference is tried first.
      ? candidates.find((c) => e.confirmationRef && c.confirmationRef === e.confirmationRef)
        ?? candidates.find((c) => nearName(e.name, c.title) || nearName(e.name, c.details.localName ?? ''))
      : candidates.find((c) => e.number && numberOf(c) && sameNumber(e, c))
        ?? candidates.find((c) => endMatches(e.origin, c, 'origin') && endMatches(e.destination, c, 'destination'));
    if (!a) { missed.push(e); continue; }
    free.delete(a);
    const errors = isStay(e) ? stayErrors(e, a) : transportErrors(e, a);
    if ((e.confirmationRef ?? null) !== (a.confirmationRef ?? null)) errors.push(`reference ${a.confirmationRef}, not ${e.confirmationRef}`);
    pairs.push({ e, a, errors });
  }
  return { pairs, missed, invented: [...free] };
}

function tripErrors(e, a) {
  if (!e) return a ? ['a trip was read'] : [];
  if (!a) return ['no trip was read'];
  const errors = [];
  for (const key of ['startDate', 'endDate']) if (a[key] !== e[key]) errors.push(`${key} ${a[key] || 'empty'}, not ${e[key] || 'empty'}`);
  if (e.dayCount !== null && Number(a.dayCount) !== e.dayCount) errors.push(`${a.dayCount || 'no'} days, not ${e.dayCount}`);
  const wanted = e.destinations.map((d) => ({ ...d, found: a.destinations.some((x) => sameName(d.city, x.city) && x.countryCode === d.countryCode) }));
  for (const d of wanted.filter((x) => !x.found)) errors.push(`destination ${d.city[0]} (${d.countryCode}) missing`);
  const extra = a.destinations.filter((x) => !e.destinations.some((d) => sameName(d.city, x.city)));
  for (const x of extra) errors.push(`destination ${x.city} is not one`);
  return errors;
}

// The nights the answer has wrong. The country is held to the trip's own, which every town slept in is in.
function nightErrors(expected, out) {
  const countries = new Set((expected.trip?.destinations ?? []).map((d) => d.countryCode));
  return expected.nights.flatMap((accepted, i) => {
    const night = out.days.find((d) => Number(d.day) === i + 1)?.night;
    const town = night?.town ?? '';
    if (!town) return accepted.includes('') ? [] : [`night ${i + 1} is empty, not ${accepted[0]}`];
    if (!sameName(accepted, town) && !sameName(accepted, night.city)) return [`night ${i + 1} is ${town}, not ${accepted[0] || 'empty'}`];
    return countries.has(night.countryCode) ? [] : [`night ${i + 1}, ${town}, has the country "${night.countryCode}"`];
  });
}

export function scoreRecord(record) {
  const { expected, sourceText, outcomes, tags } = record.extra;
  const out = record.output;
  const failures = [];
  const bookingName = (b) => `${b.type} "${b.title ?? list(b.name)[0] ?? b.number}"`;
  const isPlan = expected.kind === 'plan';
  const row = {
    id: record.fixtureId, run: record.variant, read: Boolean(out), isPlan, tags,
    cutOff: record.stopReason === 'max_tokens' || outcomes.some((o) => o.outcome === 'truncated'),
    failures,
  };
  if (!out) {
    failures.push(`not read: ${record.error?.message ?? outcomes.map((o) => `${o.part} ${o.outcome} (${o.reason})`).join('; ')}`);
  }

  const kindRight = out ? (out.kind === 'plan') === isPlan : false;
  if (out && !kindRight) failures.push(`answered ${out.kind}`);
  if (out?.kindsDisagree) failures.push('the two calls disagree on whether this is a plan');

  // The bookings-only profile never asks for places, so none is wanted of it.
  const readsPlaces = record.profile !== 'bookings-only';
  const wantedPlaces = readsPlaces ? flatten(expected.days, expected.undated) : [];
  const gotPlaces = out ? flatten(out.days, out.undated) : [];
  const { pairs, missing, extra } = pairPlaces(wantedPlaces, gotPlaces);
  const rightDay = pairs.filter((p) => p.e.home === p.a.home);
  const added = extra.filter((a) => !sameName(expected.allowed ?? [], a.name) && !nearName(expected.allowed ?? [], a.name)).map((a) => {
    if (wantedPlaces.some((e) => sameName(e.name, a.name) || nearName(e.name, a.name))) return { ...a, why: 'repeated' };
    // A screenshot or PDF carries no text here, so nothing can be called over-read from it.
    return { ...a, why: sourceText && !fold(sourceText).includes(fold(a.name)) ? 'invented' : 'over-read' };
  });
  for (const e of missing) failures.push(`missing place: ${e.name[0]} (${e.home})`);
  for (const p of pairs) if (p.e.home !== p.a.home) failures.push(`wrong day: ${p.e.name[0]} on ${p.a.home}, not ${p.e.home}`);
  for (const a of added) failures.push(`added place (${a.why}): ${a.name} (${a.home})`);

  const dropped = out?.droppedPlaces ?? [];
  for (const p of dropped) failures.push(`(dropped by the code check: ${p.name} (${p.day}), "${p.title}")`);

  const scoresNights = Boolean(out && readsPlaces && expected.nights);
  const nights = scoresNights ? nightErrors(expected, out) : [];
  failures.push(...nights);

  const timed = pairs.filter((p) => p.e.time);
  const wrongTimes = pairs.filter((p) => (p.a.time ?? '') !== (p.e.time ?? ''));
  for (const p of wrongTimes) failures.push(`time: ${p.e.name[0]} "${p.a.time}", not "${p.e.time ?? ''}"`);
  const lookupReady = pairs.filter((p) => sameName(p.e.name, p.a.name));
  for (const p of pairs) if (!lookupReady.includes(p)) failures.push(`name: "${p.a.name}" for ${p.e.name[0]}`);

  const bookings = pairBookings(expected.bookings, out?.bookings ?? []);
  for (const e of bookings.missed) failures.push(`missed ${bookingName(e)}`);
  for (const a of bookings.invented) failures.push(`INVENTED ${bookingName(a)}`);
  for (const p of bookings.pairs) if (p.errors.length) failures.push(`${bookingName(p.a)}: ${p.errors.join('; ')}`);

  const stayCase = expected.bookings.some(isStay) || (expected.mustNotBeStays ?? []).length > 0;
  const stayRight = Boolean(out)
    && !bookings.missed.some(isStay) && !bookings.invented.some(isStay)
    && bookings.pairs.filter((p) => isStay(p.e)).every((p) => stayErrors(p.e, p.a).length === 0);
  if (stayCase && !stayRight) failures.push('STAY CASE WRONG');
  const assumedPairs = bookings.pairs.filter((p) => isStay(p.e) && typeof p.e.assumed === 'boolean');
  for (const p of assumedPairs) if ((p.a.assumed === 'yes') !== p.e.assumed) failures.push(`${bookingName(p.a)} assumed=${p.a.assumed}, sheet says ${p.e.assumed}`);

  const trip = out ? tripErrors(expected.trip, out.trip) : ['not read'];
  for (const t of out ? trip : []) failures.push(`trip: ${t}`);

  const flights = (out?.bookings ?? []).filter((b) => b.type === 'flight');
  return {
    ...row,
    kindRight,
    places: { wanted: wantedPlaces.length, kept: pairs.length, rightDay: rightDay.length, added },
    undated: {
      wanted: expected.undated.length,
      apart: pairs.filter((p) => p.e.home === UNDATED && p.a.home === UNDATED).length,
    },
    dropped: dropped.length,
    nights: { of: scoresNights ? expected.nights.length : 0, wrong: nights.length },
    outOfOrder: outOfOrder(pairs),
    times: { stated: timed.length, statedRight: timed.filter((p) => p.a.time === p.e.time).length, madeUp: pairs.filter((p) => !p.e.time && p.a.time).length },
    lookupReady: lookupReady.length,
    bookings: { wanted: expected.bookings.length, found: bookings.pairs.length, right: bookings.pairs.filter((p) => !p.errors.length).length, invented: bookings.invented.length },
    stayCase,
    stayRight,
    assumed: { of: assumedPairs.length, right: assumedPairs.filter((p) => (p.a.assumed === 'yes') === p.e.assumed).length },
    tripRight: trip.length === 0,
    // D-34-4's form, unenforced by this schema: an airline code apart from a number of its own.
    flightForm: { of: flights.length, right: flights.filter((b) => /^([A-Z]{3}|[A-Z]{2}|[A-Z][0-9]|[0-9][A-Z])$/.test(b.details.carrierCode ?? '') && /^[0-9]{1,4}[A-Z]?$/.test(b.details.flightNumber ?? '')).length },
    outputTokens: record.usage.output_tokens,
    wallMs: record.wallMs,
    costUsd: record.costUsd,
  };
}

const pct = (n, of) => (of ? `${n}/${of} (${((100 * n) / of).toFixed(1)}%)` : '0/0');

export function score(records) {
  const rows = records.map(scoreRecord);
  const total = (f) => sum(rows.map(f));
  const wanted = total((r) => r.places.wanted);
  const rightDay = total((r) => r.places.rightDay);
  const added = rows.flatMap((r) => r.places.added);
  const stays = rows.filter((r) => r.stayCase);
  const byWhy = (why) => added.filter((a) => a.why === why).length;
  const invented = total((r) => r.bookings.invented);
  const verdict = (ok) => (ok ? 'PASS' : 'MISS');

  const summary = {
    'GATE no booking invented': `${verdict(invented === 0)} (${invented})`,
    'GATE every stay case right': `${verdict(stays.every((r) => r.stayRight))} (${rate(stays.filter((r) => r.stayRight).length, stays.length)})`,
    'GATE places kept, right day >= 95%': `${verdict(wanted > 0 && rightDay / wanted >= 0.95)} (${pct(rightDay, wanted)})`,
    'GATE no place added': `${verdict(added.length === 0)} (${added.length}: ${byWhy('invented')} invented, ${byWhy('over-read')} over-read, ${byWhy('repeated')} repeated)`,
    'GATE no cut-off': `${verdict(rows.every((r) => !r.cutOff))} (largest output ${max(rows.map((r) => r.outputTokens))} tokens)`,
    'read and valid': rate(rows.filter((r) => r.read).length, rows.length),
    'plan / not a plan told apart': rate(rows.filter((r) => r.kindRight).length, rows.length),
    'places kept at all': pct(total((r) => r.places.kept), wanted),
    'rows taken out by the code check (D-47-12)': total((r) => r.dropped),
    'town slept in right': pct(total((r) => r.nights.of - r.nights.wrong), total((r) => r.nights.of)),
    'places out of order in their day': total((r) => r.outOfOrder),
    'undated places kept apart': pct(total((r) => r.undated.apart), total((r) => r.undated.wanted)),
    'stated times right': pct(total((r) => r.times.statedRight), total((r) => r.times.stated)),
    'times made up': total((r) => r.times.madeUp),
    'name ready for a map lookup': pct(total((r) => r.lookupReady), total((r) => r.places.kept)),
    'bookings found': pct(total((r) => r.bookings.found), total((r) => r.bookings.wanted)),
    'bookings with every checked field right': pct(total((r) => r.bookings.right), total((r) => r.bookings.wanted)),
    'assumed stays marked as the sheet': pct(total((r) => r.assumed.right), total((r) => r.assumed.of)),
    'trip (dates, days, cities) right': rate(rows.filter((r) => r.tripRight).length, rows.length),
    'flight codes in the usable form': pct(total((r) => r.flightForm.right), total((r) => r.flightForm.of)),
    'output tokens median / max': `${median(rows.map((r) => r.outputTokens))} / ${max(rows.map((r) => r.outputTokens))}`,
  };

  const perItem = rows.map((r) => ({
    plan: r.id, run: r.run,
    places: `${r.places.rightDay}/${r.places.wanted}`, added: r.places.added.length,
    bookings: `${r.bookings.right}/${r.bookings.wanted}`, invented: r.bookings.invented,
    stay: r.stayCase ? (r.stayRight ? 'right' : 'WRONG') : '-', trip: r.tripRight ? 'right' : 'wrong',
    out: r.outputTokens, seconds: (r.wallMs / 1000).toFixed(1), usd: r.costUsd.toFixed(4),
  }));

  const failed = new Map();
  for (const r of rows) for (const f of r.failures) failed.set(`${r.id}: ${f}`, [...(failed.get(`${r.id}: ${f}`) ?? []), r.run]);
  const notes = [...failed].map(([text, runs]) => `${text} [${runs.join(', ')}]`);
  return { summary, perItem, notes };
}
