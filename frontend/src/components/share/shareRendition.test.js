import { describe, expect, it } from 'vitest';
import { shareRenditionUrl } from './shareRendition.js';

const BASE = 'https://images.unsplash.com/photo-1582581388879-65cdb825ec67';
const STORED = `${BASE}?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w5MzMzNjJ8MHwxfHNlYXJjaHwyfHxCdWNraW5naGFt&ixlib=rb-4.1.0&q=80&w=1080`;

describe('shareRenditionUrl', () => {
  it('changes only w, keeping ixid and every other parameter in order', () => {
    expect(shareRenditionUrl(STORED)).toBe(STORED.replace('&w=1080', '&w=750'));
  });

  it('changes w when it is not the last parameter', () => {
    const url = `${BASE}?w=1080&q=80&ixid=abc`;
    expect(shareRenditionUrl(url)).toBe(`${BASE}?w=750&q=80&ixid=abc`);
  });

  it('adds w=750 when absent', () => {
    expect(shareRenditionUrl(`${BASE}?ixid=abc&q=80`)).toBe(`${BASE}?ixid=abc&q=80&w=750`);
    expect(shareRenditionUrl(BASE)).toBe(`${BASE}?w=750`);
  });

  it('leaves any other URL, and null, unchanged', () => {
    expect(shareRenditionUrl('https://example.com/a.jpg?w=1080')).toBe('https://example.com/a.jpg?w=1080');
    expect(shareRenditionUrl('not a url')).toBe('not a url');
    expect(shareRenditionUrl(null)).toBeNull();
    expect(shareRenditionUrl(undefined)).toBeNull();
  });
});
