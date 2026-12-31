// The footer of every review step: why it cannot go on, then Back and the way forward.
// `line`, when given, is what the last step counts, and the steps before it say nothing of their own.
export default function ReviewFooter({
  reason, empty, saveError, next, onBack, onNext, onSave, line, saveLabel = 'Save trip', againLabel = 'Save again',
}) {
  let standing = empty ? 'There is nothing left to save.' : '';
  if (line !== undefined) standing = next ? '' : line;
  const message = reason || saveError || standing;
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
            {saveError ? againLabel : saveLabel}
          </button>
        )}
      </div>
    </>
  );
}
