// @vitest-environment jsdom
//
// Shell-preservation test: proves the outlet-only Suspense altitude keeps TopBar
// and BottomNav mounted while a nested tab route's lazy chunk is still resolving.
// Approach: mount the REAL TripPage with its hook stack mocked (useTrip loaded,
// useStops/useBookings/useCopilot/useDiscovery stubbed) — this exercises the actual
// production JSX (main > ChunkErrorBoundary > Suspense > Outlet), not a re-typed
// stand-in, per the plan's "attempt the real TripPage version first" instruction.
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, Route, Routes, useOutletContext } from 'react-router-dom';
import { lazy, useState } from 'react';
import ModalShell from '../components/shell/ModalShell.jsx';

afterEach(cleanup);

// Hoisted so the vi.mock factories below (which run before module-scope
// `const`s would normally be initialized) can reference them. mockUseTrip and
// mockDiscover are stable references across renders within a test, letting
// individual tests override useTrip's return value and assert on discover()
// calls — the previous inline-factory mocks couldn't do either.
const { mockUseTrip, mockDiscover, mockAi, mockRemoveTrip, mockSaved, mockUseSavedPlaces } = vi.hoisted(() => ({
  mockSaved: { entries: null },
  mockUseSavedPlaces: vi.fn(),
  mockUseTrip: vi.fn(),
  mockDiscover: vi.fn(),
  mockAi: { value: null },
  mockRemoveTrip: vi.fn(),
}));

const AI_ON = { status: { state: 'on', upcoming: [], tripsWithoutCountry: [] }, settled: true, off: false, busy: false, actionError: null, refresh: vi.fn(), reportRefusal: vi.fn(), pause: vi.fn(), resume: vi.fn() };

const DEFAULT_TRIP_STATE = {
  detail: { trip: {}, days: [], bookings: [] },
  trip: {
    id: 'trip-1',
    title: 'Shanghai Loop',
    startDate: '2020-01-01',
    endDate: '2020-01-05',
    ownerId: 'u1',
  },
  days: [],
  bookings: [],
  activeDayId: null,
  setActiveDayId: vi.fn(),
  activeDay: null,
  loading: false,
  error: null,
  refresh: vi.fn(),
};

beforeEach(() => {
  mockUseTrip.mockReturnValue(DEFAULT_TRIP_STATE);
  mockDiscover.mockClear();
  AI_ON.refresh.mockClear();
  mockAi.value = AI_ON;
  mockUseSavedPlaces.mockReset().mockReturnValue(mockSaved);
});

vi.mock('../context/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { id: 'u1', is_admin: false }, needsSetup: false, loading: false }),
}));

vi.mock('../context/AiStatusContext.jsx', () => ({ useAiStatus: () => mockAi.value }));

vi.mock('../hooks/useTrip.js', () => ({
  useTrip: (...args) => mockUseTrip(...args),
}));

vi.mock('../hooks/useStops.js', () => ({
  useStops: () => ({ saving: false, createStop: vi.fn(), updateStop: vi.fn(), deleteStop: vi.fn(), reorderStops: vi.fn() }),
}));

vi.mock('../hooks/useBookings.js', () => ({
  useBookings: () => ({
    saving: false,
    createBooking: vi.fn(),
    updateBooking: vi.fn(),
    deleteBooking: vi.fn(),
    lookupHotels: vi.fn(),
    lookupHotelDetails: vi.fn(),
    lookupFlight: vi.fn(),
    lookupCities: vi.fn(),
  }),
}));

vi.mock('../hooks/useCopilot.js', () => ({
  useCopilot: () => ({
    messages: [], streaming: false, streamingText: '', activeTool: null, proposals: [], error: null,
    send: vi.fn(), applyProposal: vi.fn(), rejectProposal: vi.fn(), cancel: vi.fn(), clear: vi.fn(),
  }),
}));

vi.mock('../hooks/useDiscovery.js', () => ({
  useDiscovery: () => ({
    discover: mockDiscover, showMore: vi.fn(), getDestination: vi.fn(() => ({})), isAnyLoading: false, reset: vi.fn(),
  }),
}));

vi.mock('../hooks/useSavedPlaces.js', () => ({ useSavedPlaces: (...args) => mockUseSavedPlaces(...args) }));

vi.mock('../services/tripsApi.js', () => ({
  tripsApi: { remove: mockRemoveTrip, update: vi.fn(), detail: vi.fn() },
}));

vi.mock('../services/bookingsApi.js', () => ({
  bookingsApi: { lookupCities: vi.fn() },
}));

