// @vitest-environment jsdom
// The whole plans of backend/scripts/modelEval as Word and Excel files, turned into the words Trippy reads (Plan 47 W4).
// The expected texts lie beside them in converted/, were read line by line, and are what the paid check sent to the reader.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import { dateWords, excelToText } from './excelToText.js';
import { wordToText } from './wordToText.js';

// The build the browser gets; Node would be given another, which opens files by path.
vi.mock('mammoth', async () => ({ default: (await import('mammoth/mammoth.browser.js')).default }));

const PLANS = join(dirname(fileURLToPath(import.meta.url)), '../../../backend/scripts/modelEval/fixtures/plan');
const files = readdirSync(`${PLANS}/files`).filter((name) => /\.(docx|xlsx)$/.test(name));
const open = (name) => {
  const bytes = readFileSync(`${PLANS}/files/${name}`);
  return (name.endsWith('.docx') ? wordToText : excelToText)(new Uint8Array(bytes).buffer);
};

describe('whole plans', () => {
  it('has all eleven', () => expect(files).toHaveLength(11));

  it.each(files)('%s', async (name) => {
    const { text } = await open(name);
    await expect(`${text}\n`).toMatchFileSnapshot(`${PLANS}/converted/${name}.txt`);
  });
});

describe('what a cell says', () => {
  const at = (...parts) => new Date(Date.UTC(...parts));
  it.each([
    [at(2027, 3, 15), 'Thu 15 April 2027'],
    [at(2027, 3, 15, 17, 30), 'Thu 15 April 2027, 17:30'],
    [at(1899, 11, 31, 9, 30), '09:30'],
    [at(1900, 0, 1, 2, 30), '26:30'],
    [at(1904, 0, 1, 14, 5), '14:05'],
    [at(1899, 11, 31, 9, 29, 59, 999), '09:30'], // a time is stored as a fraction of a day
  ])('%s', (date, words) => expect(dateWords(date)).toBe(words));
});

describe('what is left out', () => {
  it('leaves out a hidden sheet and counts it', async () => {
    const { text, hidden, sheets } = await open('andalusia-true-cells.xlsx');
    const { hiddenOnly } = JSON.parse(readFileSync(`${PLANS}/andalusia-true-cells.json`, 'utf8')).expected;
    expect(hidden).toBe(1);
    expect(sheets).toBe(2);
    expect(hiddenOnly.length).toBeGreaterThan(0);
    hiddenOnly.forEach((name) => expect(text).not.toContain(name));
  });

  it('marks the words the writer struck out', async () => {
    const run = (words, struck) => `<w:r>${struck ? '<w:rPr><w:strike/></w:rPr>' : ''}<w:t xml:space="preserve">${words}</w:t></w:r>`;
    const docx = zipSync({
      '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
      '_rels/.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
      'word/document.xml': strToU8(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p>${run('Lunch at ')}${run('Nyhavn', true)}${run(' Torvehallerne')}</w:p></w:body></w:document>`),
    });
    expect((await wordToText(docx.slice().buffer)).text).toBe('Lunch at ~~Nyhavn~~ Torvehallerne');
  });
});
