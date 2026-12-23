// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import LogisticsTab from './LogisticsTab.jsx';
import { factsApi } from '../services/factsApi.js';
import {
  EK355, EK007, OUT_JOURNEY, EK010, EK352, BACK_JOURNEY, CITADINES, LOWCOST_A,
} from '../components/logistics/londonFixtures.js';

const ticket = { url: '/api/docs/t-1', mediaType: 'application/pdf', filename: 'Ticket.pdf', key: 'attachment:1', source: 'attachment' };

const mockContext = {
  trip: { id: 'trip-1', startDate: '2027-01-23', endDate: '2027-01-29' },
  bookings: [],
  journeys: [],
  activeDay: { id: 'day-1' },
  refresh: vi.fn(),
  bookingActions: {
    createBooking: vi.fn(), updateBooking: vi.fn(), deleteBooking: vi.fn(), saving: false,
    lookupHotels: vi.fn(), lookupHotelDetails: vi.fn(), lookupFlight: vi.fn(), lookupCities: vi.fn(),
  },
};

vi.mock('./TripPage.jsx', () => ({ useTripContext: () => mockContext }));
vi.mock('../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'user-1' } }) }));
vi.mock('../context/AiStatusContext.jsx', () => ({ useAiStatus: () => ({ off: false }) }));
vi.mock('../hooks/useExpenses.js', () => ({
  useExpenses: () => ({ expenses: [], summaryCurrency: 'SGD', saving: false, refresh: vi.fn() }),
}));
vi.mock('../hooks/useCollaboration.js', () => ({ useCollaboration: () => ({ owner: null, collaborators: [] }) }));
vi.mock('../services/factsApi.js', () => ({ factsApi: { list: vi.fn() } }));
vi.mock('../services/bookingsApi.js', () => ({ bookingsApi: { addAttachment: vi.fn(), removeAttachment: vi.fn() } }));
vi.mock('../services/importApi.js', () => ({ fileToInput: vi.fn() }));
vi.mock('../components/logistics/AddBookingModal.jsx', () => ({ default: () => null }));
vi.mock('../components/import/CaptureFlow.jsx', () => ({ default: () => null }));
vi.mock('../components/expenses/ExpenseSheet.jsx', () => ({ default: () => null }));

beforeEach(() => {
  vi.clearAllMocks();
  factsApi.list.mockResolvedValue({ bookings: [], readsPending: 0 });
  mockContext.bookings = [EK355, EK007, EK010, EK352, CITADINES, LOWCOST_A];
  mockContext.journeys = [
    OUT_JOURNEY, BACK_JOURNEY,
    { id: 'ak706', type: 'flight', legIds: ['ak706'], legs: [{ id: 'ak706', minutes: 65 }], layovers: [] },
  ];
});

afterEach(cleanup);

async function renderTab() {
  render(<MemoryRouter><LogisticsTab /></MemoryRouter>);
  await waitFor(() => expect(factsApi.list).toHaveBeenCalled());
}

describe('LogisticsTab — journeys (Plan 40 W3)', () => {
  it('draws two journey cards for the four London legs and one single card, with the count of bookings', async () => {
    await renderTab();
    expect(document.querySelectorAll('article.logistics-journey-card')).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: /^Flight booking:/ })).toHaveLength(1);
    expect(screen.getByRole('heading', { name: /flights/i }).textContent).toContain('5');
    expect(screen.getByText('18h 10m')).toBeInTheDocument();
  });

  it('opens a leg\'s sheet from the journey card, then the other leg from the sheet, replacing the content', async () => {
    await renderTab();
    fireEvent.click(screen.getByRole('button', { name: 'EK 355, Singapore to Dubai. Opens details.' }));
    const first = screen.getByRole('dialog', { name: 'Singapore to Dubai' });
    expect(within(first).getByText('Emirates · EK 355')).toBeInTheDocument();
    expect(within(first).getByText('Flight 1 of 2 to London')).toBeInTheDocument();

    fireEvent.click(within(first).getByRole('button', { name: 'Open EK 007' }));
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    const second = screen.getByRole('dialog', { name: 'Dubai to London' });
    expect(within(second).getByText('Flight 2 of 2 from Singapore Changi')).toBeInTheDocument();
    expect(screen.queryByText('Singapore to Dubai')).toBeNull();
  });

  it('opens a hotel sheet with its room type and no empty rows', async () => {
    await renderTab();
    fireEvent.click(screen.getByRole('button', { name: /^Hotel booking:/ }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('Classic double, breakfast included');
    expect(dialog.textContent).toContain('4 nights');
    expect(dialog.textContent).not.toContain('Phone');
  });

  it('closes the sheet on its X and on Escape, not on a tap outside (Plan 18 D1)', async () => {
    await renderTab();
    fireEvent.click(screen.getByRole('button', { name: /^Hotel booking:/ }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(dialog.parentElement);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Escape inside the document viewer closes the viewer only, leaving the sheet open', async () => {
    mockContext.bookings = [{ ...CITADINES, documents: [ticket] }];
    mockContext.journeys = [];
    await renderTab();
    fireEvent.click(screen.getByRole('button', { name: /^Hotel booking:/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Ticket.pdf' }));
    expect(screen.getByRole('dialog', { name: 'Ticket.pdf' })).toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Ticket.pdf' })).toBeNull();
    expect(screen.getByRole('dialog', { name: CITADINES.title })).toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('draws single cards when the server sends no journeys', async () => {
    mockContext.journeys = [];
    await renderTab();
    expect(document.querySelectorAll('article.logistics-journey-card')).toHaveLength(0);
    expect(screen.getAllByRole('button', { name: /^Flight booking:/ })).toHaveLength(5);
  });
});
