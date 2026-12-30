import { FileText, Paperclip, X } from 'lucide-react';
import ModalShell from '../shell/ModalShell.jsx';
import BookingConditions from './BookingConditions.jsx';
import BookingDeleteReview from './BookingDeleteReview.jsx';
import PasteKeys from '../import/PasteKeys.jsx';
import PastedDocument from './PastedDocument.jsx';
import { buildSheetModel } from './bookingSheetModel.js';
import { categoryMeta } from '../expenses/categoryMeta.js';
import { formatMinor } from '../../utils/currency.js';
import { DOCUMENT_ACCEPT } from '../../utils/captureFile.js';

// The booking's detail sheet (Plan 40 W3, D-40-20 … D-40-25), built on ModalShell. It sits above the
// page and the co-pilot (z 199/200) and below the document viewer (z 210) and the expense sheet
// (zBase 220), which both open over it.
const SHEET_Z_BASE = 205;

function payerInitial(name) {
  return (name || '?').trim().charAt(0).toUpperCase();
}

function Ladder({ rows, onOpenLeg }) {
  return rows.map((row, i) => {
    const pos = `${i === 0 ? ' is-first' : ''}${i === rows.length - 1 ? ' is-last' : ''}`;
    if (row.k === 'node') {
      return (
        <div key={i} className={`ladder-row ladder-node${pos}`}>
          <div>
            {row.big && <p className="ladder-time">{row.big}</p>}
            {row.small && <p className="ladder-date">{row.small}</p>}
          </div>
          <span className="ladder-rail" aria-hidden="true" />
          <div className="min-w-0">
            {row.title && <p className={row.event ? 'ladder-event' : 'ladder-place'}>{row.title}</p>}
            {row.sub && <p className="ladder-sub">{row.sub}</p>}
          </div>
        </div>
      );
    }
    if (row.k === 'seg') {
      return (
        <div key={i} className="ladder-row ladder-seg">
          <p className="ladder-duration">{row.left}</p>
          <span className="ladder-rail" aria-hidden="true" />
          <p className="ladder-seg-note">{row.right}</p>
        </div>
      );
    }
    return (
      <button key={i} type="button" className="ladder-row ladder-link" aria-label={row.label} onClick={() => onOpenLeg(row.targetId)}>
        <span className="ladder-duration">{row.left}</span>
        <span className="ladder-rail" aria-hidden="true" />
        <span className="ladder-link-body">
          <span className="ladder-link-text">
            {row.lines.map((line) => (
              <span key={line.text} className={line.kind === 'mono' ? 'ladder-link-mono' : 'ladder-link-flight'}>{line.text}</span>
            ))}
          </span>
          <span className="logistics-leg-chevron" aria-hidden="true">&rsaquo;</span>
        </span>
      </button>
    );
  });
}

