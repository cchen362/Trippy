// Plan 47 W5 — the whole-plan reader on what Import is given today: plain booking confirmations.
//
//   cd backend; NODE_ENV=test node scripts/modelEval/planOnImports.mjs [--only id,id] [--bookings-only] [--plans | --import-reader] [--concurrency 4] [--max-usd 1]
//   node scripts/modelEval/score.mjs extraction --profile control,plan-reader --detail
//
// Sends the extraction fixtures (fixtures/extraction/) through the live plan reader's own two requests, answer check and
// rules, and writes them in the extraction scorer's shape to data/model-eval/runs/extraction/plan-reader/, so the two readers
// are scored on the same labels. Each record's `extra` also holds the places the reader found: a confirmation has none.
// --bookings-only sends the first half alone. --plans sends instead the plans of PLANS_IN_A_TRIP, to see that knowing the
// trip's dates does not make the reader date a plan that has none.
// --import-reader is the other way round: Import's own reader (extractBookings) on the plans of IMPORT_READER_ON, to see
// whether each booking it finds can be matched with the one the plan reader found (runs/plan/control holds those).
// --upload sends the input through the finished reader (readUpload: all three requests and their merge), as the app does for
// a trip: the confirmations, or with --plans the plans of PLANS_IN_A_TRIP and IMPORT_READER_ON.
//
// D-30-7: the only database opened is a throwaway copy of the dev DB, read to name the actor.

import Anthropic from '@anthropic-ai/sdk';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { installRecorder, recordFixture } from './lib/recorder.mjs';
import { FIXTURES_DIR, buildRecord, filterItems, openRunFile, parseArgs, printProgress, runPool } from './lib/runner.mjs';
import { adminActor, makeCopy, removeCopy } from './lib/dbCopy.mjs';
import { assertControlIsLive, getProfile, toServiceProfile } from './profiles.mjs';
import { config } from '../../src/config.js';
import { assertAiAllowed } from '../../src/services/aiAccess.js';
import { PLAN_PARTS, buildPlanRequest, classifyPlanResponse, extractBookings, readUpload } from '../../src/services/claude.js';
import { toPlan } from '../../src/services/planRules.js';

const PLANS_IN_A_TRIP = {
  'kyoto-day-numbers-no-dates': { startDate: '2027-04-06', endDate: '2027-04-12', destinations: [{ city: 'Kyoto', countryCode: 'JP' }] },
  'sleeps-japan-no-dates': { startDate: '2027-10-02', endDate: '2027-10-12', destinations: [{ city: 'Tokyo', countryCode: 'JP' }, { city: 'Kyoto', countryCode: 'JP' }] },
  'lyon-weekend-no-year': { startDate: '2027-04-08', endDate: '2027-04-12', destinations: [{ city: 'Lyon', countryCode: 'FR' }] },
};

const IMPORT_READER_ON = ['lisbon-full', 'confirmations-only', 'messy-notes-app', 'nights-norway-loose-notes', 'shanghai-checkin-no-reference', 'tokyo-kyoto-two-hotels'];

function load(dir, names) {
  const root = join(FIXTURES_DIR, dir);
  return readdirSync(root).filter((f) => f.endsWith('.json')).sort()
    .map((f) => JSON.parse(readFileSync(join(root, f), 'utf8')))
    .filter((f) => !names || names.includes(f.id))
    .map((f) => ({
      ...f,
      files: f.files.map(({ path, ...file }) => (path
        ? { ...file, content: readFileSync(resolve(root, path)).toString(file.kind === 'text' ? 'utf8' : 'base64') }
        : file)),
    }));
}

// readPlan's bookings as the extraction scorer takes them.
const importShape = (plan) => ({
  isTravelRelated: plan.kind !== 'not_travel',
  summary: plan.summary,
  language: plan.language,
  bookings: plan.bookings.map(({ sourceFiles, ...b }) => ({ ...b, filePositions: sourceFiles.map((n) => n - 1) })),
});

