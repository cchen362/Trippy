// Plan 47 W0.4 — how long the first map check of a read plan takes, and how many places get a pin.
//
//   cd backend; NODE_ENV=test node scripts/modelEval/planMapTiming.mjs --run <plan run .jsonl> --plan vietnam-fourteen-days [--limit 25]
//
// Takes the places the reader returned for one plan (run1 of the file), makes that trip on a throwaway
// copy of the dev DB with an empty place_resolution_cache, and resolves them one after another through
// previewStopLocation, the call the review screen is to use (Plan 47 §2.3): searched by the place's
// `name`, in the place's own `city`. Prints each place's time, the total, and the pins.
//
// No model call. The only host allowed is Nominatim: the Google Places key is emptied, fetch refuses any
// other address, and the request header names no person. The copy is deleted at the end.

import { performance } from 'node:perf_hooks';
import { config } from '../../src/config.js';
import { adminActor, makeCopy, removeCopy } from './lib/dbCopy.mjs';
import { readRunFile } from './lib/runner.mjs';
import { createTrip, getTripDetail } from '../../src/services/trips.js';
import { previewStopLocation } from '../../src/services/stops.js';

config.googlePlacesKey = '';
config.nominatimUserAgent = 'trip-planner-evaluation/1.0';

const realFetch = globalThis.fetch;
let requests = 0;
globalThis.fetch = (url, init) => {
  const { host } = new URL(String(url));
  if (host !== 'nominatim.openstreetmap.org') throw new Error(`planMapTiming may not call ${host}`);
  requests += 1;
  return realFetch(url, init);
};

function parse(argv) {
  const args = { run: null, plan: null, limit: 25 };
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i].slice(2);
    if (!(key in args) || argv[i + 1] === undefined) throw new Error(`unexpected argument ${argv[i]}`);
    args[key] = key === 'limit' ? parseInt(argv[i + 1], 10) : argv[i + 1];
  }
  if (!args.run || !args.plan) throw new Error('usage: planMapTiming.mjs --run <file.jsonl> --plan <id> [--limit n]');
  return args;
}

const args = parse(process.argv.slice(2));
const record = readRunFile(args.run).find((r) => r.fixtureId === args.plan && r.output);
if (!record) throw new Error(`no read answer for ${args.plan} in ${args.run}`);
const { trip, days } = record.output;
if (!trip.startDate) throw new Error(`${args.plan} has no dates, so it has no days to place its stops on`);

// The Nominatim gate waits on an unref'd timer, which does not keep a script running by itself.
const keepAlive = setInterval(() => {}, 1000);
const handle = await makeCopy('plan-map');
try {
  const actor = adminActor();
  handle.db.prepare('DELETE FROM place_resolution_cache').run();
  const created = createTrip(actor, trip, { prewarmDiscovery: false });
  const tripDays = getTripDetail(created.trip?.id ?? created.id, actor).days;
  const country = new Map(trip.destinations.map((d) => [d.city, d.countryCode]));
  const places = days.filter((d) => d.day).flatMap((d) => d.places.map((p) => ({ ...p, dayId: tripDays[Number(d.day) - 1].id }))).slice(0, args.limit);

  const started = performance.now();
  const rows = [];
  for (const place of places) {
    const t = performance.now();
    const before = requests;
    const location = await previewStopLocation(actor, {
      dayId: place.dayId,
      input: {
        title: place.title,
        type: place.type,
        locationQuery: place.name,
        locationCity: place.city,
        locationCountry: country.get(place.city) ?? trip.destinations[0]?.countryCode ?? null,
      },
    });
    rows.push({
      place: place.name, city: place.city, ms: Math.round(performance.now() - t), requests: requests - before,
      pin: location.lat == null ? 'no pin' : location.locationStatus, found: location.resolvedName ?? '',
    });
  }
  const total = performance.now() - started;
  console.table(rows);
  const pinned = rows.filter((r) => r.pin !== 'no pin').length;
  console.log(`${args.plan}: ${rows.length} places in ${(total / 1000).toFixed(1)} s, ${requests} map requests, ${pinned} pinned, ${rows.length - pinned} without a pin`);
} finally {
  clearInterval(keepAlive);
  removeCopy(handle);
}
process.exit(0);
