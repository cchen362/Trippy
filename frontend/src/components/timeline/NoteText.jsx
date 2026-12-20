import { useLayoutEffect, useRef, useState } from 'react';
import { tokenizeNote } from '../../utils/noteLinks.js';

const bodyStyle = {
  margin: 0,
  fontFamily: "'Cormorant Garamond', serif",
  fontSize: '17px',
  lineHeight: 1.55,
  color: 'var(--cream-dim)',
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
  // A prose measure: on a wide desktop card an unbounded line runs past 120
  // characters, too long to read. At 375px the card is narrower than this.
  maxWidth: '68ch',
};

const linkStyle = {
  color: 'var(--cream)',
  textDecoration: 'underline',
  textDecorationColor: 'var(--cream-mute)',
  textUnderlineOffset: '3px',
  overflowWrap: 'anywhere',
};

const toggleStyle = {
  display: 'block',
  fontFamily: "'DM Mono', monospace",
  fontSize: '10px',
  letterSpacing: '0.2em',
  textTransform: 'uppercase',
  color: 'var(--cream-mute)',
  background: 'none',
  border: 'none',
  cursor: 'pointer',
  padding: '12px 0',
  margin: '-4px 0 -8px',
  minHeight: '44px',
};

const stop = (event) => event.stopPropagation();

export default function NoteText({ text, clampLines = 3, className = '', style }) {
  const bodyRef = useRef(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const hasText = typeof text === 'string' && text.trim() !== '';

  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el || expanded) return undefined;
    const measure = () => setOverflows(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, clampLines, expanded, hasText]);

  if (!hasText) return null;

  const segments = tokenizeNote(text);
  const showToggle = overflows || expanded;

  const handleBodyClick = (event) => {
    if (expanded || !overflows) return;
    if (event.target instanceof Element && event.target.closest('a')) return;
    if (window.getSelection?.()?.toString()) return;
    setExpanded(true);
  };

  const handleToggle = (event) => {
    event.stopPropagation();
    setExpanded((value) => !value);
  };

  return (
    <div className={className}>
      <p
        ref={bodyRef}
        data-testid="note-text"
        className={expanded ? undefined : 'note-text-clamped'}
        style={{
          ...bodyStyle,
          ...(expanded ? null : { WebkitLineClamp: clampLines }),
          ...style,
        }}
        onClick={handleBodyClick}
      >
        {segments.map((segment, i) => (segment.type === 'link' ? (
          <a
            key={i}
            href={segment.href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={stop}
            style={linkStyle}
          >
            {segment.value}
          </a>
        ) : segment.value))}
      </p>
      {showToggle && (
        <button type="button" aria-expanded={expanded} onClick={handleToggle} style={toggleStyle}>
          {expanded ? 'Less' : 'More'}
        </button>
      )}
    </div>
  );
}
