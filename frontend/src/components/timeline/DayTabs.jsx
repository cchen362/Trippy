import { useLayoutEffect, useRef } from 'react';

export default function DayTabs({ days, activeDayId, onSelect }) {
  const stripRef = useRef(null);

  // A day opened from elsewhere, as after an import, can be past the edge of the strip. A tab in view never moves it.
  useLayoutEffect(() => {
    const strip = stripRef.current;
    const tab = strip?.querySelector('[aria-current="date"]');
    if (!tab) return;
    const [edge, at] = [strip.getBoundingClientRect(), tab.getBoundingClientRect()];
    if (at.left < edge.left || at.right > edge.right) strip.scrollLeft += at.left - edge.left - (edge.width - at.width) / 2;
  }, [activeDayId]);

  return (
    <div ref={stripRef} className="flex gap-2 overflow-x-auto pb-2">
      {days.map((day) => {
        const isActive = day.id === activeDayId;
        const date = new Date(`${day.date}T00:00:00`);
        const label = new Intl.DateTimeFormat(undefined, {
          weekday: 'short',
          day: 'numeric',
        }).format(date);

        return (
          <button
            key={day.id}
            onClick={() => onSelect(day.id)}
            aria-current={isActive ? 'date' : undefined}
            className="shrink-0 px-4 py-3 rounded-full border"
            style={{
              borderColor: isActive ? 'var(--gold)' : 'var(--ink-border)',
              color: isActive ? 'var(--gold)' : 'var(--cream-dim)',
            }}
          >
            <span className="font-mono text-[11px] tracking-[0.22em] uppercase">{label}</span>
          </button>
        );
      })}
    </div>
  );
}
