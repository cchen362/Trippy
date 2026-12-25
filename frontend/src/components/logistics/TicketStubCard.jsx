import { Paperclip } from 'lucide-react';
import CardConditions from './CardConditions.jsx';
import { useTicketCut } from './useTicketCut.js';

// Shared transit-card primitive used by FlightBookingCard and TrainBookingCard.
// Accepts display-ready values only; no booking data access here.
export default function TicketStubCard({
  cardClassName = '',
  eyebrow,
  leftCode,
  leftCodeClassName = '',
  centerGlyph,
  rightCode,
  rightCodeClassName = '',
  leftTime,
  rightTime,
  leftLabel,
  rightLabel,
  leftDate,
  rightDate,
  leftTerminal,
  rightTerminal,
  rightDayOffset,
  placeLeft,
  placeRight,
  duration,
  detailLine = [],
  leftTzBadge,
  rightTzBadge,
  footerLeft,
  footerRight,
  costLine,
  conditions = [],
  conditionsReading,
  conditionsArrived = false,
  connector = false,
  hasDocuments = false,
  onClick,
  ariaLabel,
}) {
  const { cardRef, lineRef } = useTicketCut();
  return (
    <button
      ref={cardRef}
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      className={`logistics-card logistics-ticket logistics-transit-card relative ${cardClassName} w-full text-left focus-visible:ring-2 focus-visible:ring-[var(--gold-line)]`}
    >
      <span className="logistics-card-affordance" aria-hidden="true">&rsaquo;</span>
      {hasDocuments && (
        <Paperclip
          size={16}
          className="absolute top-3 right-3"
          style={{ color: 'var(--gold)' }}
          aria-label="Documents attached"
        />
      )}
      <div className="logistics-card-top logistics-transit-top">
        <p className="logistics-eyebrow">{eyebrow}</p>

        <div className="logistics-route-grid">
          <span className={`logistics-route-code ${leftCodeClassName}`}>
            {leftCode}
          </span>
          {centerGlyph && (
            <span className="logistics-route-center">
              {centerGlyph}
            </span>
          )}
          <span className={`logistics-route-code logistics-route-code-right ${rightCodeClassName}`}>
            {rightCode}
          </span>
        </div>

        {(placeLeft || placeRight || duration) && (
          <div className="logistics-route-grid logistics-route-places">
            <span className="logistics-route-place">{placeLeft}</span>
            <span className="logistics-duration">{duration}</span>
            <span className="logistics-route-place text-right">{placeRight}</span>
          </div>
        )}

        {connector && <span className="sr-only">Transit route connector</span>}
      </div>

      <div className="logistics-transit-body">
        {(leftTime || rightTime) && (
          <div className="logistics-time-grid">
            <div>
              <div className="flex items-baseline gap-1">
                <p className="logistics-time">{leftTime}</p>
                {leftTzBadge && (
                  <span className="font-mono text-[10px] tracking-[0.18em] uppercase"
                        style={{ color: 'rgba(240,234,216,0.40)' }}>
                    {leftTzBadge}
                  </span>
                )}
              </div>
              {(leftLabel || leftTerminal) && (
                <p className="logistics-time-label logistics-time-label-parts">
                  {leftLabel && <span>{leftLabel}</span>}
                  {leftTerminal && <span>{leftTerminal}</span>}
                </p>
              )}
              {leftDate && <p className="logistics-date">{leftDate}</p>}
            </div>
            <div className="text-right">
              <div className="flex items-baseline justify-end gap-1">
                {rightTzBadge && (
                  <span className="font-mono text-[10px] tracking-[0.18em] uppercase"
                        style={{ color: 'rgba(240,234,216,0.40)' }}>
                    {rightTzBadge}
                  </span>
                )}
                <p className="logistics-time">
                  {rightTime}
                  {rightDayOffset && <span className="logistics-day-offset">{rightDayOffset}</span>}
                </p>
              </div>
              {(rightLabel || rightTerminal) && (
                <p className="logistics-time-label logistics-time-label-parts">
                  {rightLabel && <span>{rightLabel}</span>}
                  {rightTerminal && <span>{rightTerminal}</span>}
                </p>
              )}
              {rightDate && <p className="logistics-date">{rightDate}</p>}
            </div>
          </div>
        )}

        {detailLine.length > 0 && (
          <p className="logistics-detail-line">
            {detailLine.map((item) => <span key={item}>{item}</span>)}
          </p>
        )}

        <CardConditions lines={conditions} variant="transit" reading={conditionsReading} arrived={conditionsArrived} />

        {(footerLeft || footerRight || costLine) && (
          <div className="logistics-transit-footer">
            <div ref={lineRef} className="logistics-footer-line" />
            {(footerLeft || footerRight) && (
              <div className="logistics-footer-row">
                {footerLeft ? (
                  <span className="logistics-footer-label">{footerLeft}</span>
                ) : <span />}
                {footerRight ? (
                  <span className="logistics-footer-value">{footerRight}</span>
                ) : <span />}
              </div>
            )}
            {costLine && (
              <div
                className="logistics-footer-row"
                style={(footerLeft || footerRight) ? { marginTop: 6 } : undefined}
              >
                <span className="logistics-footer-label">COST</span>
                {/* Non-gold: the ticket's one gold accent is already spent on the booking ref above. */}
                <span className="logistics-footer-value" style={{ color: 'var(--cream-dim)' }}>{costLine}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </button>
  );
}
