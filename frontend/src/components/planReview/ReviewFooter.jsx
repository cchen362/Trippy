// The footer of every review step: why it cannot go on, then Back and the way forward.
export default function ReviewFooter({ reason, empty, saveError, next, onBack, onNext, onSave }) {
  const message = reason || saveError || (empty ? 'There is nothing left to save.' : '');
  return (
    <>
      {message && (
        <p className={`plan-walk-count${!reason && saveError ? ' is-bad' : ''}`} role={saveError ? 'alert' : undefined}>{message}</p>
      )}
      <div className="flex items-center justify-between gap-3">
        <button type="button" className="plan-walk-btn is-bare" onClick={onBack}>‹ Back</button>
        {next ? (
          <button type="button" className="plan-walk-btn is-gold" onClick={onNext} disabled={Boolean(reason)}>{next}</button>
        ) : (
          <button type="button" className="plan-walk-btn is-gold" onClick={onSave} disabled={Boolean(reason) || empty}>
            {saveError ? 'Save again' : 'Save trip'}
          </button>
        )}
      </div>
    </>
  );
}