export default function BookingSheet({
  booking,
  journey,
  bookingsById,
  onClose,
  onOpenLeg,
  onEdit,
  // documents
  onOpenDocument,
  confirmDocUrl,
  onAskRemoveDocument,
  onCancelRemoveDocument,
  onRemoveDocument,
  removingDoc,
  // conditions
  facts,
  reading,
  readingName,
  arrived,
  // costs
  expenses,
  onAddCost,
  onEditExpense,
  // attach
  fileInputRef,
  onFileChange,
  attaching,
  attachError,
  offered,
  onKeepOffered,
  onLeaveOffered,
  // delete
  saving,
  confirmDelete,
  deleteError,
  onAskDelete,
  onCancelDelete,
  onConfirmDelete,
}) {
  const model = buildSheetModel(booking, { journey, bookingsById });
  const documents = booking.documents || [];
  const showDeleteReview = confirmDelete && expenses.length > 0;
  const hasDetails = model.figures.length > 0 || model.rows.length > 0 || Boolean(model.note);
  const hasSchedule = model.ladder.length > 0;

  const footer = showDeleteReview ? undefined : (
    <div className="booking-sheet-actions">
      <PasteKeys>adds a screenshot</PasteKeys>
      <button
        type="button"
        className="booking-sheet-btn booking-sheet-btn-quiet"
        onClick={() => fileInputRef.current?.click()}
        disabled={attaching}
      >
        <Paperclip size={14} />
        {attaching ? 'Attaching\u2026' : 'Attach'}
      </button>
      <button type="button" className="booking-sheet-btn" onClick={onEdit}>Edit booking</button>
    </div>
  );

  const details = hasDetails && (
    <div className="booking-sheet-details">
      {model.figures.length > 0 && (
        <div className="booking-figures">
          {model.figures.map(([name, value]) => (
            <div key={name}>
              <p className="booking-figure-label">{name}</p>
              <p className="booking-figure-value">{value}</p>
            </div>
          ))}
        </div>
      )}
      {model.rows.length > 0 && (
        <div className="booking-rows">
          {model.rows.map(([name, value]) => (
            <div key={name} className="booking-row">
              <span className="booking-row-label">{name}</span>
              <span className="booking-row-value">{value}</span>
            </div>
          ))}
        </div>
      )}
      {model.note && (
        <div className="booking-note">
          <p className="modal-section-label">Note</p>
          <p style={{ whiteSpace: 'pre-wrap' }}>{model.note}</p>
        </div>
      )}
    </div>
  );

  return (
    <ModalShell
      open
      onRequestClose={onClose}
      eyebrow={model.eyebrow}
      headline={model.headline}
      zBase={SHEET_Z_BASE}
      footer={footer}
    >
      <div className="pb-6">
        {model.context && <p className="booking-sheet-context">{model.context}</p>}
        {model.lede && <p className="booking-sheet-lede">{model.lede}</p>}

        {(hasSchedule || hasDetails) && (
          <div className={`booking-sheet-grid${hasSchedule && hasDetails ? ' has-details' : ''}`}>
            {hasSchedule && (
              <div className="booking-sheet-schedule">
                <Ladder rows={model.ladder} onOpenLeg={(id) => bookingsById[id] && onOpenLeg(bookingsById[id])} />
              </div>
            )}
            {details}
          </div>
        )}

        {(documents.length > 0 || offered || attachError) && (
          <div className="booking-sheet-section">
            <p className="modal-section-label">Documents</p>
            <div className="flex flex-wrap gap-2">
              {documents.map((doc, i) => (
                <div key={doc.url} className="flex items-center gap-1">
                  <button type="button" onClick={() => onOpenDocument(doc, null)} className="booking-chip">
                    <FileText size={14} />
                    {doc.filename || (doc.mediaType === 'application/pdf' ? `Document ${i + 1}` : `Photo ${i + 1}`)}
                  </button>
                  {doc.source === 'attachment' && (
                    confirmDocUrl === doc.url ? (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={onCancelRemoveDocument}
                          className="font-mono text-[11px] tracking-[0.18em] uppercase min-h-[44px] px-2"
                          style={{ color: 'var(--cream-dim)' }}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveDocument(doc)}
                          disabled={removingDoc}
                          className="px-2 py-2 rounded-lg border font-mono text-[11px] tracking-[0.18em] uppercase"
                          style={{ color: '#e05a5a', borderColor: 'rgba(224,90,90,0.28)', opacity: removingDoc ? 0.6 : 1 }}
                        >
                          {removingDoc ? 'Removing\u2026' : 'Confirm?'}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Remove ${doc.filename || `Document ${i + 1}`}`}
                        onClick={() => onAskRemoveDocument(doc)}
                        className="px-2 py-2 rounded-lg border font-mono text-[11px]"
                        style={{ color: '#e05a5a', borderColor: 'rgba(224,90,90,0.28)' }}
                      >
                        <X size={12} />
                      </button>
                    )
                  )}
                </div>
              ))}
            </div>
            {offered && (
              <PastedDocument
                item={offered}
                bookingTitle={model.headline}
                saving={attaching}
                onKeep={() => onKeepOffered(offered)}
                onLeave={() => onLeaveOffered(offered)}
              />
            )}
            {attachError && <p className="mt-3 font-body text-base" role="alert" style={{ color: '#e05a5a' }}>{attachError}</p>}
          </div>
        )}

        {/* D-37-5 (Plan 37): Conditions sit between Documents and Costs and render when the booking has facts or a document is being read. */}
        <BookingConditions
          facts={facts}
          reading={reading}
          readingName={readingName}
          arrived={arrived}
          documents={documents}
          onOpenSource={onOpenDocument}
        />

        <div className="booking-sheet-section">
          <p className="modal-section-label">Costs</p>
          {expenses.map((expense) => (
            <button key={expense.id} type="button" onClick={() => onEditExpense(expense)} className="booking-cost w-full text-left">
              <span className="truncate">{expense.title || categoryMeta(expense.category).label}</span>
              <span>{formatMinor(expense.amount, expense.currency)}</span>
              <span title={expense.payerName}>{payerInitial(expense.payerName)}</span>
            </button>
          ))}
          <button type="button" onClick={onAddCost} className="booking-chip">
            {expenses.length > 0 ? 'Add another cost' : 'Add cost'}
          </button>
        </div>

        {deleteError && !showDeleteReview && <p className="mt-3 font-body text-sm" style={{ color: '#e05a5a' }}>{deleteError}</p>}

        <input
          ref={fileInputRef}
          type="file"
          accept={DOCUMENT_ACCEPT}
          onChange={onFileChange}
          className="sr-only"
        />

        {showDeleteReview ? (
          <div className="mt-6">
            <BookingDeleteReview
              booking={booking}
              expenses={expenses}
              saving={saving}
              error={deleteError}
              onCancel={onCancelDelete}
              onConfirm={onConfirmDelete}
            />
          </div>
        ) : confirmDelete ? (
          <div className="mt-6 flex items-center gap-3">
            <button
              type="button"
              onClick={onCancelDelete}
              className="font-mono text-[11px] tracking-[0.22em] uppercase min-h-[44px] px-1"
              style={{ color: 'var(--cream-dim)' }}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => onConfirmDelete()}
              disabled={saving}
              className="px-4 py-3 rounded-xl border font-mono text-[11px] tracking-[0.22em] uppercase min-h-[44px]"
              style={{ color: '#e05a5a', borderColor: 'rgba(224,90,90,0.28)', opacity: saving ? 0.6 : 1 }}
            >
              {saving ? 'Deleting\u2026' : 'Confirm?'}
            </button>
          </div>
        ) : (
          <button type="button" onClick={onAskDelete} className="booking-sheet-delete modal-danger-text">
            Delete booking
          </button>
        )}
      </div>
    </ModalShell>
  );
}
