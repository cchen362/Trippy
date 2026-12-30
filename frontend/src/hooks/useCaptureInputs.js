import { useCallback, useEffect, useRef, useState } from 'react';
import { CaptureError } from '../utils/captureError.js';
import { REQUEST_BYTES, kindOf, openFile, refusal, requestSize, textInput } from '../utils/captureFile.js';
import { isPastedPicture, readClipboard } from '../utils/clipboardPaste.js';
import { useSheetIntake } from './useSheetIntake.js';

// D-47-25 (Plan 47): four, as the server and both measured readers. The sentences below say it in words.
const MAX_THINGS = 4;
const FULL = 'That is four already. Read these first, or take one out.';
const LABELS = { picture: 'PICTURE', pdf: 'PDF', word: 'WORD', excel: 'EXCEL', text: 'TEXT' };

let nextId = 0;

/**
 * What New Trip and Import hold before anything is read (D-47-26, Plan 47): the typed or pasted text and up to four things
 * in all, from a paste, a drop, the file picker or the phone's Paste button. `accepting` is false while something is read
 * and in the review, and then nothing is added.
 *
 * items: [{ id, name, label, note, picture (an address to show, or null), opening }]. says: [{ text, bad }], what to tell
 * the person about the last thing they did. inputs() gives what the import routes take, or null when the text is refused.
 */
export function useCaptureInputs({ open, accepting }) {
  const [items, setItems] = useState([]);
  const [text, setText] = useState('');
  const [says, setSays] = useState([]);
  // The same two values as they are right now: two quick pastes both run before the next render, and the limit is
  // counted where a thing is added.
  const held = useRef({ items: [], text: '' });
  const screenshots = useRef(0);
  const opening = useRef(Promise.resolve());

  const putItems = (next) => { held.current.items = next; setItems(next); };
  const putText = (next) => { held.current.text = next; setText(next); };
  const say = (line, bad = true) => setSays((current) => (
    current.some((s) => s.text === line) ? current : [...current, { text: line, bad }]));

  const isFull = () => held.current.items.length + (held.current.text.trim() ? 1 : 0) >= MAX_THINGS;

  const drop = (id) => {
    const gone = held.current.items.find((item) => item.id === id);
    if (gone?.picture) URL.revokeObjectURL(gone.picture);
    putItems(held.current.items.filter((item) => item.id !== id));
  };

  const reset = useCallback(() => {
    held.current.items.forEach((item) => item.picture && URL.revokeObjectURL(item.picture));
    putItems([]);
    putText('');
    setSays([]);
    screenshots.current = 0;
  }, []);

  useEffect(() => () => reset(), [reset]);

  async function openInto(id, file, name) {
    const isHere = () => held.current.items.some((item) => item.id === id);
    if (!isHere()) return;
    try {
      const { input, note, picture } = await openFile(file, { name });
      if (!isHere()) return; // taken out, or the sheet closed, while it was opened
      const others = held.current.items.reduce((sum, item) => sum + (item.input ? requestSize(item.input) : 0), 0);
      if (others + requestSize(input) > REQUEST_BYTES) {
        throw new CaptureError(`"${name}" is too large to read together with the rest. Read these first, or add it on its own.`);
      }
      putItems(held.current.items.map((item) => (
        item.id === id ? { ...item, input, note, picture: picture && URL.createObjectURL(picture), opening: false } : item)));
    } catch (err) {
      if (!(err instanceof CaptureError)) console.error('[capture] file not opened:', err?.message || err);
      if (!isHere()) return;
      drop(id);
      say(err instanceof CaptureError ? err.message : `"${name}" could not be opened.`);
    }
  }

  const addFiles = (files, { pasted = false } = {}) => {
    setSays([]);
    for (const file of files) {
      const kind = kindOf(file);
      if (!kind) {
        say(refusal(file));
      } else if (isFull()) {
        say(FULL, false);
        return;
      } else {
        const named = !(pasted && isPastedPicture(file));
        if (!named) screenshots.current += 1;
        const name = named ? file.name : `Screenshot ${screenshots.current}`;
        nextId += 1;
        const id = nextId;
        putItems([...held.current.items, { id, name, label: LABELS[kind], note: '', picture: null, opening: true }]);
        // One after the other: four large pictures opened at once are more than a phone has room for.
        opening.current = opening.current.then(() => openInto(id, file, name));
      }
    }
  };

  const changeText = (next) => {
    if (next.trim() && !held.current.text.trim() && isFull()) {
      setSays([{ text: FULL, bad: false }]);
      return;
    }
    setSays([]);
    putText(next);
  };

  const addWords = (words) => changeText(held.current.text.trim() ? `${held.current.text.trimEnd()}\n${words}` : words);

  // D-47-27 (Plan 47): the phone's Paste button.
  const pasteFromClipboard = async () => {
    setSays([]);
    try {
      const taken = await readClipboard();
      if (taken?.words) addWords(taken.words);
      else if (taken) addFiles(taken.files, { pasted: true });
      else say('There is nothing to paste yet. Copy a text or a screenshot first.', false);
    } catch (err) {
      if (err?.name !== 'NotAllowedError') console.error('[capture] clipboard not read:', err?.message || err);
      say('Trippy was not allowed to paste. Tap Paste again and allow it, or choose a file.', false);
    }
  };

  const over = useSheetIntake({ open, accepting, onFiles: addFiles, onWords: addWords });

  const inputs = () => {
    try {
      const words = text.trim();
      return [...held.current.items.map((item) => item.input), ...(words ? [textInput(words)] : [])];
    } catch (err) {
      if (!(err instanceof CaptureError)) throw err;
      setSays([{ text: err.message, bad: true }]);
      return null;
    }
  };

  const things = items.length + (text.trim() ? 1 : 0);
  return {
    items,
    text,
    says,
    over,
    full: things >= MAX_THINGS,
    ready: things > 0 && !items.some((item) => item.opening),
    addFiles,
    changeText,
    remove: (id) => { setSays([]); drop(id); },
    pasteFromClipboard,
    say: (line, bad = true) => setSays([{ text: line, bad }]),
    quiet: () => setSays([]),
    inputs,
    reset,
  };
}
