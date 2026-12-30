import { useRef } from 'react';
import { ClipboardPaste, Paperclip, X } from 'lucide-react';
import CaptureThumb from './CaptureThumb.jsx';
import PasteKeys from './PasteKeys.jsx';
import { ACCEPT } from '../../utils/captureFile.js';
import { canReadClipboard } from '../../utils/clipboardPaste.js';

/**
 * D-47-24 (Plan 47): the one box of New Trip and Import, holding the text, the added things and the ways to add more.
 * `capture` is useCaptureInputs'. What it has to say stands above the sheet's buttons (CaptureSays), never in here, where
 * it would be out of sight on a phone. `busy` holds everything still while an import is read.
 */
export default function CaptureInput({ capture, intro, placeholder, busy = false }) {
  const fileRef = useRef(null);
  const { items, text, over, full } = capture;
  const filled = items.length > 0;

  const handleChosen = (event) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length) capture.addFiles(files);
  };

  return (
    <>
      <p className="capture-intro">{intro}</p>
      <div className={`field-well capture-box${filled ? ' is-filled' : ''}${over ? ' is-over' : ''}`}>
        <textarea
          aria-label="Your plan or confirmation"
          value={text}
          onChange={(event) => capture.changeText(event.target.value)}
          disabled={busy}
          placeholder={filled ? 'Add text too, if you like' : placeholder}
        />
        {filled && (
          <ul className={`capture-items${items.length > 1 ? ' is-pairs' : ''}`}>
            {items.map((item) => (
              <li key={item.id}>
                <CaptureThumb item={item} />
                <div className="min-w-0" aria-live="polite">
                  <p className="capture-name">{item.name}</p>
                  {(item.opening || item.note) && <p className="capture-note">{item.opening ? 'Opening…' : item.note}</p>}
                </div>
                <button type="button" onClick={() => capture.remove(item.id)} disabled={busy} aria-label={`Remove ${item.name}`} className="capture-x">
                  <X size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="capture-bar">
          {canReadClipboard() && (
            <button type="button" onClick={capture.pasteFromClipboard} disabled={busy} className="capture-paste">
              <ClipboardPaste size={16} /> Paste
            </button>
          )}
          <button type="button" onClick={() => fileRef.current?.click()} disabled={busy}>
            <Paperclip size={16} /> Choose files
          </button>
          <PasteKeys>pastes a screenshot too</PasteKeys>
        </div>
        {over && <div className="capture-drop">Let go to add it</div>}
      </div>
      {!full && <p className="capture-kinds">Screenshots, PDF, Word or Excel. Up to four things at a time.</p>}
      <input ref={fileRef} type="file" multiple accept={ACCEPT} onChange={handleChosen} className="sr-only" tabIndex={-1} aria-hidden="true" />
    </>
  );
}
