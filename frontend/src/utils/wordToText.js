import mammoth from 'mammoth';
import { rowLine } from './tableText.js';

const spaced = (text) => text.replace(/[^\S\n]+/g, ' ').replace(/ *\n */g, '\n').trim();

// The words of one run of text: a line break stays one, and what the writer struck out stays marked as struck out.
function inline(node) {
  if (node.nodeType === Node.TEXT_NODE) return node.data.replace(/\s+/g, ' ');
  if (node.nodeType !== Node.ELEMENT_NODE) return '';
  if (node.tagName === 'BR') return '\n';
  const text = Array.from(node.childNodes, inline).join('');
  return node.tagName === 'S' && text.trim() ? `~~${text.trim()}~~` : text;
}

const linesOf = (parent, depth) => Array.from(parent.childNodes).flatMap((node) => blockLines(node, depth));

function listLines(list, depth) {
  return Array.from(list.children).flatMap((item, index) => {
    const mark = list.tagName === 'OL' ? `${index + 1}. ` : '- ';
    const isList = (node) => node.tagName === 'UL' || node.tagName === 'OL';
    const nodes = Array.from(item.childNodes);
    const own = spaced(nodes.filter((node) => !isList(node)).map(inline).join('')).replace(/\n/g, ' / ');
    return [...(own ? [`${'  '.repeat(depth)}${mark}${own}`] : []), ...nodes.filter(isList).flatMap((node) => listLines(node, depth + 1))];
  });
}

// A merged cell is written once, and its other places are left empty, as in an Excel file.
function tableLines(table) {
  const taken = []; // for each column, how many more rows a cell from above reaches into
  return Array.from(table.rows).map((row) => {
    const cells = [];
    const skipTaken = () => { while (taken[cells.length] > 0) { taken[cells.length] -= 1; cells.push(''); } };
    for (const cell of row.cells) {
      skipTaken();
      const lines = linesOf(cell, 0).filter(Boolean).join('\n');
      for (let i = 0; i < cell.colSpan; i += 1) {
        taken[cells.length] = cell.rowSpan - 1;
        cells.push(i === 0 ? lines : '');
      }
    }
    skipTaken();
    return rowLine(cells);
  }).filter(Boolean);
}

function blockLines(node, depth = 0) {
  if (node.nodeType !== Node.ELEMENT_NODE) return [spaced(inline(node))];
  const heading = /^H([1-6])$/.exec(node.tagName);
  if (heading) return ['', `${'#'.repeat(Number(heading[1]))} ${spaced(inline(node)).replace(/\n/g, ' ')}`];
  if (node.tagName === 'UL' || node.tagName === 'OL') return listLines(node, depth);
  if (node.tagName === 'TABLE') return ['', ...tableLines(node), ''];
  return spaced(inline(node)).split('\n');
}

/**
 * The words of a Word file: headings, lists and tables as text. Pictures are counted, not read. Deleted text, headers and
 * footers are left out by mammoth. Returns { text, pictures }.
 */
export async function wordToText(buffer) {
  let pictures = 0;
  const { value: html } = await mammoth.convertToHtml({ arrayBuffer: buffer }, {
    convertImage: mammoth.images.imgElement(async () => { pictures += 1; return { src: '' }; }),
  });
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  const text = linesOf(body, 0).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return { text, pictures };
}
