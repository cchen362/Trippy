import { useMemo, useRef, useState } from 'react';
import AddBookingModal from './AddBookingModal.jsx';
import BookingSheet from './BookingSheet.jsx';
import DocumentViewer from '../documents/DocumentViewer.jsx';
import ExpenseSheet from '../expenses/ExpenseSheet.jsx';
import { bookingCostDefaults } from '../expenses/bookingCostDefaults.js';
import { bookingsApi } from '../../services/bookingsApi.js';
import { fileToInput } from '../../services/importApi.js';
import { useCollaboration } from '../../hooks/useCollaboration.js';
import { useAuth } from '../../context/AuthContext.jsx';

// The booking sheet with everything it opens: documents, the cost sheet, the edit form, delete. Logistics and
// Today (Plan 41 section 3.8) both open it, so it behaves the same from either tab. The caller owns which booking
// is open (`booking`, a snapshot from the tap, re-read here from the live `bookings`) and the per-route stores the
// sheet reads (`expensesState`, `documentFacts`: neither is ever lifted into TripPage, Plan 20 owner decision).
export default function BookingSheetHost({
  tripId,
  booking,
  onSelect,
  bookings,
  journeys = [],
  bookingActions,
  refresh,
  expensesState,
  documentFacts,
  defaultCurrency,
}) {
  const { updateBooking, deleteBooking, saving, lookupHotels, lookupHotelDetails, lookupFlight, lookupCities } = bookingActions;
  const { user } = useAuth();
  const collaboration = useCollaboration(tripId);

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

  // Opening another booking (a card, a leg from the ladder, D-40-24) replaces the sheet's content: the delete and
  // remove confirmations of the booking being left do not carry over. Reset while rendering, so no frame shows them.
  const openId = booking?.id ?? null;
  const [shownId, setShownId] = useState(openId);
  if (openId !== shownId) {
    setShownId(openId);
    setConfirmDelete(false);
    setDeleteError(null);
    setConfirmDocUrl(null);
    setAttachError(null);
  }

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

  const bookingsById = useMemo(() => Object.fromEntries(bookings.map((b) => [b.id, b])), [bookings]);

  // `booking` is a snapshot from the moment it was tapped; re-derive from the live `bookings`
  // list so a newly attached/removed document appears without closing the sheet.
  const liveSelected = booking ? bookings.find((b) => b.id === booking.id) || booking : null;
  const selectedJourney = liveSelected
    ? journeys.find((j) => j.legIds.includes(liveSelected.id)) || null
    : null;

  const closeSheet = () => onSelect(null);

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

  const handleDeleteBooking = async (deleteExpenseIds = []) => {
    setDeleteError(null);
    try {
      await deleteBooking(liveSelected.id, deleteExpenseIds);
      // Surviving linked costs are now unlinked (booking_id set to NULL server-side) —
      // the caller owns its own useExpenses store, so refresh it alongside the trip.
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
    <>
      {liveSelected && (
        <BookingSheet
          booking={liveSelected}
          journey={selectedJourney}
          bookingsById={bookingsById}
          onClose={closeSheet}
          onOpenLeg={onSelect}
          onEdit={() => {
            setEditing(liveSelected);
            onSelect(null);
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
    </>
  );
}
