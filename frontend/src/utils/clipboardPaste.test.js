// @vitest-environment jsdom
// D-47-22 and D-47-27 (Plan 47): what a paste brings.
import { afterEach, describe, expect, it } from 'vitest';
import { canReadClipboard, isPastedPicture, readClipboard, takeFromPaste } from './clipboardPaste.js';

const png = (name = 'image.png') => new File(['x'], name, { type: 'image/png' });
const paste = (words, files = []) => ({ getData: (type) => (type === 'text/plain' ? words : ''), files });

describe('takeFromPaste', () => {
  it('takes a screenshot', () => {
    const shot = png();
    expect(takeFromPaste(paste('', [shot]))).toEqual({ files: [shot] });
  });

  it('takes the words when Excel or Word adds a picture of them', () => {
    expect(takeFromPaste(paste('Day 1\tNyhavn\r\nDay 2\tTivoli', [png()]))).toEqual({ words: 'Day 1\tNyhavn\r\nDay 2\tTivoli' });
  });

  it('takes the files when the words are only their names or addresses', () => {
    const files = [png('one.png'), png('two.png')];
    expect(takeFromPaste(paste('one.png\ntwo.png', files))).toEqual({ files });
    expect(takeFromPaste(paste('C:\\trip\\one.png\r\n/home/me/two.png', files))).toEqual({ files });
    expect(takeFromPaste(paste('one.png\nand a word', files)).words).toContain('and a word');
  });

  it('is nothing when there is nothing', () => expect(takeFromPaste(paste('  '))).toBeNull());
});

describe('isPastedPicture', () => {
  it.each([['image.png', true], ['IMAGE.JPG', true], ['', true], ['plan.png', false], ['image.pdf', false]])('%s: %s', (name, is) => {
    expect(isPastedPicture({ name })).toBe(is);
  });
});

describe('readClipboard', () => {
  const holds = (...items) => {
    navigator.clipboard = {
      read: async () => items.map((kinds) => ({
        types: Object.keys(kinds), getType: async (type) => ({ type, text: async () => kinds[type], arrayBuffer: async () => new ArrayBuffer(1) }),
      })),
    };
  };
  afterEach(() => { delete navigator.clipboard; });

  it('is offered only where the browser can read', () => {
    expect(canReadClipboard()).toBe(false);
    holds();
    expect(canReadClipboard()).toBe(true);
  });

  it('takes words before a picture', async () => {
    holds({ 'image/png': 'x', 'text/plain': ' Day 1 ' });
    expect(await readClipboard()).toEqual({ words: 'Day 1' });
  });

  it('takes a picture alone, or beside empty words', async () => {
    holds({ 'text/plain': ' ', 'image/png': 'x' });
    const { files } = await readClipboard();
    expect(files.map((file) => [file.name, file.type])).toEqual([['image.png', 'image/png']]);
  });

  it('is nothing for an empty clipboard', async () => {
    holds();
    expect(await readClipboard()).toBeNull();
  });
});
