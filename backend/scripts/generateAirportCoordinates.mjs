// One-off generator for the airport coordinate table (Plan 41 W2, D-41-4).
//
// Writes frontend/src/utils/airportCoordinates.json and the byte-identical copy the backend reads,
// backend/src/utils/airportCoordinates.json (owner decision 2026-12-22 (arrival pins)): a latitude and longitude for each airport code that
// frontend/src/utils/airports.js already names (its city and time-zone maps, read through listedAirportCodes()).
// The coordinates come from Wikidata's "IATA airport code" (P238) and "coordinate location" (P625) properties.
// Wikidata's structured data is published under CC0 (Wikidata:Copyright), so the table needs no attribution or
// share-alike terms; the source, licence and retrieval date are still written into the file.
//
// D-41-4: the table gives Navigate a departure point for a journey whose flight carries none (F-41-34). Nothing in
// it is displayed (D-40-30). It is data, not a duty: re-run this script when airports.js gains a code, read the
// diff and commit both regenerated files. Tests fail when the table and airports.js name different codes, or the two files differ.
//
// Selection, for each listed code:
//   - statements of deprecated rank, statements with an end time (P582) and airports with a dissolution date (P576)
//     or an official closure date (P3999) are dropped; an item with no coordinate location is dropped;
//   - when several live items still hold the code, a statement of preferred rank wins, then the item with the most
//     Wikipedia sitelinks, then the lower-numbered (older) item; an item holding several coordinates takes the
//     first of them in latitude, longitude order. Every code with more than one live holder is printed.
//   - a code no live item answers goes to "missing", never guessed. Coordinates are rounded to 4 decimals (about 11 m).
// The script then prints every code whose coordinates fall in a time zone other than the one airports.js lists for
// it (geo-tz), for a person to read; it changes nothing on its own.
//
// Usage (run from backend/; makes one HTTPS request to query.wikidata.org and writes both files):
//   node scripts/generateAirportCoordinates.mjs [--out <path to the JSON file to write>]
// With --out it writes that one file only, for a trial run, and leaves both committed files alone.

import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { find as tzFind } from 'geo-tz';
import { listedAirportCodes, tzFromIata } from '../../frontend/src/utils/airports.js';

const ENDPOINT = 'https://query.wikidata.org/sparql';
const SOURCE_URL = 'https://www.wikidata.org/wiki/Property:P238';
const LICENCE = 'CC0 1.0';
const GENERATED_BY = 'backend/scripts/generateAirportCoordinates.mjs';
const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_OUTS = [
  resolve(HERE, '../../frontend/src/utils/airportCoordinates.json'),
  resolve(HERE, '../src/utils/airportCoordinates.json'),
];

function buildQuery(codes) {
  const values = codes.map((code) => `"${code}"`).join(' ');
  return `
SELECT ?item ?code ?coord ?links ?preferred WHERE {
  VALUES ?code { ${values} }
  ?item p:P238 ?statement .
  ?statement ps:P238 ?code .
  FILTER NOT EXISTS { ?statement wikibase:rank wikibase:DeprecatedRank }
  FILTER NOT EXISTS { ?statement pq:P582 ?ended }
  FILTER NOT EXISTS { ?item wdt:P576 ?dissolved }
  FILTER NOT EXISTS { ?item wdt:P3999 ?closed }
  ?item wdt:P625 ?coord .
  ?item wikibase:sitelinks ?links .
  BIND(EXISTS { ?statement wikibase:rank wikibase:PreferredRank } AS ?preferred)
}`;
}

const qNumber = (uri) => Number(/Q(\d+)$/.exec(uri)?.[1] ?? Number.MAX_SAFE_INTEGER);
const round4 = (value) => Math.round(value * 10000) / 10000;

