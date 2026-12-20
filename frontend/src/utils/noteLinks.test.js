import { describe, expect, it } from 'vitest';
import { tokenizeNote } from './noteLinks.js';

const join = (segments) => segments.map((s) => s.value).join('');
const links = (segments) => segments.filter((s) => s.type === 'link').map((s) => s.href);

function check(input) {
  const segments = tokenizeNote(input);
  expect(join(segments)).toBe(input);
  return segments;
}

describe('tokenizeNote', () => {
  it('returns [] for empty or null input', () => {
    expect(tokenizeNote('')).toEqual([]);
    expect(tokenizeNote(null)).toEqual([]);
    expect(tokenizeNote(undefined)).toEqual([]);
  });

  it('keeps plain text as one text segment', () => {
    expect(check('Golden hour from the bridge.')).toEqual([
      { type: 'text', value: 'Golden hour from the bridge.' },
    ]);
  });

  it('links multiple URLs in order', () => {
    const s = check('A https://a.com/x and http://b.org/y end');
    expect(links(s)).toEqual(['https://a.com/x', 'http://b.org/y']);
    expect(s.map((x) => x.type)).toEqual(['text', 'link', 'text', 'link', 'text']);
  });

  it.each([
    ['https://a.com/x.', '.'],
    ['https://a.com/x,', ','],
    ['https://a.com/x)', ')'],
    ['https://a.com/x!', '!'],
    ['https://a.com/x;', ';'],
    ['https://a.com/x?', '?'],
    ['https://a.com/x**', '**'],
  ])('peels trailing punctuation off %s', (input, tail) => {
    const s = check(`go ${input} now`);
    expect(links(s)).toEqual(['https://a.com/x']);
    expect(s[2].value.startsWith(tail)).toBe(true);
  });

  it('handles a URL at the start and at the end', () => {
    expect(links(check('https://a.com/x then text'))).toEqual(['https://a.com/x']);
    expect(links(check('text then https://a.com/x'))).toEqual(['https://a.com/x']);
    expect(check('https://a.com/x')).toEqual([
      { type: 'link', value: 'https://a.com/x', href: 'https://a.com/x' },
    ]);
  });

  it('excludes the parentheses around a parenthesised URL', () => {
    const s = check('(see https://x.com/a).');
    expect(links(s)).toEqual(['https://x.com/a']);
    expect(s[s.length - 1].value).toBe(').');
  });

  it('keeps the closing paren of a Wikipedia-style URL', () => {
    const s = check('Read https://en.wikipedia.org/wiki/Foo_(bar).');
    expect(links(s)).toEqual(['https://en.wikipedia.org/wiki/Foo_(bar)']);
    expect(check('(https://en.wikipedia.org/wiki/Foo_(bar))').length).toBe(3);
    expect(links(check('(https://en.wikipedia.org/wiki/Foo_(bar))'))).toEqual([
      'https://en.wikipedia.org/wiki/Foo_(bar)',
    ]);
  });

  it('is case-insensitive on the scheme', () => {
    expect(links(check('HTTPS://A.com/x'))).toEqual(['HTTPS://A.com/x']);
  });

  it('treats a bare scheme as text', () => {
    expect(check('see https:// here')).toEqual([{ type: 'text', value: 'see https:// here' }]);
    expect(check('https://.')).toEqual([{ type: 'text', value: 'https://.' }]);
  });

  it('never turns markup-looking text into anything but text and bare links', () => {
    const script = check('<script>alert(1)</script>');
    expect(script).toEqual([{ type: 'text', value: '<script>alert(1)</script>' }]);

    const anchor = check('<a href="https://x.com">x</a>');
    expect(links(anchor)).toEqual(['https://x.com']);
    expect(anchor[0].value).toBe('<a href="');
    expect(anchor[2].value).toBe('">x</a>');

    const md = check('[label](https://x.com)');
    expect(links(md)).toEqual(['https://x.com']);
    expect(md[0]).toEqual({ type: 'text', value: '[label](' });
    expect(md[2]).toEqual({ type: 'text', value: ')' });
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html,<b>x</b>',
    'mailto:a@b.c',
    'ftp://x.com/file',
    'www.example.com',
  ])('never links %s', (input) => {
    const s = check(input);
    expect(links(s)).toEqual([]);
    expect(s.every((x) => x.type === 'text')).toBe(true);
  });

  it('does not link a javascript: URL smuggled after a scheme-looking prefix', () => {
    expect(links(check('xhttps://a.com'))).toEqual(['https://a.com']);
    expect(links(check('javascript:alert(1)//https://a.com'))).toEqual(['https://a.com']);
  });

  it('handles multi-line input with LF and CRLF', () => {
    const lf = check('Walk:\nhttps://a.com/1\nhttps://b.com/2\nDone');
    expect(links(lf)).toEqual(['https://a.com/1', 'https://b.com/2']);
    const crlf = check('Walk:\r\nhttps://a.com/1\r\nhttps://b.com/2\r\nDone');
    expect(links(crlf)).toEqual(['https://a.com/1', 'https://b.com/2']);
    expect(crlf.some((x) => x.type === 'text' && x.value.includes('\r\n'))).toBe(true);
  });
});
