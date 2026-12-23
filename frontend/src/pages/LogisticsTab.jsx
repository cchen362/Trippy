import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import AddBookingModal from '../components/logistics/AddBookingModal.jsx';
import FlightBookingCard from '../components/logistics/FlightBookingCard.jsx';
import TrainBookingCard from '../components/logistics/TrainBookingCard.jsx';
import HotelBookingCard from '../components/logistics/HotelBookingCard.jsx';
import OtherBookingCard from '../components/logistics/OtherBookingCard.jsx';
import CaptureFlow from '../components/import/CaptureFlow.jsx';
import ErrorBanner from '../components/common/ErrorBanner.jsx';
import BookingSheetHost from '../components/logistics/BookingSheetHost.jsx';
import JourneyCard from '../components/logistics/JourneyCard.jsx';
import { sectionEntries } from '../components/logistics/sectionEntries.js';
import DueStrip from '../components/logistics/DueStrip.jsx';
import { currencyForCountry } from '../utils/currency.js';
import { useExpenses } from '../hooks/useExpenses.js';
import { useDocumentFacts } from '../hooks/useDocumentFacts.js';
import { useWhenAiReturns } from '../hooks/useWhenAiReturns.js';
import { useTripContext } from './TripPage.jsx';

const CARD_BY_TYPE = {
  flight: FlightBookingCard,
  train: TrainBookingCard,
  hotel: HotelBookingCard,
};

function groupBookings(bookings) {
  return {
    flight: bookings.filter((b) => b.type === 'flight'),
    train: bookings.filter((b) => b.type === 'train'),
    hotel: bookings.filter((b) => b.type === 'hotel'),
    other: bookings.filter((b) => !['flight', 'train', 'hotel'].includes(b.type)),
  };
}

function sectionGridClass(section) {
  if (section === 'train') return 'logistics-card-grid logistics-card-grid-wide';
  return 'logistics-card-grid logistics-card-grid-standard';
}

