// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_READ_SIDE, browserPictures, openPicture } from './pictureFile.js';

const HEADS = {
  png: [0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0],
  jpeg: [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0],
  webp: [...'RIFF0000WEBP'].map((c) => c.charCodeAt(0)),
  heic: [0, 0, 0, 24, ...[...'ftypheic'].map((c) => c.charCodeAt(0))],
};
const picture = (head, { name = 'a.png', type = '', size = 12 } = {}) => {
  const bytes = new Uint8Array(size);
  bytes.set(HEADS[head]);
  return new File([bytes], name, { type });
};
const limits = { name: 'Screenshot 1', maxBytes: 1000 };
const drawn = (size) => new Blob([new Uint8Array(size)], { type: 'image/jpeg' });
let done;

function opensAt(width, height) {
  browserPictures.open.mockResolvedValue({ image: {}, width, height, done });
}

beforeEach(() => {
  done = vi.fn();
  vi.spyOn(browserPictures, 'open');
  vi.spyOn(browserPictures, 'draw');
  opensAt(1200, 2600);
});
afterEach(() => vi.restoreAllMocks());

describe('openPicture', () => {
  it.each([['png', 'image/png', 'png'], ['jpeg', 'image/jpeg', 'jpg'], ['webp', 'image/webp', 'webp']])(
    'sends a %s as it is, by its own bytes and not its name', async (head, mediaType, extension) => {
      const opened = await openPicture(picture(head, { name: 'wrong.gif', type: 'image/gif' }), limits);
      expect(opened).toMatchObject({ mediaType, extension });
      expect(opened.blob.type).toBe(mediaType);
      expect(browserPictures.draw).not.toHaveBeenCalled();
      expect(done).toHaveBeenCalled();
    });

  it('redraws another kind as a JPEG of the same size in points', async () => {
    browserPictures.draw.mockResolvedValue(drawn(10));
    expect(await openPicture(picture('heic'), limits)).toMatchObject({ mediaType: 'image/jpeg', extension: 'jpg' });
    expect(browserPictures.draw.mock.calls).toEqual([[expect.anything(), 1200, 2600, 0.92]]);
  });

  it('lowers the quality, never the size, until a large one fits', async () => {
    browserPictures.draw.mockImplementation(async (_, __, ___, quality) => drawn(quality > 0.8 ? 5000 : 900));
    const { blob } = await openPicture(picture('png', { size: 4000 }), limits);
    expect(blob.size).toBe(900);
    expect(browserPictures.draw.mock.calls.map(([, width, height, quality]) => [width, height, quality]))
      .toEqual([[1200, 2600, 0.92], [1200, 2600, 0.85], [1200, 2600, 0.75]]);
  });

  it('draws it smaller only where the phone has no room for it', async () => {
    opensAt(6000, 8000);
    browserPictures.draw.mockImplementation(async (_, width) => (width === 6000 ? null : drawn(10)));
    await openPicture(picture('heic'), limits);
    const [, width, height] = browserPictures.draw.mock.calls.at(-1);
    expect(width * height).toBeLessThanOrEqual(16_000_000);
    expect(width / height).toBeCloseTo(0.75, 2);
  });

  it('says a picture that stays too large, one the browser cannot open, and one with no size', async () => {
    browserPictures.draw.mockResolvedValue(drawn(5000));
    await expect(openPicture(picture('heic'), { ...limits, maxBytes: 2.5 * 1024 * 1024 - 1 })).resolves.toBeTruthy();
    await expect(openPicture(picture('heic'), limits)).rejects.toThrow('"Screenshot 1" is too large.');
    opensAt(0, 0);
    await expect(openPicture(picture('png'), limits)).rejects.toThrow('Add a screenshot of it.');
    browserPictures.open.mockRejectedValue(new Error('no'));
    await expect(openPicture(picture('heic'), { ...limits, name: 'photo.heic' }))
      .rejects.toThrow('"photo.heic" cannot be opened here. Save it as a JPEG, or add a screenshot of it.');
  });

  it('refuses a side the reader cannot take, and says which way to cut it', async () => {
    opensAt(1200, MAX_READ_SIDE + 1);
    await expect(openPicture(picture('png'), { ...limits, maxSide: MAX_READ_SIDE })).rejects.toThrow('too tall to read. Add it in two or three parts.');
    opensAt(MAX_READ_SIDE + 1, 900);
    await expect(openPicture(picture('png'), { ...limits, maxSide: MAX_READ_SIDE })).rejects.toThrow('too wide to read');
    await expect(openPicture(picture('png'), limits)).resolves.toBeTruthy(); // a booking's document is only kept
    expect(done).toHaveBeenCalledTimes(3);
  });
});