// Wikidata serves a coordinate as WKT, "Point(longitude latitude)".
function parsePoint(text) {
  const match = /^Point\((-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\)$/.exec(text);
  if (!match) return null;
  return { lat: Number(match[2]), lng: Number(match[1]) };
}

/**
 * D-41-4 (Plan 41): the coordinate table from query rows `{ item, code, lat, lng, links, preferred }`; pure.
 * Per code the winner is the item with a preferred-rank statement, then the most sitelinks, then the lower Q number;
 * of one item's several coordinates the first in (lat, lng) order. A listed code with no row is `missing`; a row for
 * a code that was not listed is ignored. `contested` names each code that had more than one live holder.
 */
export function buildCoordinateTable(codes, rows) {
  const wanted = new Set(codes);
  const byCode = new Map();
  for (const row of rows) {
    const code = String(row.code).trim().toUpperCase();
    if (!wanted.has(code) || !Number.isFinite(row.lat) || !Number.isFinite(row.lng)) continue;
    if (!byCode.has(code)) byCode.set(code, new Map());
    const items = byCode.get(code);
    const held = items.get(row.item);
    const beats = !held
      || row.lat < held.lat
      || (row.lat === held.lat && row.lng < held.lng);
    if (beats) items.set(row.item, { ...row, preferred: Boolean(row.preferred) || Boolean(held?.preferred) });
  }
  const airports = {};
  const contested = [];
  for (const code of [...wanted].sort()) {
    const items = byCode.get(code);
    if (!items) continue;
    const holders = [...items.values()].sort((a, b) =>
      Number(b.preferred) - Number(a.preferred) || b.links - a.links || qNumber(a.item) - qNumber(b.item));
    airports[code] = { lat: round4(holders[0].lat), lng: round4(holders[0].lng) };
    if (holders.length > 1) {
      contested.push(`${code}: ${holders.map((h) => `${qNumber(h.item)}${h.preferred ? ' preferred' : ''} (${h.links})`).join(' > ')}`);
    }
  }
  const missing = [...wanted].filter((code) => !airports[code]).sort();
  return { airports, missing, contested };
}

async function fetchRows(codes) {
  const response = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      Accept: 'application/sparql-results+json',
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'Trippy-airport-table-generator/1.0 (one-off generator, run by hand)',
    },
    body: new URLSearchParams({ query: buildQuery(codes) }),
  });
  if (!response.ok) throw new Error(`Wikidata query failed: HTTP ${response.status} ${await response.text()}`);
  const body = await response.json();
  return body.results.bindings.flatMap((b) => {
    const point = parsePoint(b.coord.value);
    if (!point) return [];
    return [{
      item: b.item.value,
      code: b.code.value,
      lat: point.lat,
      lng: point.lng,
      links: Number(b.links.value),
      preferred: b.preferred.value === 'true',
    }];
  });
}

// A zone's UTC offset in minutes on a date, through Intl; two zone names that keep the same clock (geo-tz answers with
// the canonical name, Asia/Jakarta, where airports.js lists Asia/Bangkok) are equivalent.
function offsetMinutes(zone, isoDate) {
  const part = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
    .formatToParts(new Date(`${isoDate}T12:00:00Z`)).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
  const match = /^GMT(?:([+-])(\d{2}):(\d{2}))?$/.exec(part);
  if (!match) throw new Error(`Unreadable UTC offset "${part}" for zone ${zone}`);
  return match[1] ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) : 0;
}

const sameClock = (a, b) => ['2026-01-15', '2026-07-15'].every((day) => offsetMinutes(a, day) === offsetMinutes(b, day));

// Codes whose coordinates sit in a zone that keeps a different clock from the one airports.js lists for them. Read, never auto-fixed.
function zoneMismatches(airports) {
  const lines = [];
  for (const [code, { lat, lng }] of Object.entries(airports)) {
    const listed = tzFromIata(code);
    if (!listed) continue;
    const found = tzFind(lat, lng);
    if (!found.some((zone) => sameClock(zone, listed))) {
      lines.push(`${code}: airports.js lists ${listed}, coordinates fall in ${found.join(', ')}`);
    }
  }
  return lines;
}

function parseArgs(argv) {
  const at = argv.indexOf('--out');
  if (at === -1) return { outs: DEFAULT_OUTS };
  if (!argv[at + 1]) throw new Error('usage: node scripts/generateAirportCoordinates.mjs [--out <path to the JSON file to write>]');
  return { outs: [resolve(argv[at + 1])] };
}

async function main() {
  const { outs } = parseArgs(process.argv.slice(2));
  const codes = listedAirportCodes();
  const rows = await fetchRows(codes);
  const { airports, missing, contested } = buildCoordinateTable(codes, rows);
  const table = {
    source: SOURCE_URL,
    licence: LICENCE,
    retrieved: new Date().toISOString().slice(0, 10),
    generatedBy: GENERATED_BY,
    airports,
    missing,
  };
  for (const out of outs) writeFileSync(out, `${JSON.stringify(table, null, 2)}\n`, 'utf8');
  console.log(`${codes.length} codes listed, ${rows.length} rows, ${Object.keys(airports).length} written, ${missing.length} missing to ${outs.join(' and ')}`);
  console.log(`missing: ${missing.join(' ') || 'none'}`);
  console.log(`${contested.length} codes had more than one live holder (Q number, sitelinks in brackets, winner first):`);
  for (const line of contested) console.log(`  ${line}`);
  const mismatches = zoneMismatches(airports);
  console.log(`${mismatches.length} codes fall on a different clock from their listed zone:`);
  for (const line of mismatches) console.log(`  ${line}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
