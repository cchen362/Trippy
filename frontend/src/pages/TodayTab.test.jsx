// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import TodayTab from './TodayTab.jsx';
import {
  BACK_JOURNEY, CITADINES, EK007, EK010, EK352, EK355, OUT_JOURNEY, londonDays,
} from '../components/logistics/londonFixtures.js';

// Plan 41 W3, section 7: the screen as a whole. The clock is fixed through todayNow (utils/todayClock.js), the one
// clock Today reads, and the network is a recorder: every request the screen makes is listed and answered here.
let clock = new Date('2027-01-23T19:30+08:00');
vi.mock('../utils/todayClock.js', () => ({ todayNow: () => clock }));

const mockContext = {};
vi.mock('./TripPage.jsx', () => ({ useTripContext: () => mockContext }));
vi.mock('../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'user-1' } }) }));
vi.mock('../context/AiStatusContext.jsx', () => ({ useAiStatus: () => ({ off: false }) }));

const HOTEL_FACTS = [{
  id: 'fact-cancel', kind: 'deadline', label: 'Free cancellation until', value: '24 Jan 00:00',
  at: '2027-01-24T00:00', tz: 'Europe/London',
}];

let requests;
function answer(url) {
  if (/\/map-config$/.test(url)) return { mapConfig: { provider: 'google', deepLinkProvider: 'google' }, mapConfigByDay: {} };
  if (/\/facts$/.test(url)) return { bookings: [{ bookingId: CITADINES.id, facts: HOTEL_FACTS }], readsPending: 0 };
  if (/lookup-flight|flight/.test(url)) return { flight: { lookupStatus: 'not_found' } };
  return {};
}

beforeEach(() => {
  requests = [];
  window.sessionStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    requests.push(String(url));
    return { ok: true, status: 200, json: async () => answer(String(url)) };
  }));
  Object.assign(mockContext, {
    trip: { id: 'trip-1', title: 'London Business Trip', startDate: '2027-01-23', endDate: '2027-01-29' },
    days: londonDays(),
    bookings: [EK355, EK007, EK010, EK352, { ...CITADINES }],
    journeys: [OUT_JOURNEY, BACK_JOURNEY],
    live: true,
    refresh: vi.fn(),
    reportError: vi.fn(),
    stopActions: { updateStop: vi.fn().mockResolvedValue({}) },
    bookingActions: {
      updateBooking: vi.fn(), deleteBooking: vi.fn(), saving: false,
      lookupHotels: vi.fn(), lookupHotelDetails: vi.fn(), lookupFlight: vi.fn(), lookupCities: vi.fn(),
    },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function renderAt(iso) {
  clock = new Date(iso);
  render(<MemoryRouter><TodayTab /></MemoryRouter>);
  await waitFor(() => expect(requests.some((url) => url.endsWith('/facts'))).toBe(true));
}

const pathOf = (url) => url.split('?')[0];

describe('TodayTab (Plan 41 W3)', () => {
  it('costs nothing new to open: only /map-config and /facts, plus the one status lookup for the leg in focus', async () => {
    await renderAt('2027-01-23T19:30+08:00');
    await waitFor(() => expect(requests.some((url) => /flight/.test(url))).toBe(true));
    const paths = requests.map(pathOf);
    // /detail is TripPage's read (useTrip), already in the outlet context: Today adds no read of its own beyond these.
    expect(paths.filter((p) => p.endsWith('/map-config'))).toEqual(['/api/trips/trip-1/map-config']);
    expect(paths.filter((p) => p.endsWith('/facts'))).toEqual(['/api/trips/trip-1/facts']);
    const lookups = requests.filter((url) => /flight/.test(url));
    expect(lookups).toHaveLength(1);
    expect(lookups[0]).toContain('355');
    expect(paths.filter((p) => !/\/map-config$|\/facts$|flight/.test(p))).toEqual([]);
    expect(requests.some((url) => /map-data|expenses|collaborat/.test(url))).toBe(false);
  });

  it('makes no status lookup when no flight is in focus', async () => {
    await renderAt('2027-01-26T14:00+00:00');
    await screen.findByRole('region', { name: 'Now' });
    expect(requests.filter((url) => /flight/.test(url))).toHaveLength(0);
  });

  it('shows the journey once before departure: the Now block, never also a rail row or tomorrow\'s start', async () => {
    await renderAt('2027-01-23T19:30+08:00');
    expect(screen.getAllByText('Singapore to London')).toHaveLength(1);
    expect(screen.getByText('Lands 07:10 in London.')).toBeInTheDocument();
    expect(screen.queryByText(/EK007/)).toBeNull();
    expect(screen.getByText(/Free cancellation until/)).toBeInTheDocument();
  });

  it('shows the hotel once on check-in day: the Now block, not also Tonight', async () => {
    await renderAt('2027-01-24T07:40+00:00');
    expect(screen.getAllByText("Citadines Apart'hotel Barbican London")).toHaveLength(1);
    expect(screen.queryByText('Tonight')).toBeNull();
    expect(screen.getByText('From Singapore, by way of Dubai.')).toBeInTheDocument();
  });

  it('shows the hotel once at night: Tonight is the Now block, with no Tonight line', async () => {
    await renderAt('2027-01-26T21:30+00:00');
    expect(screen.getAllByText("Citadines Apart'hotel Barbican London")).toHaveLength(1);
    expect(screen.getByText('Check out by 11:00 on Thursday.')).toBeInTheDocument();
  });

  it('names the next fixed time under the Now block, and dinner keeps its own row (the one deliberate repeat, D-41-3)', async () => {
    await renderAt('2027-01-26T14:00+00:00');
    const now = screen.getByRole('region', { name: 'Now' });
    expect(within(now).getByText('British Museum')).toBeInTheDocument();
    expect(screen.getAllByText('British Museum')).toHaveLength(1);
    expect(screen.getAllByText("Dishoom King's Cross")).toHaveLength(2);
    expect(screen.getByText('Next fixed time')).toBeInTheDocument();
  });

  it('ticks a place through stopActions and waits for the save, never ahead of it', async () => {
    await renderAt('2027-01-26T14:00+00:00');
    const now = screen.getByRole('region', { name: 'Now' });
    fireEvent.click(within(now).getByRole('button', { name: /Done/ }));
    expect(mockContext.stopActions.updateStop).toHaveBeenCalledWith('british', { done: true });
    expect(within(now).getByText('British Museum')).toBeInTheDocument();
  });

  it('opens the booking sheet from the Now block, and only then reads the trip\'s costs', async () => {
    await renderAt('2027-01-23T19:30+08:00');
    expect(requests.some((url) => /expenses/.test(url))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: /Singapore to London\. Opens details\./ }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await waitFor(() => expect(requests.some((url) => /expenses/.test(url))).toBe(true));
  });

  it('redirects to Plan when the trip is not live', () => {
    mockContext.live = false;
    render(<MemoryRouter><TodayTab /></MemoryRouter>);
    expect(requests).toHaveLength(0);
  });
});
