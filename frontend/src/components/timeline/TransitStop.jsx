import { useEffect, useState } from 'react';
import { dayDisplayLabel } from '../../utils/dayGeo.js';
import NavigateIcon from '../today/NavigateIcon.jsx';
import NoteText from './NoteText.jsx';
import DragHandle from './DragHandle.jsx';
import PlanEyebrow from './PlanEyebrow.jsx';
import StopTimeEditor from './StopTimeEditor.jsx';
import { noteEditRows } from '../../utils/noteLinks.js';

export default function TransitStop({ stop, index, expanded, onExpand, onDelete, onUpdate, days, onMove, dragHandleProps, mapConfig }) {
  const [action, setAction] = useState(null); // null | 'delete' | 'move'
  const [noteValue, setNoteValue] = useState(stop.note || '');
  const [noteDirty, setNoteDirty] = useState(false);
  const [editingNote, setEditingNote] = useState(false);
  const [focusNote, setFocusNote] = useState(false);
  const [editingTime, setEditingTime] = useState(false);

  useEffect(() => {
    if (!expanded) {
      setAction(null);
      setEditingTime(false);
      // A dirty note is saved by its own blur; only a clean one leaves edit mode here.
      if (!noteDirty) { setEditingNote(false); setFocusNote(false); }
    }
  }, [expanded]);

  useEffect(() => {
    if (!noteDirty) setNoteValue(stop.note || '');
  }, [stop.note]);

  const handleNoteBlur = async () => {
    if (!noteDirty) { setEditingNote(false); setFocusNote(false); return; }
    try {
      await onUpdate(stop.id, { note: noteValue });
      setNoteDirty(false);
      setEditingNote(false);
      setFocusNote(false);
    } catch {
      // Failed save: keep noteDirty true so the value isn't silently discarded.
      // The failure is surfaced by the shared TripPage banner via useStops onError.
    }
  };

  const handleTimeSave = async (next) => {
    await onUpdate(stop.id, { time: next });
    setEditingTime(false);
  };

  const otherDays = days ? days.filter((d) => d.id !== stop.dayId) : [];
  const canMove = !stop.bookingId && otherDays.length > 0;

  const timeIsButton = expanded && !stop.bookingId;

  // D-40-19: transport in Plan is text. No box, no fill, no gold: a hollow dot on the rail, a mono
  // eyebrow, the title and, when it has one, the note.
  return (
    <div className="plan-line">
      <span className="plan-dot" />
      <div className="plan-line-head">
        <PlanEyebrow time={timeIsButton ? '' : stop.time} labels={['Transit']} />
        <span className="plan-line-tools">
          <NavigateIcon stop={stop} label={stop.title} mapConfig={mapConfig} tone="quiet" />
          {timeIsButton && (
            /* D-39-18: an open, unlinked stop's time is tappable; booking sync owns a linked stop's time. */
            <button
              type="button"
              onClick={() => setEditingTime((open) => !open)}
              aria-expanded={editingTime}
              aria-label={stop.time ? `Change time, now ${stop.time}` : 'Set a time, now flexible'}
              className="plan-line-button"
              style={{
                minHeight: 'auto',
                whiteSpace: 'nowrap',
                padding: '15px 0',
                margin: '-11px 0 -15px',
                color: 'var(--cream-dim)',
                textDecorationLine: 'underline',
                textDecorationStyle: 'dotted',
                textDecorationColor: 'var(--cream-mute)',
                textUnderlineOffset: '4px',
              }}
            >
              {stop.time || 'Flexible'}
            </button>
          )}
          <DragHandle dragHandleProps={dragHandleProps} />
        </span>
      </div>
      <button type="button" onClick={() => onExpand(stop.id)} className="plan-line-text">
        <h3 className="plan-line-title">{stop.title}</h3>
      </button>
      {timeIsButton && editingTime && (
        <div style={{ marginTop: '8px' }}>
          <StopTimeEditor time={stop.time || null} onSave={handleTimeSave} onCancel={() => setEditingTime(false)} />
        </div>
      )}
      {!expanded && stop.note && <NoteText text={stop.note} clampLines={2} />}

      {expanded && (
        <div className="plan-line-open">
          {!stop.bookingId && (editingNote || noteDirty || !noteValue.trim()) ? (
            <textarea
              value={noteValue}
              onChange={(e) => { setNoteValue(e.target.value); setNoteDirty(true); }}
              onBlur={handleNoteBlur}
              onFocus={(e) => {
                if (focusNote) e.target.setSelectionRange(e.target.value.length, e.target.value.length);
              }}
              autoFocus={focusNote}
              placeholder="Add notes, seat number, platform, directions..."
              rows={noteEditRows(noteValue)}
              style={{
                width: '100%',
                background: 'transparent',
                border: 'none',
                borderBottom: '1px solid var(--ink-border)',
                color: 'var(--cream-dim)',
                fontFamily: "'Cormorant Garamond', serif",
                fontSize: '17px',
                lineHeight: 1.6,
                resize: 'none',
                outline: 'none',
                paddingBottom: '8px',
                marginBottom: '8px',
                boxSizing: 'border-box',
              }}
            />
          ) : (
            <div style={{ marginBottom: '8px' }}>
              {noteValue.trim() && <NoteText text={noteValue} clampLines={6} />}
              {!stop.bookingId && (
                <button type="button" onClick={() => { setFocusNote(true); setEditingNote(true); }} className="plan-line-button" style={{ display: 'block' }}>
                  Edit note
                </button>
              )}
            </div>
          )}

          {action === null && (
            <div className="plan-line-actions">
              <button type="button" onClick={() => setAction('delete')}>Remove</button>
              {canMove && <button type="button" onClick={() => setAction('move')}>Move to →</button>}
            </div>
          )}

          {/* D-39-20: Remove on a booking's own stop hides its booking from the Plan; the booking stays in Logistics. */}
          {action === 'delete' && (
            <div>
              {stop.bookingId && (
                <p className="plan-line-confirm" style={{ marginTop: 0 }}>Hides it from the plan. The booking stays in Logistics.</p>
              )}
              <div className="plan-line-actions">
                <button type="button" className="modal-danger-text" onClick={() => onDelete(stop.id)}>Remove?</button>
                <button type="button" onClick={() => setAction(null)}>Cancel</button>
              </div>
            </div>
          )}

          {action === 'move' && (
            <div>
              <p className="plan-line-confirm" style={{ marginTop: 0 }}>Move to</p>
              <div className="plan-line-move">
                {otherDays.map((day) => (
                  <button
                    key={day.id}
                    type="button"
                    onClick={() => onMove(stop.id, day.id)}
                    style={{
                      fontFamily: "'DM Mono', monospace",
                      fontSize: '10px',
                      letterSpacing: '0.18em',
                      textTransform: 'uppercase',
                      color: 'var(--cream-dim)',
                      background: 'transparent',
                      border: '1px solid var(--ink-border)',
                      borderRadius: '999px',
                      padding: '4px 12px',
                      cursor: 'pointer',
                    }}
                  >
                    Day {days.indexOf(day) + 1}{dayDisplayLabel(day) ? ` · ${dayDisplayLabel(day)}` : ''}
                  </button>
                ))}
              </div>
              <div className="plan-line-actions">
                <button type="button" onClick={() => setAction(null)}>Cancel</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
