// Generates backend/src/utils/unsupportedAirports.json: the IATA codes of airports in the places the AI region lock
// covers (UNSUPPORTED_REGIONS, services/aiAccess.js; Plan 43, D-43-8), each with its ISO country code.
//
// Why a table: a flight typed by hand or sent over MCP can hold a bare "HKG" and nothing else, no zone and no
// country. Trippy's coordinate table lists only the airports it names cities for, and Hong Kong is not one of them,
// so without this a booked layover there would not lock its date (F-43-22).
//
// Usage (run from backend/, network needed, run by hand when UNSUPPORTED_REGIONS changes):
//   node scripts/generateUnsupportedAirports.mjs
//
// Source: Wikidata (CC0), P238 (IATA code) by P17 (country). Wikidata files Hong Kong's and Macau's airports under
// China, so an airport filed under CN takes the country of the time zone at its coordinates.

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { find as tzFind } from 'geo-tz/all';
import { UNSUPPORTED_REGIONS } from '../src/services/aiAccess.js';
import { countryCodeFromZone } from '../src/utils/countries.js';

const ENDPOINT = 'https://query.wikidata.org/sparql';
const OUT = fileURLToPath(new URL('../src/utils/unsupportedAirports.json', import.meta.url));
const ATTEMPTS = 3;
const PARALLEL = 3;

// Each place's Wikidata item. Named here because looking it up by ISO code (P297) inside the query times out for CN.
const WIKIDATA_ITEM = {
  AF: 'Q889', BY: 'Q184', CN: 'Q148', CU: 'Q241', HK: 'Q8646', IR: 'Q794', KP: 'Q423', MM: 'Q836', MO: 'Q14773',
  RU: 'Q159', SY: 'Q858', VE: 'Q717', YE: 'Q805',
};

const query = (iso) => `
SELECT DISTINCT ?code ?coord WHERE {
  ?item wdt:P17 wd:${WIKIDATA_ITEM[iso]} ; p:P238 ?statement .
  ?statement ps:P238 ?code .
  FILTER NOT EXISTS { ?statement wikibase:rank wikibase:DeprecatedRank }
  FILTER NOT EXISTS { ?statement pq:P582 ?ended }
  FILTER NOT EXISTS { ?item wdt:P576 ?dissolved }
  FILTER NOT EXISTS { ?item wdt:P3999 ?closed }
  OPTIONAL { ?item wdt:P625 ?coord }
}`;

async function fetchRows(iso) {
  if (!WIKIDATA_ITEM[iso]) throw new Error(`No Wikidata item for ${iso}: add it to WIKIDATA_ITEM`);
  let lastError = null;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(`${ENDPOINT}?format=json&query=${encodeURIComponent(query(iso))}`, {
        headers: { Accept: 'application/sparql-results+json', 'User-Agent': 'airport-table-generator/1.0' },
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return (await response.json()).results.bindings.map((row) => ({ code: row.code.value, coord: row.coord?.value ?? null }));
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`Wikidata query failed for ${iso}: ${lastError.message}`);
}

// Wikidata serves a coordinate as WKT, "Point(longitude latitude)".
function countryOf(iso, coord) {
  if (iso !== 'CN') return iso;
  const match = /^Point\((-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\)$/.exec(coord ?? '');
  const byZone = match ? countryCodeFromZone(tzFind(Number(match[2]), Number(match[1]))[0]) : null;
  return byZone === 'HK' || byZone === 'MO' ? byZone : 'CN';
}

const airports = new Map();
const todo = [...UNSUPPORTED_REGIONS];
await Promise.all(Array.from({ length: PARALLEL }, async () => {
  while (todo.length > 0) {
    const iso = todo.shift();
    for (const { code, coord } of await fetchRows(iso)) {
      if (/^[A-Z]{3}$/.test(code)) airports.set(code, countryOf(iso, coord));
    }
  }
}));

const sorted = [...airports].sort(([a], [b]) => (a < b ? -1 : 1));
writeFileSync(OUT, `${JSON.stringify({
  source: 'https://www.wikidata.org/wiki/Property:P238',
  licence: 'CC0 1.0',
  retrieved: new Date().toISOString().slice(0, 10),
  generatedBy: 'backend/scripts/generateUnsupportedAirports.mjs',
  airports: Object.fromEntries(sorted),
}, null, 1)}\n`);

const counts = {};
for (const [, iso] of sorted) counts[iso] = (counts[iso] ?? 0) + 1;
console.log(`${sorted.length} airports`, counts);