const TripPage = (await import('./TripPage.jsx')).default;

// A lazy child that never resolves within the test's lifetime — simulates a
// chunk still in flight, so the Suspense fallback stays showing indefinitely.
function makeForeverSuspendingLazy() {
  return lazy(() => new Promise(() => {}));
}

describe('TripPage — nested outlet Suspense preserves the trip shell', () => {
  it('keeps TopBar and BottomNav mounted while the outlet content is still suspended', async () => {
    const NeverResolves = makeForeverSuspendingLazy();

    render(
      <MemoryRouter initialEntries={['/trips/trip-1/plan']}>
        <Routes>
          <Route path="/trips/:tripId" element={<TripPage />}>
            <Route path="plan" element={<NeverResolves />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    // TopBar renders the trip title.
    expect(await screen.findByText('Shanghai Loop')).toBeInTheDocument();
    // BottomNav's tab labels stay present around the suspended outlet.
    expect(screen.getByText('Plan')).toBeInTheDocument();
    expect(screen.getByText('Logistics')).toBeInTheDocument();
    expect(screen.getByText('Map')).toBeInTheDocument();
    // TripPage's own Suspense (wrapping the whole <Outlet/>) is what catches the
    // suspension — its fallback (TabLoadingFallback, "Loading") is what shows.
    expect(screen.getByText('Loading')).toBeInTheDocument();
  });
});

describe('TripPage — discovery pre-warm respects Discovery-only country trust (Plan 26 W4.2, F-26-10)', () => {
  it('pre-warms with a null country when the day\'s country evidence names a different city than the day', async () => {
    mockUseTrip.mockReturnValue({
      ...DEFAULT_TRIP_STATE,
      days: [{
        id: 'day-1',
        resolvedCity: 'Okinawa',
        city: 'Okinawa',
        resolvedCountry: 'CN',
        resolvedCountryEvidenceCity: 'Shanghai',
      }],
    });

    render(
      <MemoryRouter initialEntries={['/trips/trip-1/plan']}>
        <Routes>
          <Route path="/trips/:tripId" element={<TripPage />}>
            <Route path="plan" element={<div>Plan stub</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    await screen.findByText('Shanghai Loop');
    await waitFor(() => expect(mockDiscover).toHaveBeenCalledWith('Okinawa', null));
  });

  // Regression guard: a rejected days[0] country must not fall through to
  // trip.destinationCountries[0] — which, for a real trip, is typically the
  // exact country that was just rejected (a Shanghai-titled trip's
  // destinationCountries[0] is 'CN', the same value discoveryCountryForDay
  // just dropped for the 冲绳 day).
  it('does not fall through to trip.destinationCountries when the day\'s own country is rejected', async () => {
    mockUseTrip.mockReturnValue({
      ...DEFAULT_TRIP_STATE,
      trip: { ...DEFAULT_TRIP_STATE.trip, destinationCountries: ['CN'] },
      days: [{
        id: 'day-1',
        resolvedCity: 'Okinawa',
        city: 'Okinawa',
        resolvedCountry: 'CN',
        resolvedCountryEvidenceCity: 'Shanghai',
      }],
    });

    render(
      <MemoryRouter initialEntries={['/trips/trip-1/plan']}>
        <Routes>
          <Route path="/trips/:tripId" element={<TripPage />}>
            <Route path="plan" element={<div>Plan stub</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    await screen.findByText('Shanghai Loop');
    await waitFor(() => expect(mockDiscover).toHaveBeenCalledWith('Okinawa', null));
    expect(mockDiscover).not.toHaveBeenCalledWith('Okinawa', 'CN');
  });
});

describe('TripPage — the co-pilot button hides while a sheet is open (D-40-37)', () => {
  it('is absent while a sheet is open and returns after it closes', async () => {
    function SheetOutlet() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>Open sheet</button>
          <ModalShell open={open} onRequestClose={() => setOpen(false)} headline="Test sheet">
            <p>Sheet body</p>
          </ModalShell>
        </>
      );
    }

    render(
      <MemoryRouter initialEntries={['/trips/trip-1/plan']}>
        <Routes>
          <Route path="/trips/:tripId" element={<TripPage />}>
            <Route path="plan" element={<SheetOutlet />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByRole('button', { name: 'Open co-pilot' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Open sheet' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open co-pilot' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(await screen.findByRole('button', { name: 'Open co-pilot' })).toBeInTheDocument();
  });
});

describe('TripPage — the shared banner words a failed save through friendlyError (Plan 41 F-41-45)', () => {
  it('shows the connection line, not the browser\'s "Failed to fetch", when a save fails offline', async () => {
    function FailingOutlet() {
      const { reportError } = useOutletContext();
      return (
        <button type="button" onClick={() => reportError(Object.assign(new Error('Failed to fetch'), { code: 'NETWORK_ERROR' }))}>
          Save offline
        </button>
      );
    }

    render(
      <MemoryRouter initialEntries={['/trips/trip-1/plan']}>
        <Routes>
          <Route path="/trips/:tripId" element={<TripPage />}>
            <Route path="plan" element={<FailingOutlet />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Save offline' }));
    expect(await screen.findByText("Can't reach Trippy right now. Check your connection and try again.")).toBeInTheDocument();
    expect(screen.queryByText('Failed to fetch')).not.toBeInTheDocument();
  });
});

describe('TripPage — a paused AI (Plan 43)', () => {
  const DAY = { id: 'day-1', city: 'Taipei', resolvedCity: 'Taipei', resolvedCountry: 'TW', resolvedCountryEvidenceCity: 'Taipei' };
  const page = () => (
    <MemoryRouter initialEntries={['/trips/trip-1/plan']}>
      <Routes>
        <Route path="/" element={<div>Trips home stub</div>} />
        <Route path="/trips/:tripId" element={<TripPage />}>
          <Route path="plan" element={<div>Plan stub</div>} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
  const LOCKED = { ...AI_ON, off: true, status: { ...AI_ON.status, state: 'locked', reason: 'region', place: 'China', lockedUntilDate: '2027-02-09' } };

  it('sends the day-1 Discovery request only once the status is known to be on', async () => {
    mockUseTrip.mockReturnValue({ ...DEFAULT_TRIP_STATE, days: [DAY] });
    mockAi.value = { ...AI_ON, status: null, settled: false };
    const { rerender } = render(page());
    await screen.findByText('Shanghai Loop');
    expect(mockDiscover).not.toHaveBeenCalled();

    mockAi.value = LOCKED;
    rerender(page());
    expect(mockDiscover).not.toHaveBeenCalled();

    mockAi.value = AI_ON;
    rerender(page());
    await waitFor(() => expect(mockDiscover).toHaveBeenCalledTimes(1));
  });

  it('marks the co-pilot button while AI is off, and only then', async () => {
    mockAi.value = LOCKED;
    const { rerender } = render(page());
    expect(await screen.findByRole('button', { name: 'Open co-pilot. AI is paused.' })).toBeInTheDocument();
    mockAi.value = AI_ON;
    rerender(page());
    expect(screen.getByRole('button', { name: 'Open co-pilot' })).toBeInTheDocument();
  });

  it('asks for the status again when the trip is reloaded after a change, not on the first load', async () => {
    const { rerender } = render(page());
    await screen.findByText('Shanghai Loop');
    expect(AI_ON.refresh).not.toHaveBeenCalled();
    mockUseTrip.mockReturnValue({ ...DEFAULT_TRIP_STATE, detail: { trip: {}, days: [], bookings: [] } });
    rerender(page());
    expect(AI_ON.refresh).toHaveBeenCalledTimes(1);
  });

  it('asks for the status again after the trip is deleted (D-43-9)', async () => {
    mockRemoveTrip.mockResolvedValue({});
    render(page());
    fireEvent.click(await screen.findByRole('button', { name: 'Edit trip settings' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete trip' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }));
    expect(await screen.findByText('Trips home stub')).toBeInTheDocument();
    expect(AI_ON.refresh).toHaveBeenCalledTimes(1);
  });
});

describe('TripPage — saved places in the outlet context (Plan 44)', () => {
  it('hands the tabs one namespaced `saved` object, never flat-spread', async () => {
    const detail = { trip: {}, days: [], bookings: [] };
    mockUseTrip.mockReturnValue({ ...DEFAULT_TRIP_STATE, detail });
    let context;
    function ContextOutlet() {
      context = useOutletContext();
      return <p>outlet</p>;
    }

    render(
      <MemoryRouter initialEntries={['/trips/trip-1/plan']}>
        <Routes>
          <Route path="/trips/:tripId" element={<TripPage />}>
            <Route path="plan" element={<ContextOutlet />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    await screen.findByText('outlet');
    expect(context.saved).toBe(mockSaved);
    expect(context).not.toHaveProperty('entries');
    expect(mockUseSavedPlaces).toHaveBeenCalledWith('trip-1', detail);
  });
});
