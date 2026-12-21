import BookingSheetHost from '../logistics/BookingSheetHost.jsx';
import { useExpenses } from '../../hooks/useExpenses.js';
import { currencyForCountry } from '../../utils/currency.js';

// Plan 41 section 3.8: Today opens the same booking sheet as Logistics, with the same documents, costs, edit and
// delete. TodayTab mounts this only once a booking has been opened, so the costs it reads (and their FX work, Plan 20)
// are never fetched just because Today was opened: mounting Today asks for /detail, /map-config and /facts only.
export default function TodayBookingSheet({ trip, day, booking, onSelect, bookings, journeys, bookingActions, refresh, documentFacts }) {
  const expensesState = useExpenses(trip.id);
  const defaultCurrency = currencyForCountry(day?.resolvedCountry) || expensesState.summaryCurrency || 'SGD';

  return (
    <BookingSheetHost
      tripId={trip.id}
      booking={booking}
      onSelect={onSelect}
      bookings={bookings}
      journeys={journeys}
      bookingActions={bookingActions}
      refresh={refresh}
      expensesState={expensesState}
      documentFacts={documentFacts}
      defaultCurrency={defaultCurrency}
    />
  );
}
