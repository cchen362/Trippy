import { CaptureError } from './captureError.js';
import { MAX_READ_SIDE, openPicture } from './pictureFile.js';

const MB = 1024 * 1024;
const PDF_BYTES = 10 * MB;
const TEXT_BYTES = 100 * 1024; // the server's limit for one text
const PICTURE_BYTES = 2.5 * MB; // four pictures of this size always fit in one request
const DOCUMENT_PICTURE_BYTES = 5 * MB; // the server's limit; a booking's document is sent on its own, so it keeps its quality
// The server takes 16 MB a request. The rest is room for the pasted text and the request's own wrapping.
export const REQUEST_BYTES = 16 * MB - 256 * 1024;

const WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const EXCEL = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PICTURE_ENDING = /\.(png|jpe?g|webp|gif|bmp|tiff?|avif|hei[cf])$/i;

export const ACCEPT = `image/*,application/pdf,.pdf,.docx,.xlsx,.txt,.md,.csv,text/plain,text/csv,${WORD},${EXCEL}`;
export const DOCUMENT_ACCEPT = 'image/*,application/pdf';

// What a file is: by its name's ending first, because a computer without Office may report no type for a Word file, and
// one with Excel reports a .csv as an old Excel file.
export function kindOf(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.docx')) return 'word';
  if (name.endsWith('.xlsx')) return 'excel';
  if (/\.(txt|md|csv)$/.test(name)) return 'text';
  if (name.endsWith('.pdf')) return 'pdf';
  if (PICTURE_ENDING.test(name) || file.type.startsWith('image/')) return 'picture';
  return { [WORD]: 'word', [EXCEL]: 'excel', 'application/pdf': 'pdf', 'text/plain': 'text' }[file.type] ?? null;
}

export function refusal(file) {
  const name = `"${file.name}"`;
  if (/\.doc$/i.test(file.name)) return `Trippy cannot read ${name}. Open it in Word and save it as a .docx file.`;
  if (/\.xls$/i.test(file.name)) return `Trippy cannot read ${name}. Open it in Excel and save it as an .xlsx file.`;
  return `Trippy cannot read ${name}. Use a picture, a PDF, a Word file (.docx) or an Excel file (.xlsx).`;
}

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const notRead = (pictures) => `${count(pictures, 'picture')} inside ${pictures === 1 ? 'is' : 'are'} not read`;
const sizeOf = (text) => new Blob([text]).size;

function base64Of(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.readAsDataURL(blob);
  });
}

// A text file saved by an older program is not UTF-8. Reading it as if it were would spoil every accent without a word.
function decodeText(buffer) {
  const [a, b] = new Uint8Array(buffer);
  if (a === 0xff && b === 0xfe) return new TextDecoder('utf-16le').decode(buffer);
  if (a === 0xfe && b === 0xff) return new TextDecoder('utf-16be').decode(buffer);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('windows-1252').decode(buffer);
  }
}

// Loaded only when such a file is added, and kept out of the service worker's list (vite.config.js).
const CONVERTERS = {
  word: () => import('./wordToText.js').then((m) => m.wordToText),
  excel: () => import('./excelToText.js').then((m) => m.excelToText),
};

async function convert(kind, file, name) {
  let toText;
  try {
    toText = await CONVERTERS[kind]();
  } catch (err) {
    console.error('[capture] converter not loaded:', err?.message || err);
    throw new CaptureError(`Trippy could not load what it needs to open "${name}". Check your connection and add it again.`);
  }
  try {
    return await toText(await file.arrayBuffer());
  } catch (err) {
    console.error('[capture] file not converted:', err?.message || err);
    throw new CaptureError(`"${name}" could not be opened. If it has a password, save a copy without one.`);
  }
}

async function textOf(kind, file, name) {
  if (kind === 'text') return { text: decodeText(await file.arrayBuffer()).trim(), note: '' };
  const { text, pictures, sheets, rows, hidden } = await convert(kind, file, name);
  const parts = [
    kind === 'excel' ? `${count(sheets, 'sheet')}, ${count(rows, 'row')}` : '',
    hidden ? `${count(hidden, 'hidden sheet')} left out` : '',
    pictures ? notRead(pictures) : '',
  ].filter(Boolean);
  if (!text && pictures) throw new CaptureError(`"${name}" holds only pictures. Add the pictures themselves.`);
  return { text, note: parts.join('. ') };
}

/** Pasted or converted words as an input; name says whose they are when they are too long. */
export function textInput(text, { name, filename } = {}) {
  if (sizeOf(text) > TEXT_BYTES) {
    throw new CaptureError(`${name ? `"${name}"` : 'That text'} is too long to read in one go. Paste only the part with your plan.`);
  }
  return { kind: 'text', mediaType: 'text/plain', ...(filename ? { filename } : {}), content: text };
}

// What an input takes up in the request.
export const requestSize = (input) => (input.kind === 'text' ? sizeOf(JSON.stringify(input.content)) : input.content.length);

/**
 * Opens a file for sending: { input, note, picture }. input is what the import routes take; a Word, Excel or text file
 * becomes a text (its words are all that is kept, D-47-26). note says what was found in it and what was left out; picture
 * is the blob to show. A refusal is a CaptureError. forBooking keeps the file as a booking's document: pictures and PDFs only.
 */
export async function openFile(file, { name = file.name, forBooking = false } = {}) {
  const kind = kindOf(file);
  if (forBooking && kind !== 'picture' && kind !== 'pdf') {
    throw new CaptureError(`"${name}" cannot be kept with a booking. Use a picture or a PDF.`);
  }
  if (!kind) throw new CaptureError(refusal(file));
  if (file.size === 0) throw new CaptureError(`"${name}" is empty.`);

  if (kind === 'picture') {
    const limits = forBooking ? { maxBytes: DOCUMENT_PICTURE_BYTES } : { maxBytes: PICTURE_BYTES, maxSide: MAX_READ_SIDE };
    const { blob, mediaType, extension } = await openPicture(file, { name, ...limits });
    // The stored name ends in what the picture now is.
    const filename = `${name.replace(PICTURE_ENDING, '')}.${extension}`;
    return { input: { kind: 'image', mediaType, filename, content: await base64Of(blob) }, note: '', picture: blob };
  }
  if (kind === 'pdf') {
    if (file.size > PDF_BYTES) throw new CaptureError(`"${name}" is too large. Trippy takes PDFs up to 10 MB.`);
    return { input: { kind: 'pdf', mediaType: 'application/pdf', filename: name, content: await base64Of(file) }, note: '', picture: null };
  }
  const { text, note } = await textOf(kind, file, name);
  if (!text) throw new CaptureError(`"${name}" has no words in it.`);
  return { input: textInput(text, { name, filename: name }), note, picture: null };
}
