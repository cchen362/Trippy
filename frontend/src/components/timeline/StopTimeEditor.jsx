import { useState } from 'react';

const buttonBase = {
  fontFamily: "'DM Mono', monospace",
  fontSize: '10px',
  letterSpacing: '0.2em',
  textTransform: 'uppercase',
  background: 'none',
  border: 'none',
  cursor: 'pointer',
  minHeight: '44px',
  padding: '0 8px',
};

export default function StopTimeEditor({ time, onSave, onCancel }) {
  const [value, setValue] = useState(time || '');
  const [saving, setSaving] = useState(false);

  const canSet = !saving && value !== '' && value !== (time || '');

  // The rejection is already surfaced by the shared TripPage banner (useStops onError);
  // it is caught only so the editor stays open with the chosen value.
  const save = async (next) => {
    if (saving) return;
    setSaving(true);
    try {
      await onSave(next);
    } catch {
      setSaving(false);
      return;
    }
    setSaving(false);
  };

  const handleKeyDown = (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (canSet) save(value);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      if (!saving) onCancel();
    }
  };

  // A solid tray, so the controls stay legible over any stop photo.
  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '4px 8px',
        width: 'fit-content',
        maxWidth: '100%',
        padding: '6px',
        boxSizing: 'border-box',
        background: 'var(--ink-deep)',
        border: '1px solid var(--ink-border)',
        borderRadius: '14px',
      }}
    >
      <input
        type="time"
        aria-label="Time"
        autoFocus
        value={value}
        disabled={saving}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={handleKeyDown}
        style={{
          width: '8.5rem',
          minHeight: '44px',
          padding: '0 12px',
          boxSizing: 'border-box',
          fontFamily: "'DM Mono', monospace",
          fontSize: '16px',
          color: 'var(--cream)',
          background: 'var(--ink-mid)',
          border: '1px solid var(--ink-border)',
          borderRadius: '10px',
          colorScheme: 'dark',
        }}
      />
      <button
        type="button"
        disabled={!canSet}
        onClick={() => save(value)}
        style={{
          ...buttonBase,
          color: 'var(--cream)',
          border: '1px solid var(--ink-border)',
          borderRadius: '999px',
          padding: '0 14px',
          opacity: canSet ? 1 : 0.45,
          cursor: canSet ? 'pointer' : 'not-allowed',
        }}
      >
        {saving ? 'Saving…' : 'Set'}
      </button>
      {time && (
        <button
          type="button"
          disabled={saving}
          onClick={() => save(null)}
          style={{ ...buttonBase, color: 'var(--cream-dim)', opacity: saving ? 0.45 : 1, cursor: saving ? 'not-allowed' : 'pointer' }}
        >
          Flexible
        </button>
      )}
      <button
        type="button"
        disabled={saving}
        onClick={onCancel}
        style={{ ...buttonBase, color: 'var(--cream-mute)', opacity: saving ? 0.45 : 1, cursor: saving ? 'not-allowed' : 'pointer' }}
      >
        Cancel
      </button>
    </div>
  );
}
