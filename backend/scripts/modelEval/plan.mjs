// Plan 47 — the whole-plan reader, measured on invented plans.
//
//   cd backend; NODE_ENV=test node scripts/modelEval/plan.mjs --compile
//   cd backend; NODE_ENV=test node scripts/modelEval/plan.mjs [--profile bookings-only] [--repeat 3] [--from 1] [--only id,id]
//        [--rendered | --office | --all] [--concurrency 3] [--max-usd 4]
//   node scripts/modelEval/score.mjs plan --profile control --detail
//
// Reads every sheet in fixtures/plan/ with the live reader's own requests, answer check and rules
// (src/services/claude.js, src/services/planRules.js) and writes one JSON line per plan and run to
// data/model-eval/runs/plan/<profile>/. By default only the pasted texts run; --rendered runs the
// screenshots and PDFs instead, --all runs both. --office runs the Word and Excel files, as the words the
// app makes of them (fixtures/plan/converted/, written by frontend/src/utils/officeToText.test.js).
// --compile sends each of the
// two schemas twice on a one-line plan (cold, then warm) and reports whether the API compiles them;
// --only compile-places keeps to one.
//
// Spending: --max-usd caps one run; PLAN_BUDGET_USD caps the wave, counted from every record already in
// data/model-eval/runs/plan/, and no request starts that could pass it (exit code 2).
//
// D-30-7: the only database opened is a throwaway copy of the dev DB, read to name the actor. The calls
// are direct SDK calls, so the AI region lock is asked first, as every model call must (Plan 43).

import Anthropic from '@anthropic-ai/sdk';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { installRecorder, recordFixture } from './lib/recorder.mjs';
import {
  FIXTURES_DIR, RUNS_DIR, buildRecord, filterItems, openRunFile, parseArgs, printProgress, readRunFile, runPool,
} from './lib/runner.mjs';
import { adminActor, makeCopy, removeCopy } from './lib/dbCopy.mjs';
import { assertControlIsLive, getProfile, toServiceProfile } from './profiles.mjs';
import { config } from '../../src/config.js';
import { assertAiAllowed } from '../../src/services/aiAccess.js';
import { PLAN_PARTS, buildPlanRequest, classifyPlanResponse } from '../../src/services/claude.js';
import { toPlan } from '../../src/services/planRules.js';

const WORKLOAD = 'plan';
// W0's $10 was ruled with the plan; $8.09 of it was spent. The owner added about $3 for the
// second pass (D-47-12; $2.55 spent), about $2 for the third (D-47-13; $1.94 spent), about $2 for W1's
// town slept in and about $0.50 for the eleven Word and Excel files of W4 ($0.55 spent). The rest is the
// reserve for reads in flight.
const PLAN_BUDGET_USD = 15.5;
// Above the dearest single plan measured ($0.134, 14 days and 79 places).
const ITEM_RESERVE_USD = 0.15;
const DIR = join(FIXTURES_DIR, WORKLOAD);

function loadFixtures() {
  return readdirSync(DIR).filter((f) => f.endsWith('.json')).sort().map((f) => {
    const sheet = JSON.parse(readFileSync(join(DIR, f), 'utf8'));
    const files = sheet.files.map(({ path, ...file }) => {
      const bytes = readFileSync(resolve(DIR, path));
      return { ...file, content: bytes.toString(file.kind === 'text' ? 'utf8' : 'base64') };
    });
    return { ...sheet, files };
  });
}

// A Word or Excel file is scored on the sheet of the plan it holds.
function loadOffice() {
  const dir = join(DIR, 'converted');
  return readdirSync(dir).sort().map((f) => {
    const [, id, ending] = /^(.*)\.(docx|xlsx)\.txt$/.exec(f);
    const sheet = JSON.parse(readFileSync(join(DIR, `${id}.json`), 'utf8'));
    return { ...sheet, id: `${ending}-${id}`, tags: [...sheet.tags, 'office'], files: [{ kind: 'text', content: readFileSync(join(dir, f), 'utf8').trim() }] };
  });
}

function spentSoFar() {
  const root = join(RUNS_DIR, WORKLOAD);
  if (!existsSync(root)) return 0;
  return readdirSync(root, { recursive: true })
    .filter((f) => f.endsWith('.jsonl'))
    .flatMap((f) => readRunFile(join(root, f)))
    .reduce((sum, r) => sum + r.costUsd, 0);
}

// parseArgs reads the shared flags; --repeat (how many passes) and --from (the number of the first one, to
// continue an earlier file) are this script's own.
function planArgs() {
  const argv = process.argv.slice(2);
  const whole = (flag) => {
    const at = argv.indexOf(flag);
    const value = at === -1 ? 1 : parseInt(argv.splice(at, 2)[1], 10);
    if (!Number.isInteger(value) || value < 1) throw new Error(`${flag} needs a whole number`);
    return value;
  };
  const [repeat, from] = [whole('--repeat'), whole('--from')];
  return { ...parseArgs(argv), repeat, from };
}

