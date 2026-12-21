import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import AddBookingModal from '../components/logistics/AddBookingModal.jsx';
import FlightBookingCard from '../components/logistics/FlightBookingCard.jsx';
import TrainBookingCard from '../components/logistics/TrainBookingCard.jsx';
import HotelBookingCard from '../components/logistics/HotelBookingCard.jsx';
import OtherBookingCard from '../components/logistics/OtherBookingCard.jsx';
import CaptureFlow from '../components/import/CaptureFlow.jsx';
import DocumentViewer from '../components/documents/DocumentViewer.jsx';
import ErrorBanner from '../components/common/ErrorBanner.jsx';
import ExpenseSheet from '../components/expenses/ExpenseSheet.jsx';
import BookingSheet from '../components/logistics/BookingSheet.jsx';
import JourneyCard from '../components/logistics/JourneyCard.jsx';
import { sectionEntries } from '../components/logistics/sectionEntries.js';
import DueStrip from '../components/logistics/DueStrip.jsx';
import { bookingCostDefaults } from '../components/expenses/bookingCostDefaults.js';
import { bookingsApi } from '../services/bookingsApi.js';
import { fileToInput } from '../services/importApi.js';
import { currencyForCountry } from '../utils/currency.js';
import { useExpenses } from '../hooks/useExpenses.js';
import { useDocumentFacts } from '../hooks/useDocumentFacts.js';
import { useCollaboration } from '../hooks/useCollaboration.js';
import { useAuth } from '../context/AuthContext.jsx';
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
    updateBooking,
    deleteBooking,
    saving,
    lookupHotels,
    lookupHotelDetails,
    lookupFlight,
    lookupCities,
  } = bookingActions;

  const { user } = useAuth();
  const expensesState = useExpenses(trip.id);
  const documentFacts = useDocumentFacts(trip.id);
  const collaboration = useCollaboration(trip.id);

  const [addOpen, setAddOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [selectedBooking, setSelectedBooking] = useState(null);
  const [editing, setEditing] = useState(null);
  const [viewerDoc, setViewerDoc] = useState(null);
  const [viewerPage, setViewerPage] = useState(null);
  const [attaching, setAttaching] = useState(false);
  const [attachError, setAttachError] = useState(null);
  const [attachedNames, setAttachedNames] = useState({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteError, setDeleteError] = useState(null);
  const [confirmDocUrl, setConfirmDocUrl] = useState(null);
  const [removingDoc, setRemovingDoc] = useState(false);
  const [expenseSheetOpen, setExpenseSheetOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState(null);
  const [addCostBookingId, setAddCostBookingId] = useState(null);
  const fileInputRef = useRef(null);
  const location = useLocation();
  const navigate = useNavigate();
  const [importBanner, setImportBanner] = useState(location.state?.bannerMessage || null);

  const defaultCurrency = currencyForCountry(activeDay?.resolvedCountry) || expensesState.summaryCurrency || 'SGD';
  const collaboratorOptions = collaboration.owner
    ? [collaboration.owner, ...collaboration.collaborators]
    : collaboration.collaborators;

  // Memoised on the booking's primitive fields, not the booking object — `bookings`
  // gets a fresh identity on every trip refresh, and ExpenseSheet resets its form when
  // `defaults` changes identity, which would wipe an in-progress edit.
  const addCostBooking = addCostBookingId ? bookings.find((x) => x.id === addCostBookingId) : null;
  const addCostDefaults = useMemo(
    () => (addCostBooking ? bookingCostDefaults(addCostBooking, user?.id) : null),
    [addCostBooking?.id, addCostBooking?.type, addCostBooking?.title, user?.id], // eslint-disable-line react-hooks/exhaustive-deps
  );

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

  // selectedBooking is a snapshot from the moment its card was tapped; re-derive from the
  // live `bookings` list so a newly attached/removed document appears without closing the sheet.
  const liveSelected = selectedBooking
    ? bookings.find((b) => b.id === selectedBooking.id) || selectedBooking
    : null;

  const selectedJourney = liveSelected
    ? journeys.find((j) => j.legIds.includes(liveSelected.id)) || null
    : null;

  const closeSheet = () => {
    setSelectedBooking(null);
    setConfirmDelete(false);
    setDeleteError(null);
    setConfirmDocUrl(null);
    setAttachError(null);
  };

  // Opening a leg from the sheet replaces its content (D-40-24): the delete and remove confirmations
  // of the booking being left do not carry over to the one being opened.
  const openBooking = (booking) => {
    setConfirmDelete(false);
    setDeleteError(null);
    setConfirmDocUrl(null);
    setAttachError(null);
    setSelectedBooking(booking);
  };

  const linkedExpenses = liveSelected
    ? expensesState.expenses.filter((e) => e.bookingId === liveSelected.id)
    : [];

  const openAddCost = () => {
    setEditingExpense(null);
    setAddCostBookingId(liveSelected.id);
    setExpenseSheetOpen(true);
  };
  const openEditExpense = (expense) => {
    setEditingExpense(expense);
    setAddCostBookingId(null);
    setExpenseSheetOpen(true);
  };
  const closeExpenseSheet = () => {
    setExpenseSheetOpen(false);
    setEditingExpense(null);
    setAddCostBookingId(null);
  };

  const handleSaveExpense = async (payload) => {
    if (editingExpense) {
      await expensesState.updateExpense(editingExpense.id, payload);
    } else {
      await expensesState.createExpense(payload);
    }
    // Booking-card badges read expenseSummary off the trip-detail payload — refresh
    // it so "Add cost" flips to "Cost · …" without a full page reload.
    await refresh();
  };

  const handleDeleteExpense = async (expenseId) => {
    await expensesState.deleteExpense(expenseId);
    await refresh();
    closeExpenseSheet();
  };

  const handleCreateBooking = async (data) => {
    const result = await createBooking(data);
    // A composite create wrote an expense the local store hasn't seen — the trip
    // refresh inside createBooking only carries the booking-card badge.
    if (data.cost) await expensesState.refresh();
    documentFacts.refresh();
    return result;
  };

  const handleDeleteBooking = async (deleteExpenseIds = []) => {
    setDeleteError(null);
    try {
      await deleteBooking(liveSelected.id, deleteExpenseIds);
      // Surviving linked costs are now unlinked (booking_id set to NULL server-side) —
      // LogisticsTab owns its own useExpenses store, so refresh it alongside the trip.
      await expensesState.refresh();
      documentFacts.refresh();
      closeSheet();
    } catch (err) {
      // The server validates every expense id before its transaction opens, so a
      // failure means nothing at all was deleted. Re-sync the cost list: if the
      // cause was a cost deleted on another device, the stale row disappears from
      // the review instead of failing every retry. The dialog stays open with the
      // selection intact so the user can retry without losing context.
      setDeleteError(`${err.message || 'Could not delete this booking.'} Nothing was deleted.`);
      await expensesState.refresh();
    }
  };

  async function handleAttach(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !liveSelected) return;

    setAttachError(null);
    setAttaching(true);
    try {
      const input = await fileToInput(file);
      await bookingsApi.addAttachment(liveSelected.id, input);
      setAttachedNames((prev) => ({ ...prev, [liveSelected.id]: file.name }));
      await refresh();
      documentFacts.awaitReads([liveSelected.id]);
    } catch (err) {
      setAttachError(err.message);
    } finally {
      setAttaching(false);
    }
  }

  async function handleRemoveAttachment(doc) {
    setDeleteError(null);
    setRemovingDoc(true);
    try {
      const attachmentId = doc.url.split('/').pop();
      await bookingsApi.removeAttachment(liveSelected.id, attachmentId);
      setConfirmDocUrl(null);
      await refresh();
      documentFacts.refresh();
    } catch (err) {
      setDeleteError(err.message || 'Could not remove this document.');
      setConfirmDocUrl(null);
    } finally {
      setRemovingDoc(false);
    }
  }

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

      {/* Detail sheet */}
      {liveSelected && (
        <BookingSheet
          booking={liveSelected}
          journey={selectedJourney}
          bookingsById={bookingsById}
          onClose={closeSheet}
          onOpenLeg={openBooking}
          onEdit={() => {
            setEditing(liveSelected);
            setSelectedBooking(null);
          }}
          onOpenDocument={(doc, page) => { setViewerDoc(doc); setViewerPage(page); }}
          confirmDocUrl={confirmDocUrl}
          onAskRemoveDocument={(doc) => { setDeleteError(null); setConfirmDocUrl(doc.url); }}
          onCancelRemoveDocument={() => setConfirmDocUrl(null)}
          onRemoveDocument={handleRemoveAttachment}
          removingDoc={removingDoc}
          facts={documentFacts.factsByBooking[liveSelected.id]}
          reading={documentFacts.readingStatus[liveSelected.id]}
          readingName={attachedNames[liveSelected.id]}
          arrived={documentFacts.arrivedIds.includes(liveSelected.id)}
          expenses={linkedExpenses}
          onAddCost={openAddCost}
          onEditExpense={openEditExpense}
          fileInputRef={fileInputRef}
          onFileChange={handleAttach}
          attaching={attaching}
          attachError={attachError}
          saving={saving}
          confirmDelete={confirmDelete}
          deleteError={deleteError}
          onAskDelete={() => { setDeleteError(null); setConfirmDelete(true); }}
          onCancelDelete={() => { setConfirmDelete(false); setDeleteError(null); }}
          onConfirmDelete={handleDeleteBooking}
        />
      )}

      <DocumentViewer
        document={viewerDoc}
        page={viewerPage}
        onClose={() => { setViewerDoc(null); setViewerPage(null); }}
      />

      <ExpenseSheet
        open={expenseSheetOpen}
        onClose={closeExpenseSheet}
        expense={editingExpense}
        defaultCurrency={defaultCurrency}
        currentUserId={user?.id}
        collaborators={collaboratorOptions}
        bookings={bookings}
        allExpenses={expensesState.expenses}
        fixedBookingId={addCostBookingId}
        defaults={addCostDefaults}
        saving={expensesState.saving}
        onSave={handleSaveExpense}
        onDelete={handleDeleteExpense}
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

      {/* Edit modal — keyed on booking.id so React remounts (and resets form) when target changes */}
      {editing && (
        <AddBookingModal
          key={editing.id}
          open
          onClose={() => setEditing(null)}
          onSubmit={(data) => updateBooking(editing.id, data)}
          saving={saving}
          lookupHotels={lookupHotels}
          lookupHotelDetails={lookupHotelDetails}
          lookupFlight={lookupFlight}
          lookupCities={lookupCities}
          booking={editing}
        />
      )}

      {/* Capture flow — conditional mount so state resets cleanly every time it reopens */}
      {captureOpen && (
        <CaptureFlow
          open={captureOpen}
          onClose={() => setCaptureOpen(false)}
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
