import { CaptureError } from './captureError.js';

// The server and the reader take these three kinds. The kind is read from the file's first bytes, because a picture's
// name and reported type are often wrong (a WebP saved as .jpg), and the reader refuses a picture that is not what it says.
const READY = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

// The reader refuses a picture with a side longer than this.
export const MAX_READ_SIDE = 8000;
// Phones refuse to draw a picture with more points than this; one that is larger is drawn at the largest size they take.
const SAFE_AREA = 16_000_000;
const QUALITIES = [0.92, 0.85, 0.75, 0.6];

const megabytes = (bytes) => Math.round(bytes / (1024 * 1024));

function kindOfBytes(bytes) {
  const text = (from, to) => String.fromCharCode(...bytes.slice(from, to));
  if (bytes[0] === 0x89 && text(1, 4) === 'PNG') return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

// The two steps only a browser can do, kept apart so that the rules around them can be tested.
export const browserPictures = {
  // An <img> turns a photo the right way up by itself, and opens whatever this browser can open (HEIC in Safari only).
  open(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const image = new Image();
      image.onload = () => resolve({ image, width: image.naturalWidth, height: image.naturalHeight, done: () => URL.revokeObjectURL(url) });
      image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('the browser cannot open this picture')); };
      image.src = url;
    });
  },
  // A JPEG of the picture, or null where the browser has no room to draw it. It then draws nothing and says nothing,
  // so one point of the white ground is read back.
  async draw({ image }, width, height, quality) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.fillStyle = '#fff';
    context.fillRect(0, 0, width, height);
    if (context.getImageData(width - 1, height - 1, 1, 1).data[3] !== 255) return null;
    context.drawImage(image, 0, 0, width, height);
    return new Promise((resolve) => { canvas.toBlob(resolve, 'image/jpeg', quality); });
  },
};

async function redraw(picture, name, maxBytes) {
  const { width, height } = picture;
  const scale = Math.min(1, Math.sqrt(SAFE_AREA / (width * height)));
  const sizes = scale < 1 ? [1, scale] : [1];
  for (const size of sizes) {
    for (const quality of QUALITIES) {
      const blob = await browserPictures.draw(picture, Math.floor(width * size), Math.floor(height * size), quality);
      if (!blob) break; // no room at this size
      if (blob.size <= maxBytes) return blob;
    }
  }
  throw new CaptureError(`"${name}" is too large. Trippy takes pictures up to ${megabytes(maxBytes)} MB.`);
}

/**
 * A picture as Trippy can send it: { blob, mediaType, extension }. One that is not PNG, JPEG or WebP, or is over
 * maxBytes, is redrawn as a JPEG at the same size in points. maxSide refuses what the reader cannot take.
 */
export async function openPicture(file, { name, maxBytes, maxSide = Infinity }) {
  const mediaType = kindOfBytes(new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  let picture;
  try {
    picture = await browserPictures.open(file);
  } catch {
    throw new CaptureError(`"${name}" cannot be opened here. Save it as a JPEG, or add a screenshot of it.`);
  }
  try {
    if (!picture.width || !picture.height) throw new CaptureError(`"${name}" cannot be opened here. Add a screenshot of it.`);
    if (Math.max(picture.width, picture.height) > maxSide) {
      throw new CaptureError(`"${name}" is too ${picture.height > picture.width ? 'tall' : 'wide'} to read. Add it in two or three parts.`);
    }
    if (mediaType && file.size <= maxBytes) {
      return { blob: new Blob([file], { type: mediaType }), mediaType, extension: READY[mediaType] };
    }
    return { blob: await redraw(picture, name, maxBytes), mediaType: 'image/jpeg', extension: 'jpg' };
  } finally {
    picture.done();
  }
}
