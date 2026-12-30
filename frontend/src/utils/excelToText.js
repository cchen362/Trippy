import { strFromU8, unzipSync } from 'fflate';
import readWorkbook from 'read-excel-file/universal-single-thread';
import { rowLine } from './tableText.js';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const two = (n) => String(n).padStart(2, '0');

// A cell's own clock, never the computer's: the workbook reader gives every date and time as if it were UTC. A cell that
// holds only a time counts from the calendar's day zero, which is 1899 or, in files from old Macs, 1904.
export function dateWords(date) {
  const at = Math.round(date.getTime() / MINUTE) * MINUTE;
  for (const zero of [Date.UTC(1904, 0, 1), Date.UTC(1899, 11, 31)]) {
    // Up to 100 hours: a length of time such as 26:30 is no date either.
    if (at >= zero && at < zero + 100 * 60 * MINUTE) {
      const minutes = (at - zero) / MINUTE;
      return `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
    }
  }
  const d = new Date(at);
  const day = `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  return at % DAY === 0 ? day : `${day}, ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
}

function cellText(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return dateWords(value);
  // A sum such as 0.1 + 0.2 is stored with more digits than Excel shows.
  if (typeof value === 'number') return String(Number(value.toPrecision(15)));
  return String(value);
}

// The reader returns hidden sheets like any other, in the workbook's own order, so their state is read beside it.
function lookInside(bytes) {
  let pictures = 0;
  const { 'xl/workbook.xml': workbook } = unzipSync(bytes, {
    filter: ({ name }) => {
      if (name.startsWith('xl/media/')) pictures += 1;
      return name === 'xl/workbook.xml';
    },
  });
  const xml = new DOMParser().parseFromString(strFromU8(workbook), 'application/xml');
  const sheets = Array.from(xml.getElementsByTagNameNS('*', 'sheet')).filter((sheet) => sheet.getAttribute('name'));
  return { pictures, isHidden: sheets.map((sheet) => ['hidden', 'veryHidden'].includes(sheet.getAttribute('state'))) };
}

/**
 * The words of an Excel file: each visible sheet under its name, one line per row, columns kept apart.
 * Returns { text, sheets, rows, hidden, pictures }; sheets and rows count what is in the text, hidden the sheets left out.
 */
export async function excelToText(buffer) {
  const { pictures, isHidden } = lookInside(new Uint8Array(buffer));
  const workbook = await readWorkbook(buffer);
  if (workbook.length !== isHidden.length) throw new Error(`${workbook.length} sheets read, ${isHidden.length} listed`);
  const parts = [];
  let rows = 0;
  workbook.forEach(({ sheet, data }, index) => {
    if (isHidden[index]) return;
    const lines = data.map((row) => rowLine(row.map(cellText)));
    const filled = lines.filter(Boolean).length;
    if (!filled) return;
    rows += filled;
    parts.push(`# ${sheet}\n${lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()}`);
  });
  return { text: parts.join('\n\n'), sheets: parts.length, rows, hidden: isHidden.filter(Boolean).length, pictures };
}