const COMPILE_FIXTURE = {
  today: '2026-12-31',
  files: [{ kind: 'text', content: 'Lisbon, 3 May 2027. Staying at Hotel Avenida Palace. Morning: Belém Tower.' }],
};

async function main() {
  const args = planArgs();
  const compile = args.flags.has('compile');
  const profile = getProfile(WORKLOAD, args.profile);
  const serviceProfile = toServiceProfile(profile);
  assertControlIsLive(WORKLOAD);

  installRecorder();
  const handle = await makeCopy(WORKLOAD);
  const actor = adminActor();
  assertAiAllowed(actor);
  // No retries: an API error is data, and a retried call would hide its first cost and wait.
  const client = new Anthropic({ apiKey: config.anthropicApiKey, maxRetries: 0 });

  async function ask(part, { today, files }) {
    assertAiAllowed(actor);
    // Streamed because 32,000 output tokens is above the non-streaming ceiling (F-30-6).
    const message = await client.messages.stream(buildPlanRequest(serviceProfile, { part, today, files })).finalMessage();
    return { part, ...classifyPlanResponse(message, { part, fileCount: files.length }) };
  }

  let items;
  if (compile) {
    items = filterItems(Object.keys(PLAN_PARTS).flatMap((part) => ['cold', 'warm'].map((variant) => (
      { ...COMPILE_FIXTURE, id: `compile-${part}`, variant, parts: [part], expected: null, tags: ['compile'] }))), args);
  } else {
    const wanted = args.flags.has('office') ? loadOffice() : loadFixtures().filter((f) => !f.tags.includes('office')
      && (args.flags.has('all') || f.tags.includes('rendered') === args.flags.has('rendered')));
    const fixtures = filterItems(wanted, args);
    if (!fixtures.length) throw new Error('no fixtures selected');
    items = Array.from({ length: args.repeat }, (_, i) => fixtures.map((f) => ({ ...f, variant: `run${args.from + i}`, parts: profile.parts }))).flat();
  }

  const name = compile ? 'compile' : args.profile;
  const runFile = openRunFile(WORKLOAD, name);
  let spent = spentSoFar();
  console.log(`plan / ${name} (${profile.model}, effort ${profile.effort}): ${items.length} items, wave spend so far $${spent.toFixed(4)} of $${PLAN_BUDGET_USD}`);

  let inFlight = 0;
  let budgetStop = false;
  async function runOne(item) {
    if (budgetStop || spent + (inFlight + 1) * ITEM_RESERVE_USD > PLAN_BUDGET_USD) {
      budgetStop = true;
      throw new Error(`the wave budget of $${PLAN_BUDGET_USD} could be passed: $${spent.toFixed(2)} spent`);
    }
    inFlight += 1;
    const recorded = await recordFixture(() => Promise.all(item.parts.map((part) => ask(part, item))));
    inFlight -= 1;
    const answers = recorded.result ?? [];
    const complete = answers.length > 0 && answers.every((a) => a.outcome === 'complete');
    const record = buildRecord({
      workload: WORKLOAD,
      profileName: name,
      profile: serviceProfile,
      fixtureId: item.id,
      variant: item.variant,
      recorded,
      output: complete && !compile ? toPlan(answers.map((a) => a.value)) : null,
      extra: {
        tags: item.tags,
        expected: item.expected,
        sourceText: item.files.filter((f) => f.kind === 'text').map((f) => f.content).join('\n'),
        outcomes: answers.map(({ part, outcome, reason }) => ({ part, outcome, reason })),
      },
    });
    spent += record.costUsd;
    runFile.write(record);
    return record;
  }

  try {
    // The cold and warm compile calls must follow each other, so --compile never runs side by side.
    const summary = await runPool(items, runOne, {
      concurrency: compile ? 1 : args.concurrency,
      maxUsd: args.maxUsd,
      onRecord: (record, progress) => {
        printProgress(record, progress);
        const bad = record.extra.outcomes.filter((o) => o.outcome !== 'complete');
        if (bad.length) console.log(`    ${bad.map((o) => `${o.part}: ${o.outcome} (${o.reason})`).join('; ')}`);
      },
    });
    console.log(`\nrun file: ${runFile.path}\nspent $${summary.spent.toFixed(4)} this run, $${spent.toFixed(4)} in the wave`);
    if (summary.stopped) {
      console.log(`STOPPED by the spend guard: ${summary.stopped}`);
      process.exitCode = 2;
    }
  } catch (err) {
    if (!budgetStop) throw err;
    console.error(`STOPPED: ${err.message}`);
    process.exitCode = 2;
  } finally {
    removeCopy(handle);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
