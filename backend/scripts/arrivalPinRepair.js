// One-off: move two transport stops that were pinned on the departure side (owner decision 2026-12-22 (arrival pins)).
// Booking sync searched the arrival place with the departure day's city, so "SIN" found a London tattoo shop
// and "Chongqing" a railway line in Chengdu. Only the stops named below are recomputed and written.
//
// Usage (run from backend/):
//   node scripts/arrivalPinRepair.js          (dry-run — prints only; at most one provider lookup)
//   node scripts/arrivalPinRepair.js --apply  (writes, in one transaction)
//
// A stop is a target only while it still holds the wrong name, so a second run reports "already correct".
// A pin the traveller confirmed is never moved (D-25-1). It writes the location columns and nothing else.

import { pathToFileURL } from 'url';
import { config } from '../src/config.js';
import { initDb, getDb } from '../src/db/database.js';
import { resolveBookingStopData, writeStopLocation } from '../src/services/stops.js';

export const ARRIVAL_PIN_TARGETS = Object.freeze([
  Object.freeze({ title: 'EK352', wrongName: "Sin's Saint's Tattoos" }),
  Object.freeze({ title: 'G8613 Chengdu East → Chongqing North', wrongName: '沪渝蓉高速铁路' }),
]);

const describePin = (name, lat, lng, country) => `"${name}" (${lat}, ${lng}, ${country ?? 'no country'})`;

// Returns the lines to print and the stops to write; throws, writing nothing, when a target cannot be repaired.
export async function planRepair(db, targets = ARRIVAL_PIN_TARGETS) {
  const lines = [];
  const writes = [];
  const linked = db.prepare(`
    SELECT s.id AS stop_id, s.lat, s.lng, s.resolved_name, s.country_code, s.location_status,
           b.id AS booking_id, b.title AS booking_title
    FROM stops s
    JOIN bookings b ON b.id = s.booking_id
    WHERE b.type IN ('flight', 'train', 'bus', 'ferry')
  `).all();

  for (const target of targets) {
    const named = linked.filter((row) => row.booking_title === target.title);
    if (named.length === 0) throw new Error(`no transport stop for booking "${target.title}" — refusing`);

    for (const row of named) {
      if (row.resolved_name !== target.wrongName) {
        lines.push(`${target.title}: already correct — pin is ${describePin(row.resolved_name, row.lat, row.lng, row.country_code)}`);
        continue;
      }
      if (row.location_status === 'user_confirmed') {
        lines.push(`${target.title}: left alone — the traveller confirmed this pin`);
        continue;
      }

      const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(row.booking_id);
      // No photo descriptor: this repair writes the pin only, and runs for no signed-in person.
      const resolved = await resolveBookingStopData(booking, { photoDescriptor: false });
      if (!resolved.ok) throw new Error(`${target.title}: cannot be resolved (${resolved.reason}) — refusing`);

      const { location } = resolved;
      // A failed lookup keeps the stop's old pin, so an unchanged pin is a refusal, not a repair.
      const unmoved = location.lat === row.lat && location.lng === row.lng;
      if (location.lat === null || location.lng === null || location.locationStatus === 'unresolved'
        || location.resolvedName === target.wrongName || unmoved) {
        throw new Error(`${target.title}: no new pin was found — refusing`);
      }

      writes.push({ stopId: row.stop_id, location });
      lines.push(`${target.title}: ${describePin(row.resolved_name, row.lat, row.lng, row.country_code)} -> `
        + `${describePin(location.resolvedName, location.lat, location.lng, location.countryCode)} [${location.locationStatus}]`);
    }
  }

  return { lines, writes };
}

export function applyRepair(db, plan) {
  db.transaction(() => {
    for (const write of plan.writes) writeStopLocation(write.stopId, write.location);
  })();
}

async function main() {
  const apply = process.argv.includes('--apply');
  initDb(config.dbPath);
  const db = getDb();
  const plan = await planRepair(db);
  for (const line of plan.lines) console.log(`  ${line}`);
  if (plan.writes.length === 0) {
    console.log('[arrivalPinRepair] nothing to write.');
  } else if (apply) {
    applyRepair(db, plan);
    console.log(`[arrivalPinRepair] wrote ${plan.writes.length} stop(s).`);
  } else {
    console.log('[arrivalPinRepair] dry run: no stop written. Re-run with --apply to write.');
  }
}

// Windows-safe entry-point check (see refetchCjkBookingEvidence.js).
const isMainModule = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMainModule) {
  main().catch((err) => {
    console.error('[arrivalPinRepair] fatal error:', err.message);
    process.exitCode = 1;
  });
}
