import { useEffect, useRef } from 'react';
import { ExternalLink, X } from 'lucide-react';

// Plan 18 D2: this stays a full-screen overlay and must NOT become a ModalShell
// sheet. The near-white pane is deliberate — scanners need to read a QR code off
// the phone. Semantics (role, Escape, scroll lock, focus) were added; the chrome
// was not.
// `page` (Plan 37) opens a PDF at the page a document fact was read from. It is applied to the
// URL handed to the iframe and the links only; `document.url` itself is never changed.
export default function DocumentViewer({ document, page = null, onClose }) {
  const closeButtonRef = useRef(null);

  // Held in a ref so the open/close effect below doesn't re-run (and yank focus back
  // to the close button) every time a parent re-render recreates the onClose arrow.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const hasDocument = Boolean(document);

  useEffect(() => {
    if (!hasDocument) return undefined;

    const pageDocument = globalThis.document;
    const previousFocus = pageDocument.activeElement;
    const previousOverflow = pageDocument.body.style.overflow;
    pageDocument.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();

    // Capture phase, and the event stops here: the viewer opens over a ModalShell sheet (the booking
    // sheet), whose own Escape handler listens on the same document and would otherwise close the
    // sheet underneath in the same keystroke.
    const handleKeyDown = (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      onCloseRef.current();
    };
    pageDocument.addEventListener('keydown', handleKeyDown, true);

    return () => {
      pageDocument.removeEventListener('keydown', handleKeyDown, true);
      pageDocument.body.style.overflow = previousOverflow;
      previousFocus?.focus?.();
    };
  }, [hasDocument]);

  if (!document) return null;
  const isPdf = document.mediaType === 'application/pdf';
  const src = isPdf && page ? `${document.url}#page=${page}` : document.url;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={document.filename || 'Document viewer'}
      className="fixed inset-0 z-[210] flex flex-col"
      // Full screen in the installed PWA: keep content off the home indicator and the notch.
      style={{
        background: 'var(--ink-deep)',
        paddingBottom: 'var(--safe-bottom)',
        paddingLeft: 'var(--safe-left)',
        paddingRight: 'var(--safe-right)',
      }}
    >
      <div className="flex items-center justify-between px-5 py-4 flex-shrink-0">
        <p className="font-mono text-[11px] tracking-[0.28em] uppercase truncate pr-4" style={{ color: 'var(--cream-dim)' }}>
          {document.filename || (isPdf ? 'Document' : 'Photo')}
        </p>
        <div className="flex items-center gap-4 flex-shrink-0">
          {isPdf && (
            <a
              href={src}
              target="_blank"
              rel="noreferrer"
              className="font-mono text-[11px] tracking-[0.22em] uppercase flex items-center gap-1.5"
              style={{ color: 'var(--gold)' }}
            >
              <ExternalLink size={14} />
              Open in New Tab
            </a>
          )}
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-11 h-11 inline-flex items-center justify-center rounded-full"
            style={{ color: 'var(--cream)' }}
          >
            <X size={22} />
          </button>
        </div>
      </div>

      {/* Near-white content pane (not the full-screen chrome) so an imported QR/barcode
          screenshot stays scannable against a light background. */}
      <div className="flex-1 flex items-center justify-center overflow-auto p-4" style={{ background: '#f5f3ee' }}>
        {isPdf ? (
          <iframe key={src} src={src} title={document.filename || 'Document'} className="w-full h-full rounded-md border-0">
            <p className="font-body text-base p-4" style={{ color: 'var(--ink-deep)' }}>
              This browser can't preview the PDF inline.{' '}
              <a href={src} target="_blank" rel="noreferrer" style={{ color: 'var(--gold)' }}>
                Open it in a new tab
              </a>
              .
            </p>
          </iframe>
        ) : (
          <img src={document.url} alt={document.filename || 'Attached document'} className="max-w-full max-h-full object-contain rounded-md" />
        )}
      </div>
    </div>
  );
}
