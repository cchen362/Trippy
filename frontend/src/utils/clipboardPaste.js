// D-47-22 (Plan 47): what a paste holds. If it has words, the words are pasted: Excel and Word put the text and a
// picture of it on the clipboard, and the text reads better and costs less. Only a picture or files alone are attached.
// The exception is a text that is nothing but the names of the copied files, which some computers add to a copied file.

const PICTURE_NAME = 'image.png'; // what a browser calls every picture that was copied and not saved

export function isPastedPicture(file) {
  return !file.name || /^image\.(png|jpe?g|webp|gif|bmp|tiff?|hei[cf])$/i.test(file.name);
}

/** What a paste brings: { words }, { files } or null. */
export function takeFromPaste(clipboardData) {
  const words = clipboardData.getData('text/plain').trim();
  const files = Array.from(clipboardData.files);
  const names = new Set(files.map((file) => file.name));
  const onlyNames = words.split(/[\r\n]+/).every((line) => names.has(line.trim().split(/[\\/]/).pop()));
  if (words && !onlyNames) return { words };
  return files.length ? { files } : null;
}

export const canReadClipboard = () => Boolean(navigator.clipboard?.read);

// D-47-27 (Plan 47): the phone's Paste button. The same answer as takeFromPaste, from the one clipboard read a button may make.
export async function readClipboard() {
  const items = await navigator.clipboard.read();
  const files = [];
  for (const item of items) {
    if (item.types.includes('text/plain')) {
      const words = (await (await item.getType('text/plain')).text()).trim();
      if (words) return { words };
    }
    const picture = item.types.find((type) => type.startsWith('image/'));
    if (picture) files.push(new File([await item.getType(picture)], PICTURE_NAME, { type: picture }));
  }
  return files.length ? { files } : null;
}
