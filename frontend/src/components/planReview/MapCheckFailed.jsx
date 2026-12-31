export default function MapCheckFailed({ onRetry }) {
  return (
    <p className="plan-walk-status">
      The map check stopped. Your places are kept either way.{' '}
      <button type="button" className="plan-walk-fix" onClick={onRetry}>Check again</button>
    </p>
  );
}
