// Plan 47 W0 — render six invented trip plans as phone screenshots and PDFs.
//
//   cd backend; node scripts/modelEval/renderPlanFixtures.mjs [--chrome <path-to-chrome-headless-shell>]
//
// Reads fixtures/plan/texts/<id>.txt and fixtures/plan/<id>.json and writes, under fixtures/plan/:
//   files/img-<id>-<n>.png   1170x2532 screenshots (390x844 CSS px at scale 3) of an assistant chat or a
//                            notes app, at most four, each starting about two lines before the last ended
//   files/pdf-<id>.pdf       an A4 PDF with selectable text
//   img-<id>.json, pdf-<id>.json   the source answer sheet pointing at those files
// The text is never retyped: a small markdown-to-HTML step lays out the .txt itself, and the script
// fails if the page lacks a word of it. Fixed 9:41 status bar, no clock, no names.

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { FIXTURES_DIR } from './lib/runner.mjs';
import { findChrome, runChrome } from './lib/chromium.mjs';
import { extractPdfPages } from './lib/documentText.mjs';

const PLAN_DIR = join(FIXTURES_DIR, 'plan');
const FILES_DIR = join(PLAN_DIR, 'files');

const PLANS = [
  { id: 'lisbon-full', app: 'chat', lang: 'en' },
  { id: 'tokyo-kyoto-two-hotels', app: 'notes', lang: 'en' },
  { id: 'rome-florence-markdown-table', app: 'chat', lang: 'en' },
  { id: 'osaka-in-chinese', app: 'notes', lang: 'zh-CN' },
  { id: 'seoul-mixed-script', app: 'notes', lang: 'en' },
  { id: 'barcelona-chatty-assistant', app: 'chat', lang: 'en' },
];

const WIDTH = 390;
const HEIGHT = 844;
const HEADER = 97; // status bar and app bar
const FOOTER = 78;
const VIEW = HEIGHT - HEADER - FOOTER;
const MAX_SCREENS = 4;

const FONT_STACK = '"Segoe UI", "Segoe UI Emoji", "Microsoft YaHei", "Yu Gothic", "Malgun Gothic", sans-serif';

// ---------- markdown -------------------------------------------------------------------------

