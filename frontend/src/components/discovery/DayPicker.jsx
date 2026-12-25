import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { dayDisplayLabel } from '../../utils/dayGeo.js';

const GAP = 8;
const MAX_HEIGHT = 420;

// Parses a 'YYYY-MM-DD' calendar date string as local (device) midnight rather
// than UTC midnight. `new Date('YYYY-MM-DD')` parses as UTC, which renders as
// the previous day in negative-UTC-offset timezones — this avoids that bug.
function parseLocalDateParts(dateStr) {
  const [year, month, day] = dateStr.split('-').map(Number);
  return new Date(year, month - 1, day);
}

export default function DayPicker({ days, suggestion, onAddToDay, onClose, anchorRef }) {
  const ref = useRef(null);
  const headRef = useRef(null);
  const listRef = useRef(null);
  const [pos, setPos] = useState({ maxHeight: MAX_HEIGHT });

  useLayoutEffect(() => {
    // The list opens on whichever side of the button holds it whole, above first.
    // When neither does, it takes the roomier side and scrolls inside, so a long
    // trip never covers the button or runs off the screen.
    function updatePosition() {
      if (!anchorRef.current || !headRef.current || !listRef.current) return;
      const rect = anchorRef.current.getBoundingClientRect();
      const wanted = Math.min(headRef.current.offsetHeight + listRef.current.scrollHeight + 2, MAX_HEIGHT);
      const above = rect.top - GAP * 2;
      const below = window.innerHeight - rect.bottom - GAP * 2;
      const upward = above >= wanted || (below < wanted && above > below);
      setPos({
        ...(upward ? { bottom: window.innerHeight - rect.top + GAP } : { top: rect.bottom + GAP }),
        anchorLeft: rect.left,
        maxHeight: Math.min(wanted, upward ? above : below),
      });
    }

    updatePosition();

    // The popover is `position: fixed`, anchored to the trigger button's
    // viewport coordinates. The panel content scrolls (DiscoveryPanel's
    // content area, or the page itself), which moves the anchor without
    // firing resize — so we must also reposition on scroll. Capture phase
    // catches scroll events from any nested scrollable ancestor, not just window.
    window.addEventListener('scroll', updatePosition, true);
    window.addEventListener('resize', updatePosition);
    return () => {
      window.removeEventListener('scroll', updatePosition, true);
      window.removeEventListener('resize', updatePosition);
    };
  }, [anchorRef]);

  useEffect(() => {
    function onOutsideInteraction(e) {
      if (
        ref.current && !ref.current.contains(e.target) &&
        anchorRef.current && !anchorRef.current.contains(e.target)
      ) {
        onClose();
      }
    }
    function onKeyDown(e) {
      if (e.key === 'Escape') {
        onClose();
        anchorRef.current?.focus();
      }
    }
    // The list sits on <body>, so the keyboard would not reach it by tabbing on from the button.
    listRef.current?.querySelector('button')?.focus({ preventScroll: true });
    document.addEventListener('mousedown', onOutsideInteraction);
    document.addEventListener('touchstart', onOutsideInteraction);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onOutsideInteraction);
      document.removeEventListener('touchstart', onOutsideInteraction);
      document.removeEventListener('keydown', onKeyDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A city on every row says nothing in a one-city trip.
  const severalCities = new Set(days.map(dayDisplayLabel).filter(Boolean)).size > 1;

  // Portaled to <body>: inside a card, the card's own button styles and any
  // transform on an ancestor would reach the list.
  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label="Add to day"
      className="day-picker"
      style={{
        top: pos.top,
        bottom: pos.bottom,
        maxHeight: pos.maxHeight,
        '--day-picker-anchor': `${pos.anchorLeft ?? 0}px`,
      }}
    >
      <p ref={headRef} className="day-picker-head">Add to day</p>
      <div ref={listRef} className="day-picker-list">
        {days.map((day) => {
          const city = severalCities ? dayDisplayLabel(day) : '';
          return (
            <button
              key={day.id}
              type="button"
              className="day-picker-row"
              onClick={() => { onAddToDay(day.id, suggestion); onClose(); }}
            >
              <span className="day-picker-number">{`Day ${(day.dayIndex ?? 0) + 1}`}</span>
              {day.date && (
                <span className="day-picker-date">
                  {parseLocalDateParts(day.date).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}
                </span>
              )}
              {city && <span className="day-picker-city">{city}</span>}
            </button>
          );
        })}
      </div>
    </div>,
    document.body,
  );
}
