// @vitest-environment jsdom
// What New Trip and Import hold, and how it gets there (D-47-22, D-47-25, D-47-26, D-47-27, Plan 47).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { useCaptureInputs } from './useCaptureInputs.js';
import { CaptureError } from '../utils/captureError.js';
import { REQUEST_BYTES, openFile } from '../utils/captureFile.js';

vi.mock('../utils/captureFile.js', async (importOriginal) => ({ ...(await importOriginal()), openFile: vi.fn() }));

const FULL = 'That is four already. Read these first, or take one out.';
const shot = (name = 'image.png') => new File(['x'], name, { type: 'image/png' });
const opened = (_file, { name }) => Promise.resolve({
  input: { kind: 'image', mediaType: 'image/png', filename: `${name}.png`, content: 'AA' }, note: '', picture: new Blob(['x']),
});
const event = (type, props, target = document.body) => {
  const e = Object.assign(new Event(type, { bubbles: true, cancelable: true }), props);
  target.dispatchEvent(e);
  return e;
};
const paste = (words, files = [], target) => event('paste', { clipboardData: { getData: () => words, files } }, target);
const carrying = (files) => ({ dataTransfer: { types: ['Files'], files, dropEffect: '' } });
const settle = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });

let hook;
const now = () => hook.result.current;
const names = () => now().items.map((item) => item.name);
const start = (props = {}) => {
  hook = renderHook((p) => useCaptureInputs(p), { initialProps: { open: true, accepting: true, ...props } });
};

beforeEach(() => {
  openFile.mockReset().mockImplementation(opened);
  URL.createObjectURL = vi.fn(() => 'blob:picture');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  cleanup();
  delete navigator.clipboard;
  vi.restoreAllMocks();
});

describe('a paste', () => {
  it('takes a screenshot from anywhere on the sheet, and numbers it', async () => {
    start();
    let first;
    act(() => { first = paste('', [shot()]); paste('', [shot()]); });
    expect(first.defaultPrevented).toBe(true);
    expect(now().items.map((item) => item.opening)).toEqual([true, true]);
    expect(now().ready).toBe(false);
    await settle();
    expect(names()).toEqual(['Screenshot 1', 'Screenshot 2']);
    expect(now().items[0]).toMatchObject({ label: 'PICTURE', picture: 'blob:picture', opening: false });
    expect(now().ready).toBe(true);
    expect(now().inputs().map((input) => input.filename)).toEqual(['Screenshot 1.png', 'Screenshot 2.png']);
  });

  it('does not give a number again after one is taken out', async () => {
    start();
    act(() => { paste('', [shot(), shot()]); });
    await settle();
    act(() => now().remove(now().items[0].id));
    act(() => { paste('', [shot()]); });
    await settle();
    expect(names()).toEqual(['Screenshot 2', 'Screenshot 3']);
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
  });

  it('puts words into the text, and leaves words pasted in a field to the browser', () => {
    start();
    const { container } = render(<textarea />);
    act(() => { paste('Day 1', [shot()]); });
    expect(now().text).toBe('Day 1');
    expect(now().items).toEqual([]);
    act(() => { paste('Day 2'); });
    expect(now().text).toBe('Day 1\nDay 2');
    let native;
    act(() => { native = paste('Day 3', [], container.firstChild); });
    expect(native.defaultPrevented).toBe(false);
    expect(now().text).toBe('Day 1\nDay 2');
  });

  it('keeps the name of a file copied on a computer', async () => {
    start();
    act(() => { paste('hotel.png', [shot('hotel.png')]); });
    await settle();
    expect(names()).toEqual(['hotel.png']);
  });

  it('takes nothing while reading, or closed', () => {
    start({ accepting: false });
    act(() => { expect(paste('Day 1', [shot()]).defaultPrevented).toBe(false); });
    hook.rerender({ open: false, accepting: true });
    act(() => { paste('Day 1'); });
    expect(now()).toMatchObject({ items: [], text: '' });
  });
});

describe('a drop', () => {
  it('takes files anywhere on the sheet and shows that it will', async () => {
    start();
    act(() => { event('dragenter', carrying([])); event('dragenter', carrying([])); event('dragleave', carrying([])); });
    expect(now().over).toBe(true);
    const dropped = carrying([shot('image.png')]);
    let e;
    act(() => { event('dragover', dropped); e = event('drop', dropped); });
    await settle();
    expect(e.defaultPrevented).toBe(true);
    expect(dropped.dataTransfer.dropEffect).toBe('copy');
    expect(now().over).toBe(false);
    expect(names()).toEqual(['image.png']); // a dropped file has a name of its own
  });

  it('still catches a file while reading, or the browser would open it over Trippy (F-47-40)', () => {
    start({ accepting: false });
    const dropped = carrying([shot()]);
    act(() => { event('dragenter', dropped); });
    expect(now().over).toBe(false);
    let e;
    act(() => { event('dragover', dropped); e = event('drop', dropped); });
    expect(dropped.dataTransfer.dropEffect).toBe('none');
    expect(e.defaultPrevented).toBe(true);
    expect(now().items).toEqual([]);
  });

  it('leaves dragged words alone', () => {
    start();
    let e;
    act(() => { e = event('drop', { dataTransfer: { types: ['text/plain'], files: [] } }); });
    expect(e.defaultPrevented).toBe(false);
  });
});

