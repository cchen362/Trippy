import ExtractedBookingCard from './ExtractedBookingCard.jsx';

export default function ExtractionReview({
  extraction,
  draftBookings,
  onToggleIncluded,
  onEditCard,
  onExtendTrip,
  onExtendTripStart,
  onRetry,
  submitError,
  tripEndDate,
  tripStartDate,
}) {
  const isEmpty = !extraction.isTravelRelated || extraction.bookings.length === 0;

  if (isEmpty) {
    return (
      <div className="text-center py-12">
        <h3 className="font-display italic text-2xl mb-3" style={{ color: 'var(--cream)' }}>
          {extraction.isTravelRelated ? "We couldn't find any bookings in that." : "This doesn't look like travel."}
        </h3>
        <p className="font-body text-lg mb-6" style={{ color: 'var(--cream-dim)' }}>
          {extraction.summary}
        </p>
        {/* D-47-28 (Plan 47): Import will read a plan's places too. Until W5 is built, the co-pilot is their way into a trip. */}
        {extraction.isTravelRelated && (
          <p className="font-body text-lg mb-6" style={{ color: 'var(--cream-dim)' }}>
            Import takes bookings only. If there are places in it for your days, paste them to the co-pilot.
          </p>
        )}
        <button type="button" onClick={onRetry} className="modal-action">
          Try Again
        </button>
      </div>
    );
  }

  return (
    <>
      <p className="font-body text-lg mb-6" style={{ color: 'var(--cream-dim)' }}>
        {extraction.summary}
      </p>

      <div className="space-y-3">
        {draftBookings.map((draft) => (
          <ExtractedBookingCard
            key={draft.localId}
            draft={draft}
            onToggleIncluded={onToggleIncluded}
            onEdit={onEditCard}
            onExtendTrip={onExtendTrip}
            tripEndDate={tripEndDate}
            onExtendTripStart={onExtendTripStart}
            tripStartDate={tripStartDate}
          />
        ))}
      </div>

      {submitError && (
        <p className="mt-4 font-mono text-xs" style={{ color: '#e05a5a' }}>
          {submitError}
        </p>
      )}
    </>
  );
}