const e = (s) => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inline = (s) => e(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

const isRow = (line) => /^\s*\|.*\|\s*$/.test(line);
const isSeparator = (line) => /^\s*\|[\s|:-]+\|\s*$/.test(line);
const cells = (line) => line.trim().slice(1, -1).split('|').map((c) => c.trim());

function markdown(text) {
  const lines = text.replace(/\n+$/, '').split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const heading = /^(#{1,3}) (.*)$/.exec(line);
    if (heading) {
      out.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`);
      i += 1;
    } else if (isRow(line)) {
      const rows = [];
      while (i < lines.length && isRow(lines[i])) rows.push(lines[i++]);
      const [head, ...body] = rows.filter((r) => !isSeparator(r)).map(cells);
      out.push(`<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>`
        + `${body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
    } else if (/^(- |• )/.test(line)) {
      const items = [];
      while (i < lines.length && /^(- |• )/.test(lines[i])) items.push(lines[i++].slice(2));
      out.push(`<ul>${items.map((t) => `<li>${inline(t)}</li>`).join('')}</ul>`);
    } else if (line.trim() === '') {
      out.push('<div class="gap"></div>');
      i += 1;
    } else {
      out.push(`<p>${inline(line)}</p>`);
      i += 1;
    }
  }
  return out.join('\n');
}

const TEXT_CSS = `
h1,h2,h3{line-height:1.3;margin:6px 0 8px}
h1{font-size:21px}h2{font-size:19px}h3{font-size:17px}
p{margin:0 0 4px;white-space:pre-wrap}
ul{margin:0 0 4px;padding-left:20px}
li{margin:0 0 4px}
.gap{height:10px}
table{border-collapse:collapse;width:100%}
th,td{border:1px solid #d9d9de;vertical-align:top;text-align:left}
th{background:#f4f4f6}
`;

// ---------- phone page -----------------------------------------------------------------------

const STATUS = `
<div class="status"><span>9:41</span><span class="icons">
<svg width="18" height="12"><rect x="0" y="8" width="3" height="4"/><rect x="5" y="5.5" width="3" height="6.5"/><rect x="10" y="3" width="3" height="9"/><rect x="15" y="0" width="3" height="12"/></svg>
<svg width="27" height="13"><rect x="0.5" y="0.5" width="23" height="12" rx="3.5" fill="none" stroke="#111" opacity="0.4"/><rect x="2" y="2" width="20" height="9" rx="2.2"/><rect x="24.8" y="4.2" width="1.8" height="4.6" rx="0.9" opacity="0.5"/></svg>
</span></div>`;

const CHROME_UI = {
  chat: {
    bar: '<div class="bar"><span class="side">&#8249;</span><span class="title">Assistant</span><span class="side">&#8943;</span></div>',
    foot: '<div class="foot"><div class="composer">Message</div></div>',
  },
  notes: {
    bar: '<div class="bar notes"><span class="side">&#8249; Notes</span><span class="title"></span><span class="side">Done</span></div>',
    foot: '<div class="foot notes"><span>Aa</span><span>&#9744;</span><span>&#9998;</span></div>',
  },
};

function phonePage(plan, body, offset, measure) {
  const ui = CHROME_UI[plan.app];
  return `<!doctype html>
<html lang="${plan.lang}"><head><meta charset="utf-8"><style>
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:#fff}
body{width:${WIDTH}px;height:${HEIGHT}px;overflow:hidden;position:relative;color:#1c1c1e;font-family:${FONT_STACK};font-size:16px;line-height:1.5}
.status{height:47px;display:flex;justify-content:space-between;align-items:flex-end;padding:0 30px 6px 34px;font-weight:600;line-height:1.2}
.icons{display:flex;gap:6px}
.status svg{fill:#111;display:block}
.bar{height:50px;display:flex;justify-content:space-between;align-items:center;padding:0 14px;border-bottom:1px solid #e3e3e6}
.bar .title{font-weight:600}
.bar.notes{border-bottom:0;color:#a86f00}
.view{position:absolute;top:${HEADER}px;left:0;width:${WIDTH}px;height:${VIEW}px;overflow:hidden}
.content{position:relative;top:${-offset}px;padding:0 16px}
.content>:first-child{margin-top:0;padding-top:8px}
.foot{position:absolute;left:0;bottom:0;width:${WIDTH}px;height:${FOOTER}px;border-top:1px solid #e3e3e6;background:#fff;padding:10px 14px}
.composer{border:1px solid #d5d5da;border-radius:22px;padding:8px 16px;color:#8a8a90}
.foot.notes{display:flex;justify-content:space-around;color:#a86f00;font-size:20px}
${TEXT_CSS}
table{font-size:12px;line-height:1.35}
th,td{padding:5px 3px}
.content.has-table{padding:0 6px}
.content.has-table>:not(table){padding-left:10px;padding-right:10px}
</style></head><body>
${STATUS}
${ui.bar}
<div class="view"><div class="content${body.includes('<table>') ? ' has-table' : ''}">
${body}
</div></div>
${ui.foot}
${measure ? `<script>
  const content = document.querySelector('.content');
  const base = content.getBoundingClientRect().top;
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  const rects = [];
  while (walker.nextNode()) {
    if (!walker.currentNode.textContent.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(walker.currentNode);
    for (const r of range.getClientRects()) rects.push([r.top - base, r.bottom - base]);
  }
  const wide = [...content.querySelectorAll('table')].some((t) => t.getBoundingClientRect().right > ${WIDTH});
  document.body.setAttribute('data-measure', JSON.stringify({ rects, wide }));
</script>` : ''}
</body></html>`;
}

// Text rects -> visual lines (the cells of a table row share one).
function toLines(rects) {
  const lines = [];
  for (const [top, bottom] of [...rects].sort((a, b) => a[0] - b[0])) {
    const last = lines.at(-1);
    if (last && top - last.top < 8) last.bottom = Math.max(last.bottom, bottom);
    else lines.push({ top, bottom });
  }
  return lines;
}

function screenOffsets(id, lines) {
  const offsets = [0];
  for (;;) {
    const start = offsets.at(-1);
    if (lines.at(-1).bottom <= start + VIEW) return offsets;
    const whole = lines.filter((l) => l.top >= start && l.bottom <= start + VIEW);
    const next = Math.floor(whole.at(-2).top - 4);
    if (next <= start) throw new Error(`${id}: screenshots do not advance past ${start}px`);
    offsets.push(next);
    if (offsets.length > MAX_SCREENS) throw new Error(`${id}: needs more than ${MAX_SCREENS} screenshots; shorten the text`);
  }
}

function measureLines(chrome, work, id, html) {
  const htmlPath = join(work, `${id}-measure.html`);
  writeFileSync(htmlPath, html, 'utf8');
  const result = spawnSync(chrome,
    ['--headless', '--disable-gpu', '--no-first-run', `--user-data-dir=${join(work, `measure-${id}`)}`,
      `--window-size=${WIDTH},${HEIGHT}`, '--hide-scrollbars', '--dump-dom', pathToFileURL(htmlPath).href],
    { encoding: 'utf8', timeout: 60_000 });
  if (result.error) throw result.error;
  const found = /data-measure="([^"]*)"/.exec(result.stdout);
  if (!found) throw new Error(`${id}: the page could not be measured\n${result.stderr}`);
  const { rects, wide } = JSON.parse(found[1].replace(/&quot;/g, '"'));
  if (wide) throw new Error(`${id}: a table is wider than the screen`);
  return toLines(rects);
}

// ---------- fidelity guard -------------------------------------------------------------------

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"' };
const squash = (s) => s.normalize('NFKC').replace(/\s+/g, '');

function sourceWords(text) {
  return text.split('\n')
    .filter((line) => !isSeparator(line))
    .map((line) => {
      if (isRow(line)) return cells(line).join(' ');
      return line.replace(/^(#{1,3} |- |• )/, '');
    })
    .join(' ')
    .replace(/\*\*/g, '')
    .split(/\s+/)
    .filter(Boolean);
}

function assertWords(where, text, pageText) {
  const have = squash(pageText);
  const missing = sourceWords(text).filter((w) => !have.includes(squash(w)));
  if (missing.length) throw new Error(`${where}: words of the source missing: ${missing.join(' | ')}`);
}

const stripTags = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&(amp|lt|gt|quot);/g, (m) => ENTITIES[m]);

// ---------- main -----------------------------------------------------------------------------

function pdfPage(plan, body) {
  return `<!doctype html>
<html lang="${plan.lang}"><head><meta charset="utf-8"><title>${e(plan.id)}</title><style>
@page{size:A4;margin:18mm}
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{font-family:${FONT_STACK};font-size:11pt;line-height:1.5;color:#1c1c1e}
${TEXT_CSS}
th,td{padding:5px 7px}
tr,li{break-inside:avoid}
h1,h2,h3{break-after:avoid}
</style></head><body>
${body}
</body></html>`;
}

function writeSheet(sheet, kind, files) {
  const id = `${kind === 'image' ? 'img' : 'pdf'}-${sheet.id}`;
  const fixture = {
    id,
    description: `${kind} render of ${sheet.id}: ${sheet.description}`,
    tags: [...sheet.tags, kind, 'rendered'],
    source: sheet.id,
    today: sheet.today,
    files,
    expected: sheet.expected,
  };
  writeFileSync(join(PLAN_DIR, `${id}.json`), `${JSON.stringify(fixture, null, 2)}\n`, 'utf8');
}

async function render(chrome, work, plan) {
  const text = readFileSync(join(PLAN_DIR, 'texts', `${plan.id}.txt`), 'utf8');
  const sheet = JSON.parse(readFileSync(join(PLAN_DIR, `${plan.id}.json`), 'utf8'));
  const body = markdown(text);
  assertWords(plan.id, text, stripTags(body));

  for (const name of readdirSync(FILES_DIR)) {
    if (name.startsWith(`img-${plan.id}-`)) rmSync(join(FILES_DIR, name));
  }
  const lines = measureLines(chrome, work, plan.id, phonePage(plan, body, 0, true));
  const images = screenOffsets(plan.id, lines).map((offset, index) => {
    const name = `img-${plan.id}-${index + 1}`;
    const htmlPath = join(work, `${name}.html`);
    const outPath = join(FILES_DIR, `${name}.png`);
    writeFileSync(htmlPath, phonePage(plan, body, offset, false), 'utf8');
    runChrome(chrome, join(work, `profile-${name}`),
      ['--force-device-scale-factor=3', `--window-size=${WIDTH},${HEIGHT}`, '--hide-scrollbars', `--screenshot=${outPath}`],
      htmlPath, outPath);
    const png = readFileSync(outPath);
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    if (width !== 1170 || height !== 2532) throw new Error(`${name}: PNG is ${width}x${height}, expected 1170x2532`);
    console.log(`${name}.png  ${statSync(outPath).size} bytes  from ${offset}px`);
    return { kind: 'image', mediaType: 'image/png', path: `files/${name}.png` };
  });
  writeSheet(sheet, 'image', images);

  const pdfName = `pdf-${plan.id}`;
  const htmlPath = join(work, `${pdfName}.html`);
  const outPath = join(FILES_DIR, `${pdfName}.pdf`);
  writeFileSync(htmlPath, pdfPage(plan, body), 'utf8');
  runChrome(chrome, join(work, `profile-${pdfName}`), ['--no-pdf-header-footer', `--print-to-pdf=${outPath}`], htmlPath, outPath);
  const { pages, pageCount } = await extractPdfPages(readFileSync(outPath));
  assertWords(pdfName, text, pages.map((p) => (typeof p === 'string' ? p : p.text)).join(' '));
  console.log(`${pdfName}.pdf  ${statSync(outPath).size} bytes  ${pageCount} page(s), text layer checked`);
  writeSheet(sheet, 'pdf', [{ kind: 'pdf', mediaType: 'application/pdf', path: `files/${pdfName}.pdf` }]);
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length && argv[0] !== '--chrome') throw new Error(`unexpected argument ${argv[0]}`);
  const chrome = findChrome({ chrome: argv[1] });
  mkdirSync(FILES_DIR, { recursive: true });
  const work = mkdtempSync(join(tmpdir(), 'trippy-plan-render-'));
  try {
    for (const plan of PLANS) await render(chrome, work, plan);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