async function main() {
  const args = parseArgs();
  const plans = args.flags.has('plans');
  const importReader = args.flags.has('import-reader');
  const upload = args.flags.has('upload');
  const parts = args.flags.has('bookings-only') ? ['bookings'] : Object.keys(PLAN_PARTS);
  const profile = toServiceProfile(getProfile('plan', 'control'));
  assertControlIsLive('plan');

  const items = filterItems(importReader ? load('plan', IMPORT_READER_ON) : plans
    ? load('plan', [...Object.keys(PLANS_IN_A_TRIP), ...(upload ? IMPORT_READER_ON : [])]).map((f) => ({ ...f, tripContext: PLANS_IN_A_TRIP[f.id] }))
    : load('extraction'), args);
  if (!items.length) throw new Error('no fixtures selected');

  installRecorder();
  const handle = await makeCopy('plan');
  const actor = adminActor();
  const client = new Anthropic({ apiKey: config.anthropicApiKey, maxRetries: 0 });
  const today = new Date().toISOString().slice(0, 10);

  async function ask(part, { files, tripContext }) {
    assertAiAllowed(actor);
    const request = buildPlanRequest(profile, { part, today, files, trip: tripContext ?? null });
    return { part, ...classifyPlanResponse(await client.messages.stream(request).finalMessage(), { part, fileCount: files.length }) };
  }

  const profileName = upload ? `upload${plans ? '-plans' : ''}` : importReader ? 'import-reader-plans' : plans ? 'plan-reader-plans' : 'plan-reader';
  const runFile = openRunFile('extraction', profileName);
  async function runImportReader(item) {
    const recorded = await recordFixture(() => extractBookings({ actor, files: item.files, contextText: null, tripContext: null }));
    const record = buildRecord({
      workload: 'extraction', profileName, profile, fixtureId: item.id, recorded, output: recorded.result?.extraction ?? null,
      extra: { private: false, tags: item.tags ?? [], expected: item.expected },
    });
    runFile.write(record);
    return record;
  }
  // A confirmation that names no trip goes into an invented long one, because without a trip every input is taken for a plan.
  async function runUpload(item) {
    const trip = item.tripContext ?? { startDate: `${today.slice(0, 4)}-01-01`, endDate: `${Number(today.slice(0, 4)) + 2}-12-31`, destinations: [] };
    const recorded = await recordFixture(() => readUpload({ actor, files: item.files, trip, today }));
    const { plan, extraction } = recorded.result ?? {};
    const record = buildRecord({
      workload: 'extraction', profileName, profile, fixtureId: item.id, recorded, output: (plan ? { isTravelRelated: true, ...plan } : extraction) ?? null,
      extra: { private: false, tags: item.tags ?? [], expected: item.expected, asPlan: Boolean(plan), importRead: extraction?.bookings },
    });
    runFile.write(record);
    return record;
  }
  async function runOne(item) {
    if (upload) return runUpload(item);
    if (importReader) return runImportReader(item);
    const recorded = await recordFixture(() => Promise.all(parts.map((part) => ask(part, item))));
    const answers = recorded.result ?? [];
    const complete = answers.length > 0 && answers.every((a) => a.outcome === 'complete');
    const plan = complete ? toPlan(answers.map((a) => a.value)) : null;
    const record = buildRecord({
      workload: 'extraction',
      profileName,
      profile,
      fixtureId: item.id,
      recorded,
      output: plan ? importShape(plan) : null,
      extra: {
        private: false,
        tags: item.tags ?? [],
        expected: item.expected,
        parts,
        outcomes: answers.map(({ part, outcome, reason }) => ({ part, outcome, reason })),
        kindsDisagree: plan?.kindsDisagree,
        trip: plan?.trip,
        days: plan?.days,
        undated: plan?.undated,
        dropped: plan && [...plan.droppedBookings, ...plan.droppedPlaces],
      },
    });
    runFile.write(record);
    return record;
  }

  try {
    const summary = await runPool(items, runOne, { concurrency: args.concurrency, maxUsd: args.maxUsd, onRecord: printProgress });
    console.log(`\nrun file: ${runFile.path}\nspent $${summary.spent.toFixed(4)}`);
    if (summary.stopped) {
      console.log(`STOPPED by the spend guard: ${summary.stopped}`);
      process.exitCode = 2;
    }
  } finally {
    removeCopy(handle);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
