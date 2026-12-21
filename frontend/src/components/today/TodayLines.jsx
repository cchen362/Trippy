import NavigateIcon from './NavigateIcon.jsx';

// Tonight and Tomorrow: one quiet line each, never gold, never ticked.
export default function TodayLines({ tonight, tomorrow, mapConfig = null, onOpenBooking }) {
  if (!tonight && !tomorrow) return null;

  const zone = (label) => (label ? ` (${label})` : '');
  let tomorrowText = '';
  if (tomorrow?.kind === 'lands') tomorrowText = tomorrow.text;
  else if (tomorrow?.kind === 'first') {
    tomorrowText = `Starts at ${tomorrow.time} with ${tomorrow.title}${zone(tomorrow.zoneLabel)}.`;
  } else if (tomorrow?.kind === 'checkout') {
    const { then } = tomorrow;
    tomorrowText = `Check out by ${tomorrow.time} from ${tomorrow.title}${zone(tomorrow.zoneLabel)}.`;
    if (then) tomorrowText += ` Then ${then.title} at ${then.time}${zone(then.zoneLabel)}.`;
  }

  return (
    <div className="td-lines">
      {tonight && (
        <div className="td-line">
          <span className="td-line-label">Tonight</span>
          <button type="button" className="td-line-main" onClick={() => onOpenBooking?.(tonight.booking)}>
            <p className="td-line-name">{tonight.booking.title}</p>
            {tonight.checkInToday && tonight.checkInTime && (
              <p className="td-line-sub">Check-in from {tonight.checkInTime}</p>
            )}
          </button>
          {tonight.stop
            ? <NavigateIcon stop={tonight.stop} label={tonight.booking.title} mapConfig={mapConfig} tone="quiet" />
            : <span />}
        </div>
      )}
      {tomorrow && (
        <div className="td-line">
          <span className="td-line-label">Tomorrow</span>
          <p className="td-line-text">{tomorrowText}</p>
          <span />
        </div>
      )}
    </div>
  );
}
