import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const GAP = 8;
const MAX_HEIGHT = 420;

/**
 * A short list that opens beside the button it belongs to: "Add to day" and Plan's "+ Add". `prefer` is the side taken
 * when both hold the whole list. Closed by Escape, with the focus back on the button, and by a tap outside.
 */
export default function AnchoredList({ anchorRef, onClose, prefer = 'above', role, label, className, head, listClassName, children }) {
  const ref = useRef(null);
  const headRef = useRef(null);
  const listRef = useRef(null);
  const [pos, setPos] = useState({ maxHeight: MAX_HEIGHT });

  useLayoutEffect(() => {
    // The list opens on whichever side of the button holds it whole. When neither does, it takes the roomier side and
    // scrolls inside, so a long list never covers the button or runs off the screen.
    function updatePosition() {
      if (!anchorRef.current || !listRef.current) return;
      const rect = anchorRef.current.getBoundingClientRect();
      const wanted = Math.min((headRef.current?.offsetHeight ?? 0) + listRef.current.scrollHeight + 2, MAX_HEIGHT);
      const above = rect.top - GAP * 2;
      const below = window.innerHeight - rect.bottom - GAP * 2;
      const upward = prefer === 'above'
        ? above >= wanted || (below < wanted && above > below)
        : below < wanted && (above >= wanted || above > below);
      setPos({
        ...(upward ? { bottom: window.innerHeight - rect.top + GAP } : { top: rect.bottom + GAP }),
        anchorLeft: rect.left,
        anchorRight: rect.right,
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
  }, [anchorRef, prefer]);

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
    listRef.current?.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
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

  // Portaled to <body>: inside a card, the card's own button styles and any
  // transform on an ancestor would reach the list.
  return createPortal(
    <div
      ref={ref}
      role={role}
      aria-label={label}
      className={className}
      style={{
        top: pos.top,
        bottom: pos.bottom,
        maxHeight: pos.maxHeight,
        '--anchor-left': `${pos.anchorLeft ?? 0}px`,
        '--anchor-right': `${pos.anchorRight ?? 0}px`,
      }}
    >
      {head && <div ref={headRef}>{head}</div>}
      <div ref={listRef} className={listClassName}>{children}</div>
    </div>,
    document.body,
  );
}
