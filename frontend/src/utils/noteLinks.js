// Splits a stop note into plain-text and link segments. Only absolute
// http(s) URLs become links; everything else stays text, and the segments
// always concatenate back to the exact input. Pure and React-free — callers
// render the segments as React nodes, never as HTML.

const URL_RUN = /https?:\/\/[^\s<>"]+/gi;
const TRAILING = new Set(['.', ',', ';', ':', '!', '?', "'", '"', ')', ']', '}', '*']);

function count(text, char) {
  let n = 0;
  for (const c of text) if (c === char) n += 1;
  return n;
}

// Peels sentence punctuation off the end of a matched run. A closing ")" stays
// when the URL holds an unmatched "(" (Wikipedia-style paths).
function trimTrailing(run) {
  let end = run.length;
  while (end > 0 && TRAILING.has(run[end - 1])) {
    if (run[end - 1] === ')') {
      const head = run.slice(0, end);
      if (count(head, '(') >= count(head, ')')) break;
    }
    end -= 1;
  }
  return run.slice(0, end);
}

function isHttpUrl(value) {
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

function pushText(segments, value) {
  if (!value) return;
  const last = segments[segments.length - 1];
  if (last && last.type === 'text') last.value += value;
  else segments.push({ type: 'text', value });
}

export function tokenizeNote(text) {
  if (typeof text !== 'string' || text === '') return [];
  const segments = [];
  let cursor = 0;
  for (const match of text.matchAll(URL_RUN)) {
    const link = trimTrailing(match[0]);
    if (!isHttpUrl(link)) continue;
    pushText(segments, text.slice(cursor, match.index));
    segments.push({ type: 'link', value: link, href: link });
    cursor = match.index + link.length;
  }
  pushText(segments, text.slice(cursor));
  return segments;
}

// Rows for a note's edit box: one per line break plus a rough wrap estimate
// (about 38 characters per line in the card's serif at 375px), kept between
// 3 and 12 so a long note is editable without the box swallowing the card.
export function noteEditRows(value) {
  const text = value || '';
  const lines = text.split('\n').length + Math.ceil(text.length / 38);
  return Math.min(12, Math.max(3, lines));
}
