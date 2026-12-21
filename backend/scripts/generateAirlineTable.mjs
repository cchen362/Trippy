// One-off generator for the fallback airline table (Plan 40 W0, O-40-1; D-40-6).
//
// Writes a JSON file mapping each live 2-character IATA airline designator to one English airline
// name, from Wikidata's "IATA airline designator" property (P229). Wikidata's structured data is
// published under CC0 (Wikidata:Copyright), so the table needs no attribution or share-alike terms;
// the source, licence and retrieval date are still written into the file so its origin stays visible.
// OpenFlights' airlines.dat was rejected in W0: its last data export is from 2017 (TR is still
// "Tiger Airways", VJ resolves to a carrier dissolved in 2008) and it is under the ODbL's share-alike terms.
//
// D-40-6: the table is only a fallback. A name supplied by the assistant, the import reader or
// Lookup Flight always wins, and nobody maintains the table as a duty: re-run this script when a
// fresher table is wanted, read the diff, and commit the regenerated file.
//
// Selection, for each code:
//   - statements of deprecated rank, statements with an end time (P582) and airlines with a
//     dissolution date (P576) are dropped; the name is the English label, else the multilingual
//     ("mul") label Wikidata now keeps for names shared across languages (Juneyao Air on HO has only
//     that), and an item with neither is dropped;
//   - when several live airlines still hold the code (a cargo arm, a regional subsidiary, a small
//     operator), the item with the most Wikipedia sitelinks wins (Turkish Airlines over AJet on TK,
//     Qantas over QantasLink on QF), ties going to the older (lower-numbered) item.
// Every code that had more than one live holder is printed, so the choices can be read.
//
// Usage (run from backend/; makes one HTTPS request to query.wikidata.org and writes one file):
//   node scripts/generateAirlineTable.mjs --out <path to the JSON file to write>

import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ENDPOINT = 'https://query.wikidata.org/sparql';
const SOURCE_URL = 'https://www.wikidata.org/wiki/Property:P229';
const LICENCE = 'CC0 1.0 (Wikidata structured data, https://www.wikidata.org/wiki/Wikidata:Copyright)';
const IATA_AIRLINE_CODE = /^[A-Z0-9]{2}$/;

const QUERY = `
SELECT ?item ?code ?label ?links WHERE {
  ?item p:P229 ?statement .
  ?statement ps:P229 ?code .
  FILTER NOT EXISTS { ?statement wikibase:rank wikibase:DeprecatedRank }
  FILTER NOT EXISTS { ?statement pq:P582 ?ended }
  FILTER NOT EXISTS { ?item wdt:P576 ?dissolved }
  OPTIONAL { ?item rdfs:label ?en FILTER(LANG(?en) = "en") }
  OPTIONAL { ?item rdfs:label ?mul FILTER(LANG(?mul) = "mul") }
  BIND(COALESCE(?en, ?mul) AS ?label)
  FILTER(BOUND(?label))
  ?item wikibase:sitelinks ?links .
}`;

function parseArgs(argv) {
  const at = argv.indexOf('--out');
  if (at === -1 || !argv[at + 1]) {
    throw new Error('usage: node scripts/generateAirlineTable.mjs --out <path to the JSON file to write>');
  }
  return { out: resolve(argv[at + 1]) };
}

// D-40-16 (Plan 40): a Wikidata label is an encyclopedia title, not the name a traveller reads on a ticket. A
// trailing bracketed disambiguation ("Nexus Airlines (Australia)", "Island Air (Hawaii)") and a trailing
// legal form ("Eastern Airlines, LLC", "EL AL Israel Airlines Ltd.", "Small Planet Airlines Sp. z o. o.")
// are dropped. Read on the 2026-12-21 table: those were 8 of the 11 names with punctuation; "Jet2.com",
// "Zimbabwe flyafrica.com" and "African Transport Trading & Investment Co" are brand names and are kept.
const BRACKETED_SUFFIX = /\s*\([^()]*\)$/;
const LEGAL_FORM_SUFFIX = /(,\s*(LLC|SIA|Inc\.?|Ltd\.?)|\s+(Ltd\.|Sp\. z o\. o\.))$/;

function displayName(label) {
  const cleaned = label.replace(BRACKETED_SUFFIX, '').replace(LEGAL_FORM_SUFFIX, '').trim();
  return cleaned || label;
}

const qNumber = (uri) => Number(/Q(\d+)$/.exec(uri)?.[1] ?? Number.MAX_SAFE_INTEGER);

async function fetchRows() {
  const url = `${ENDPOINT}?query=${encodeURIComponent(QUERY)}`;
  const response = await fetch(url, {
    headers: {
      Accept: 'application/sparql-results+json',
      'User-Agent': 'TrippyAirlineTableGenerator/1.0 (one-off generator, run by hand)',
    },
  });
  if (!response.ok) throw new Error(`Wikidata query failed: HTTP ${response.status} ${await response.text()}`);
  const body = await response.json();
  return body.results.bindings.map((b) => ({
    item: b.item.value,
    code: b.code.value.trim().toUpperCase(),
    label: displayName(b.label.value.trim()),
    links: Number(b.links.value),
  }));
}

function choose(rows) {
  const byCode = new Map();
  let skipped = 0;
  for (const row of rows) {
    if (!IATA_AIRLINE_CODE.test(row.code) || /^[0-9]{2}$/.test(row.code)) { skipped += 1; continue; }
    if (!byCode.has(row.code)) byCode.set(row.code, new Map());
    byCode.get(row.code).set(row.item, row); // one row per item, whatever the query's duplicates
  }
  const airlines = {};
  const contested = [];
  for (const code of [...byCode.keys()].sort()) {
    const holders = [...byCode.get(code).values()]
      .sort((a, b) => b.links - a.links || qNumber(a.item) - qNumber(b.item));
    airlines[code] = holders[0].label;
    if (holders.length > 1) contested.push(`${code}: ${holders.map((h) => `${h.label} (${h.links})`).join(' > ')}`);
  }
  return { airlines, contested, skipped };
}

async function main() {
  const { out } = parseArgs(process.argv.slice(2));
  const rows = await fetchRows();
  const { airlines, contested, skipped } = choose(rows);
  const table = {
    source: SOURCE_URL,
    licence: LICENCE,
    retrievedAt: new Date().toISOString().slice(0, 10),
    count: Object.keys(airlines).length,
    airlines,
  };
  writeFileSync(out, `${JSON.stringify(table, null, 2)}\n`, 'utf8');
  console.log(`${rows.length} rows, ${skipped} with a malformed code skipped, ${table.count} codes written to ${out}`);
  console.log(`${contested.length} codes had more than one live holder (sitelinks in brackets, winner first):`);
  for (const line of contested) console.log(`  ${line}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