export default function LogisticsTab() {
  const {
    trip,
    bookings,
    journeys = [],
    activeDay,
    refresh,
    bookingActions,
  } = useTripContext();
  const {
    createBooking,
    saving,
    lookupHotels,
    lookupHotelDetails,
    lookupFlight,
    lookupCities,
  } = bookingActions;

  const expensesState = useExpenses(trip.id);
  const documentFacts = useDocumentFacts(trip.id);
  useWhenAiReturns(() => documentFacts.awaitReads(documentFacts.heldIds));

  const [addOpen, setAddOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [selectedBooking, setSelectedBooking] = useState(null);
  const location = useLocation();
  const navigate = useNavigate();
  const [importBanner, setImportBanner] = useState(location.state?.bannerMessage || null);

  const defaultCurrency = currencyForCountry(activeDay?.resolvedCountry) || expensesState.summaryCurrency || 'SGD';

  // Clear the navigation-state flag once read so a page refresh or revisit doesn't
  // resurface the same one-time import-failure message.
  useEffect(() => {
    if (location.state?.bannerMessage) {
      navigate(location.pathname, { replace: true, state: null });
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const grouped = useMemo(() => groupBookings(bookings), [bookings]);
  const bookingsById = useMemo(() => Object.fromEntries(bookings.map((b) => [b.id, b])), [bookings]);
  const sectionEntriesFor = (section) => (
    section === 'flight' || section === 'train'
      ? sectionEntries(grouped[section], journeys, bookingsById)
      : grouped[section].map((booking) => ({ kind: 'single', key: booking.id, booking }))
  );
  const sourceCount = new Set(bookings.map((b) => b.bookingSource).filter(Boolean)).size;

  const openBooking = (booking) => setSelectedBooking(booking);

  const handleCreateBooking = async (data) => {
    const result = await createBooking(data);
    // A composite create wrote an expense the local store hasn't seen — the trip
    // refresh inside createBooking only carries the booking-card badge.
    if (data.cost) await expensesState.refresh();
    documentFacts.refresh();
    return result;
  };

  return (
    <div className="space-y-8">
      <ErrorBanner message={importBanner} onDismiss={() => setImportBanner(null)} />

      {/* Header */}
      <section className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <p className="font-mono text-[11px] tracking-[0.3em] uppercase mb-2" style={{ color: 'var(--gold)' }}>
            Logistics
          </p>
          <h2 className="font-display italic text-5xl mb-2" style={{ color: 'var(--cream)' }}>
            Your bookings
          </h2>
          <p className="font-body text-xl" style={{ color: 'var(--cream-dim)' }}>
            {bookings.length === 0
              ? 'No bookings yet — add one to get started.'
              : sourceCount === 0
                ? `${bookings.length} booking${bookings.length === 1 ? '' : 's'}.`
                : `${bookings.length} booking${bookings.length === 1 ? '' : 's'} across ${sourceCount} source${sourceCount === 1 ? '' : 's'}.`}
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <button
            type="button"
            onClick={() => setCaptureOpen(true)}
            className="px-5 py-4 rounded-2xl font-mono text-xs tracking-[0.28em] uppercase"
            style={{ background: 'transparent', color: 'var(--gold)', border: '1px solid rgba(201,168,76,0.45)' }}
          >
            Import confirmations
          </button>
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="px-5 py-4 rounded-2xl font-mono text-xs tracking-[0.28em] uppercase"
            style={{ background: 'transparent', color: 'var(--cream-dim)', border: '1px solid rgba(240,234,216,0.14)' }}
          >
            Enter manually
          </button>
        </div>
      </section>

      <DueStrip bookings={bookings} factsByBooking={documentFacts.factsByBooking} />

      {/* Per-type sections */}
      {['flight', 'hotel', 'other', 'train'].map((section) => (
        grouped[section].length > 0 && (
          <section key={section}>
            <div className="mb-4">
              <h3 className="font-mono text-[11px] tracking-[0.28em] uppercase" style={{ color: 'var(--cream-mute)' }}>
                {section === 'other' ? 'Other' : `${section}s`}
                <span style={{ color: 'var(--cream-dim)' }}> &middot; {grouped[section].length}</span>
              </h3>
            </div>
            <div className={sectionGridClass(section)}>
              {sectionEntriesFor(section).map((entry) => {
                if (entry.kind === 'journey') {
                  return (
                    <JourneyCard
                      key={entry.key}
                      journey={entry.journey}
                      legs={entry.legs}
                      factsByBooking={documentFacts.factsByBooking}
                      readingStatus={documentFacts.readingStatus}
                      arrivedIds={documentFacts.arrivedIds}
                      onOpen={openBooking}
                    />
                  );
                }
                const { booking, minutes } = entry;
                const Card = CARD_BY_TYPE[booking.type] || OtherBookingCard;
                return (
                  <Card
                    key={booking.id}
                    booking={booking}
                    minutes={minutes}
                    facts={documentFacts.factsByBooking[booking.id]}
                    reading={documentFacts.readingStatus[booking.id]}
                    arrived={documentFacts.arrivedIds.includes(booking.id)}
                    onOpen={openBooking}
                  />
                );
              })}
            </div>
          </section>
        )
      ))}

      {/* Detail sheet, with the documents, costs, edit and delete it opens (shared with Today, Plan 41) */}
      <BookingSheetHost
        tripId={trip.id}
        booking={selectedBooking}
        onSelect={setSelectedBooking}
        bookings={bookings}
        journeys={journeys}
        bookingActions={bookingActions}
        refresh={refresh}
        expensesState={expensesState}
        documentFacts={documentFacts}
        defaultCurrency={defaultCurrency}
      />

      {/* Create modal */}
      <AddBookingModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onSubmit={handleCreateBooking}
        saving={saving}
        lookupHotels={lookupHotels}
        lookupHotelDetails={lookupHotelDetails}
        lookupFlight={lookupFlight}
        lookupCities={lookupCities}
        defaultCostCurrency={defaultCurrency}
      />

      {/* Capture flow — conditional mount so state resets cleanly every time it reopens */}
      {captureOpen && (
        <CaptureFlow
          open={captureOpen}
          onClose={() => setCaptureOpen(false)}
          onEnterManually={() => { setCaptureOpen(false); setAddOpen(true); }}
          tripId={trip.id}
          tripDates={{ startDate: trip.startDate, endDate: trip.endDate }}
          onConfirmed={async (createdBookings) => {
            await refresh();
            documentFacts.awaitReads((createdBookings || []).map((b) => b.id));
            setCaptureOpen(false);
          }}
          lookupHotels={lookupHotels}
          lookupHotelDetails={lookupHotelDetails}
          lookupFlight={lookupFlight}
          lookupCities={lookupCities}
        />
      )}
    </div>
  );
}