describe('four things in all (D-47-25)', () => {
  it('keeps the first four and says so, also when two pastes come at once', async () => {
    start();
    act(() => { paste('', [shot(), shot(), shot()]); paste('', [shot(), shot()]); });
    await settle();
    expect(names()).toHaveLength(4);
    expect(now().full).toBe(true);
    expect(now().says).toEqual([{ text: FULL, bad: false }]);
  });

  it('counts the text as one, typed or pasted, and lets it grow', async () => {
    start();
    act(() => { now().changeText('a'); });
    act(() => { paste('', [shot(), shot(), shot(), shot()]); });
    await settle();
    expect(now().items).toHaveLength(3);
    act(() => { now().changeText('a plan'); });
    expect(now().text).toBe('a plan');
    act(() => { now().changeText(''); });
    act(() => { paste('', [shot()]); });
    await settle();
    act(() => { now().changeText('b'); });
    expect(now().text).toBe('');
    expect(now().says).toEqual([{ text: FULL, bad: false }]);
  });
});

describe('what cannot be taken', () => {
  it('says it and keeps the rest', async () => {
    start();
    openFile.mockImplementation((file, options) => (file.name === 'bad.pdf'
      ? Promise.reject(new CaptureError('"bad.pdf" is empty.')) : opened(file, options)));
    act(() => { now().addFiles([shot('a.png'), new File(['x'], 'old.doc'), new File([''], 'bad.pdf'), shot('b.png')]); });
    await settle();
    expect(names()).toEqual(['a.png', 'b.png']);
    expect(now().says).toEqual([
      { text: 'Trippy cannot read "old.doc". Open it in Word and save it as a .docx file.', bad: true },
      { text: '"bad.pdf" is empty.', bad: true },
    ]);
    act(() => { now().remove(now().items[0].id); });
    expect(now().says).toEqual([]);
  });

  it('refuses what does not fit in one request with the rest', async () => {
    start();
    openFile.mockResolvedValue({ input: { kind: 'pdf', content: 'A'.repeat(REQUEST_BYTES / 2 + 1) }, note: '', picture: null });
    act(() => { now().addFiles([shot('a.pdf'), shot('b.pdf')]); });
    await settle();
    expect(names()).toEqual(['a.pdf']);
    expect(now().says[0].text).toBe('"b.pdf" is too large to read together with the rest. Read these first, or add it on its own.');
  });

  it('says a text that is too long only when it is sent, and keeps it', () => {
    start();
    act(() => { now().changeText('a'.repeat(100 * 1024 + 1)); });
    let inputs;
    act(() => { inputs = now().inputs(); });
    expect(inputs).toBeNull();
    expect(now().says[0].text).toMatch(/^That text is too long/);
    expect(now().text).toHaveLength(100 * 1024 + 1);
  });
});

describe('while a file is opened', () => {
  it('forgets one that is taken out, or left behind by a reset', async () => {
    const finish = [];
    openFile.mockImplementation((file, options) => new Promise((resolve) => { finish.push(() => resolve(opened(file, options))); }));
    start();
    act(() => { now().addFiles([shot('a.png'), shot('b.png')]); });
    await settle();
    expect(openFile).toHaveBeenCalledTimes(1); // one after the other
    act(() => now().remove(now().items[0].id));
    finish[0]();
    await settle();
    expect(names()).toEqual(['b.png']);
    act(() => now().reset());
    finish[1]();
    await settle();
    expect(now().items).toEqual([]);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
});

describe('the Paste button (D-47-27)', () => {
  const press = () => act(async () => { await now().pasteFromClipboard(); });
  it('takes a picture, says an empty clipboard, and says a refused one', async () => {
    start();
    navigator.clipboard = { read: async () => [{ types: ['image/png'], getType: async () => new Blob(['x'], { type: 'image/png' }) }] };
    await press();
    await settle();
    expect(names()).toEqual(['Screenshot 1']);
    navigator.clipboard.read = async () => [];
    await press();
    expect(now().says).toEqual([{ text: 'There is nothing to paste yet. Copy a text or a screenshot first.', bad: false }]);
    navigator.clipboard.read = async () => { throw Object.assign(new Error('no'), { name: 'NotAllowedError' }); };
    await press();
    expect(now().says[0].text).toMatch(/^Trippy was not allowed to paste\./);
    expect(names()).toEqual(['Screenshot 1']);
  });
});
