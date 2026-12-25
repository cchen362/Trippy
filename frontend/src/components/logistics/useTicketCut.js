import { useLayoutEffect, useRef } from 'react';

// A ticket card's side cuts sit on its tear line, and the line's height depends on what the card holds
// (conditions, a long station name, a cost), so it is measured. index.css masks the card's surface at
// --cut-y; a card with no tear line has no cut.
export function useTicketCut() {
  const cardRef = useRef(null);
  const lineRef = useRef(null);

  // Runs after every render on purpose: the tear line can appear or go when the booking changes.
  useLayoutEffect(() => {
    const card = cardRef.current;
    const line = lineRef.current;
    if (!card) return undefined;
    if (!line) {
      card.style.removeProperty('--cut-y');
      return undefined;
    }
    const measure = () => {
      const cardTop = card.getBoundingClientRect().top;
      const { top, height } = line.getBoundingClientRect();
      card.style.setProperty('--cut-y', `${top - cardTop + height / 2}px`);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(card);
    return () => observer.disconnect();
  });

  return { cardRef, lineRef };
}
