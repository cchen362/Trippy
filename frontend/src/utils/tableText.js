// One row of a table as one line, its columns kept apart: an empty cell keeps its place, so that what stands under a
// day's name stays under it. A cell of several lines, or with the column mark in it, cannot break that.
export function rowLine(cells) {
  const texts = cells.map((cell) => cell.replace(/\|/g, '/').split(/\s*\n\s*/).filter(Boolean).join(' / ').replace(/\s+/g, ' ').trim());
  while (texts.length && !texts[texts.length - 1]) texts.pop();
  return texts.join(' | ').trim();
}
