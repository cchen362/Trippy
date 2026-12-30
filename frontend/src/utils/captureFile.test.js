// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { kindOf, openFile, requestSize, textInput } from './captureFile.js';
import { openPicture } from './pictureFile.js';
import { excelToText } from './excelToText.js';
import { wordToText } from './wordToText.js';

vi.mock('./pictureFile.js', () => ({ MAX_READ_SIDE: 8000, openPicture: vi.fn() }));
vi.mock('./excelToText.js', () => ({ excelToText: vi.fn() }));
vi.mock('./wordToText.js', () => ({ wordToText: vi.fn() }));

const file = (name, content = 'x', type = '') => new File([content], name, { type });
const bytes = (...values) => new Uint8Array(values);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('kindOf', () => {
  it.each([
    ['Plan.DOCX', '', 'word'], ['plan.xlsx', '', 'excel'], ['plan.csv', 'application/vnd.ms-excel', 'text'],
    ['notes.md', '', 'text'], ['ticket.pdf', '', 'pdf'], ['photo.HEIC', '', 'picture'], ['blob', 'image/png', 'picture'],
    ['ticket', 'application/pdf', 'pdf'], ['old.doc', 'application/msword', null], ['old.xls', 'application/vnd.ms-excel', null],
    ['clip.mp4', 'video/mp4', null],
  ])('%s %s: %s', (name, type, kind) => expect(kindOf(file(name, 'x', type))).toBe(kind));
});

describe('openFile', () => {
  it.each([
    ['old.doc', 'Trippy cannot read "old.doc". Open it in Word and save it as a .docx file.'],
    ['old.xls', 'Trippy cannot read "old.xls". Open it in Excel and save it as an .xlsx file.'],
    ['clip.mp4', 'Trippy cannot read "clip.mp4". Use a picture, a PDF, a Word file (.docx) or an Excel file (.xlsx).'],
  ])('refuses %s in plain words', (name, words) => expect(openFile(file(name))).rejects.toThrow(words));

  it('refuses an empty file, a text of nothing, and a PDF over the server\'s limit', async () => {
    await expect(openFile(file('a.pdf', ''))).rejects.toThrow('"a.pdf" is empty.');
    await expect(openFile(file('a.txt', ' \n '))).rejects.toThrow('"a.txt" has no words in it.');
    const large = file('a.pdf');
    Object.defineProperty(large, 'size', { value: 10 * 1024 * 1024 + 1 });
    await expect(openFile(large)).rejects.toThrow('"a.pdf" is too large. Trippy takes PDFs up to 10 MB.');
  });

  it('sends a PDF as it is', async () => {
    expect((await openFile(file('a.pdf', 'hello'))).input).toEqual({ kind: 'pdf', mediaType: 'application/pdf', filename: 'a.pdf', content: btoa('hello') });
  });

  it('names a picture for what it now is', async () => {
    openPicture.mockResolvedValue({ blob: new Blob(['jpg']), mediaType: 'image/jpeg', extension: 'jpg' });
    expect((await openFile(file('IMG_1.HEIC'))).input).toEqual({ kind: 'image', mediaType: 'image/jpeg', filename: 'IMG_1.jpg', content: btoa('jpg') });
    expect((await openFile(file('image.png'), { name: 'Screenshot 2' })).input.filename).toBe('Screenshot 2.jpg');
    expect(openPicture).toHaveBeenLastCalledWith(expect.anything(), { name: 'Screenshot 2', maxBytes: 2.5 * 1024 * 1024, maxSide: 8000 });
  });

  it('keeps only pictures and PDFs with a booking, and a picture in full quality', async () => {
    await expect(openFile(file('a.docx'), { forBooking: true })).rejects.toThrow('"a.docx" cannot be kept with a booking. Use a picture or a PDF.');
    openPicture.mockResolvedValue({ blob: new Blob(['png']), mediaType: 'image/png', extension: 'png' });
    await openFile(file('a.png'), { forBooking: true });
    expect(openPicture).toHaveBeenCalledWith(expect.anything(), { name: 'a.png', maxBytes: 5 * 1024 * 1024 });
  });

  it.each([
    ['UTF-8', new TextEncoder().encode('Málaga')],
    ['UTF-8 with a mark', bytes(0xef, 0xbb, 0xbf, ...new TextEncoder().encode('Málaga'))],
    ['UTF-16', bytes(0xff, 0xfe, 0x4d, 0, 0xe1, 0, 0x6c, 0, 0x61, 0, 0x67, 0, 0x61, 0)],
    ['an older Windows file', bytes(0x4d, 0xe1, 0x6c, 0x61, 0x67, 0x61)],
  ])('reads a text file saved as %s', async (_name, content) => {
    expect((await openFile(file('a.txt', content))).input).toMatchObject({ kind: 'text', mediaType: 'text/plain', content: 'Málaga' });
  });

  it('says what was found in an Excel file and what was left out', async () => {
    excelToText.mockResolvedValue({ text: '# Plan', sheets: 2, rows: 31, hidden: 1, pictures: 0 });
    const { input, note } = await openFile(file('plan.xlsx'));
    expect(note).toBe('2 sheets, 31 rows. 1 hidden sheet left out');
    expect(input).toEqual({ kind: 'text', mediaType: 'text/plain', filename: 'plan.xlsx', content: '# Plan' });
  });

  it('says the pictures in a Word file, and refuses one that holds nothing else', async () => {
    wordToText.mockResolvedValue({ text: 'Day 1', pictures: 3 });
    expect((await openFile(file('plan.docx'))).note).toBe('3 pictures inside are not read');
    wordToText.mockResolvedValue({ text: '', pictures: 1 });
    await expect(openFile(file('plan.docx'))).rejects.toThrow('"plan.docx" holds only pictures. Add the pictures themselves.');
  });

  it('says a file that does not open', async () => {
    wordToText.mockRejectedValue(new Error('not a zip'));
    await expect(openFile(file('plan.docx'))).rejects.toThrow('"plan.docx" could not be opened. If it has a password, save a copy without one.');
    expect(console.error).toHaveBeenCalled();
  });
});

describe('textInput', () => {
  it('holds the server\'s limit in bytes, not letters', () => {
    expect(textInput('a'.repeat(100 * 1024)).content).toHaveLength(100 * 1024);
    expect(() => textInput('都'.repeat(40 * 1024))).toThrow('That text is too long to read in one go.');
    expect(() => textInput('a'.repeat(100 * 1024 + 1), { name: 'plan.docx' })).toThrow('"plan.docx" is too long');
  });
  it('counts a text by what it takes in the request', () => {
    expect(requestSize(textInput('都\n'))).toBe(7); // three bytes, two for the line's escape, two quotes
  });
});
