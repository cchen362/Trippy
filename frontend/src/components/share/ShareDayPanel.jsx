import { useEffect, useState } from 'react';

const PANEL_MS = 220;

function reducedMotion() {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

// D-42-1: a day opens in place, under its own row. A closed day holds no content at all, so nothing
// in it (a place card's photo above all) is mounted, and so nothing is requested, until the day is opened.
// The panel animates the way the approved mockup does: it mounts closed, takes the open class on a later
// frame (rows 0fr to 1fr and a fade, 220ms), and on closing unmounts its content once the transition ends.
// With reduced motion the panel opens and closes at once.
export default function ShareDayPanel({ open, panelId, children }) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(open);

  useEffect(() => {
    if (open) {
      setMounted(true);
      if (reducedMotion()) {
        setShown(true);
        return undefined;
      }
      let inner = 0;
      const outer = requestAnimationFrame(() => { inner = requestAnimationFrame(() => setShown(true)); });
      return () => { cancelAnimationFrame(outer); cancelAnimationFrame(inner); };
    }
    setShown(false);
    if (reducedMotion()) {
      setMounted(false);
      return undefined;
    }
    // transitionend normally ends the close; the timer covers a transition that never fires (hidden tab).
    const timer = setTimeout(() => setMounted(false), PANEL_MS + 60);
    return () => clearTimeout(timer);
  }, [open]);

  const onTransitionEnd = (event) => {
    if (event.target === event.currentTarget && !open) setMounted(false);
  };

  return (
    <div id={panelId} className={`share-day-panel${shown ? ' is-shown' : ''}`} onTransitionEnd={onTransitionEnd}>
      <div className="share-day-panel-in">
        {(open || mounted) && <div className="share-day-body">{children}</div>}
      </div>
    </div>
  );
}
