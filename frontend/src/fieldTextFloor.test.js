// A field's text is never under 16px (docs/guide/design.md, Mobile-First). iOS zooms the
// page into a focused input, textarea or select whose text is smaller, and does not zoom
// back out. This reads the source, because the size a field gets is decided by its inline
// style, its Tailwind classes and index.css together, and none of them can be checked by
// rendering in this test environment.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('.', import.meta.url));
const FLOOR_PX = 16;
// Fields that never take typed text, so iOS never zooms into them.
const NON_TEXT_TYPES = new Set(['checkbox', 'radio', 'file', 'hidden', 'range', 'color']);
// Tailwind's named sizes, in px.
const TAILWIND_SIZES = { 'text-xs': 12, 'text-sm': 14, 'text-base': 16, 'text-lg': 18, 'text-xl': 20 };

function sourceFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.jsx$/.test(name) && !/\.test\.jsx$/.test(name) ? [path] : [];
  });
}

// The opening tag from `start` to its closing `>`, skipping `>` inside JSX expressions
// (`=>`, comparisons) and inside quoted strings.
function openingTag(text, start) {
  let depth = 0;
  let quote = null;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === quote && text[i - 1] !== '\\') quote = null;
    } else if (ch === '"' || ch === "'" || (ch === '`' && depth > 0)) {
      quote = ch;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
    } else if (ch === '>' && depth === 0) {
      return text.slice(start, i + 1);
    }
  }
  throw new Error(`Unclosed tag at ${start}`);
}

function toPx(value, unit) {
  const n = Number(value);
  return unit === 'rem' ? n * 16 : n;
}

// Every size a tag states: inline fontSize values (each branch of a ternary) and
// Tailwind text-size classes.
function statedSizes(tag) {
  const sizes = [];
  for (const [, expr] of tag.matchAll(/fontSize:\s*([^,}\n]+)/g)) {
    for (const [, value, unit] of expr.matchAll(/(\d+(?:\.\d+)?)(px|rem)?/g)) sizes.push(toPx(value, unit));
  }
  for (const [, value] of tag.matchAll(/\btext-\[(\d+(?:\.\d+)?)px\]/g)) sizes.push(Number(value));
  for (const [cls, px] of Object.entries(TAILWIND_SIZES)) {
    if (new RegExp(`(^|[\\s"'\`])${cls}($|[\\s"'\`])`).test(tag)) sizes.push(px);
  }
  return sizes;
}

function cssRules(css) {
  const uncommented = css.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...uncommented.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
    selector: selector.trim(),
    body,
  }));
}

const FIELD_ELEMENT = /(^|[\s>+~,(])(input|textarea|select)(?=$|[\s.:[#>+~,)])/;

function fieldsIn(file) {
  const text = readFileSync(file, 'utf8');
  return [...text.matchAll(/<(input|textarea|select)\b/g)].map((match) => {
    const tag = openingTag(text, match.index);
    const line = text.slice(0, match.index).split('\n').length;
    return { where: `${relative(SRC, file)}:${line}`, tag };
  }).filter(({ tag }) => {
    const type = tag.match(/\btype="([a-z-]+)"/)?.[1];
    return !NON_TEXT_TYPES.has(type);
  });
}

describe('field text floor', () => {
  const files = sourceFiles(SRC);
  const fields = files.flatMap(fieldsIn);
  const css = readFileSync(join(SRC, 'index.css'), 'utf8');
  const rules = cssRules(css);

  it('finds the fields it guards', () => {
    expect(fields.length).toBeGreaterThan(40);
  });

  it('states no size under 16px on any field', () => {
    const small = fields
      .map(({ where, tag }) => ({ where, sizes: statedSizes(tag).filter((px) => px < FLOOR_PX) }))
      .filter(({ sizes }) => sizes.length > 0);
    expect(small).toEqual([]);
  });

  it('gives no field class a size under 16px in index.css', () => {
    const classes = new Set(fields.flatMap(({ tag }) => {
      const names = tag.match(/className=(?:"([^"]*)"|\{`([^`]*)`\})/);
      return (names?.[1] ?? names?.[2] ?? '').split(/\s+/).filter((c) => /^[a-z][\w-]*$/.test(c));
    }));
    classes.add('modal-input'); // set through the booking form's field helpers
    const small = rules
      .filter(({ selector }) => selector.split(',').some((part) => (
        FIELD_ELEMENT.test(part) || [...classes].some((c) => new RegExp(`\\.${c}(?![\\w-])`).test(part))
      )))
      .map(({ selector, body }) => {
        const m = body.match(/font-size:\s*(\d+(?:\.\d+)?)(px|rem)/);
        return m ? { selector, px: toPx(m[1], m[2]) } : null;
      })
      .filter((rule) => rule && rule.px < FLOOR_PX);
    expect(small).toEqual([]);
  });

  it('sets the 16px floor for a field with no size of its own', () => {
    const floor = rules.some(({ selector, body }) => selector.replace(/\s+/g, '') === 'input,textarea,select'
      && /font-size:\s*16px/.test(body));
    expect(floor).toBe(true);
  });
});
