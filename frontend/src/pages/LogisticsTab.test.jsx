// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import LogisticsTab from './LogisticsTab.jsx';
import { factsApi } from '../services/factsApi.js';
import { bookingsApi } from '../services/bookingsApi.js';
import { browserPictures } from '../utils/pictureFile.js';

const hotel = {
  id: 'b-hotel',
  type: 'hotel',
  title: 'Marina Hotel',
  documents: [
    { url: '/api/docs/hotel-1', mediaType: 'application/pdf', filename: 'Hotel.pdf', key: 'artifactFile:1', source: 'import' },
    { url: '/api/docs/att-2', mediaType: 'image/png', filename: '', key: 'attachment:2', source: 'attachment' },
  ],
};
const flight = { id: 'b-flight', type: 'flight', title: 'SQ 12', documents: [] };

const mockContext = {
  trip: { id: 'trip-1', startDate: '2026-06-08', endDate: '2026-06-12' },
  bookings: [hotel, flight],
  activeDay: { id: 'day-1' },
  refresh: vi.fn(),
  bookingActions: {
    createBooking: vi.fn(),
    updateBooking: vi.fn(),
    deleteBooking: vi.fn(),
    saving: false,
    lookupHotels: vi.fn(),
    lookupHotelDetails: vi.fn(),
    lookupFlight: vi.fn(),
    lookupCities: vi.fn(),
  },
};

vi.mock('./TripPage.jsx', () => ({ useTripContext: () => mockContext }));
vi.mock('../context/AuthContext.jsx', () => ({ useAuth: () => ({ user: { id: 'user-1' } }) }));
const mockAi = { value: { off: false } };
vi.mock('../context/AiStatusContext.jsx', () => ({ useAiStatus: () => mockAi.value }));
vi.mock('../hooks/useExpenses.js', () => ({
  useExpenses: () => ({ expenses: [], summaryCurrency: 'SGD', saving: false, refresh: vi.fn() }),
}));
vi.mock('../hooks/useCollaboration.js', () => ({
  useCollaboration: () => ({ owner: null, collaborators: [] }),
}));
vi.mock('../services/factsApi.js', () => ({ factsApi: { list: vi.fn() } }));
vi.mock('../services/bookingsApi.js', () => ({
  bookingsApi: { addAttachment: vi.fn(), removeAttachment: vi.fn() },
}));

// The cards, modals and expense sheet have their own suites; here they are reduced to the
// one thing LogisticsTab wires: a card opens its booking's detail sheet.
function stubCard(name) {
  return {
    default: ({ booking, onOpen }) => (
      <button type="button" onClick={() => onOpen(booking)}>{`${name}:${booking.title}`}</button>
    ),
  };
}
vi.mock('../components/logistics/HotelBookingCard.jsx', () => stubCard('hotel'));
vi.mock('../components/logistics/FlightBookingCard.jsx', () => stubCard('flight'));
vi.mock('../components/logistics/TrainBookingCard.jsx', () => stubCard('train'));
vi.mock('../components/logistics/OtherBookingCard.jsx', () => stubCard('other'));
vi.mock('../components/logistics/AddBookingModal.jsx', () => ({
  default: ({ open }) => {
    globalThis.__addBookingOpen = open;
    return null;
  },
}));
vi.mock('../components/import/CaptureFlow.jsx', () => ({
  default: (props) => {
    globalThis.__captureProps = props;
    return null;
  },
}));
vi.mock('../components/expenses/ExpenseSheet.jsx', () => ({ default: () => null }));

const FACTS = {
  bookings: [{
    bookingId: 'b-hotel',
    facts: [
      {
        id: 'f-instruction', kind: 'instruction', label: 'Early check-in', value: 'Ask at the desk',
        quote: 'Early check-in on request', page: '2', quoteVerified: true, at: '', tz: '', tzSource: 'none',
        document: { key: 'artifactFile:1', kind: 'pdf', mediaType: 'application/pdf', filename: 'Hotel.pdf', url: '/api/docs/hotel-1' },
      },
      {
        id: 'f-deadline', kind: 'deadline', label: 'Free cancellation until', value: 'Before 3 pm',
        quote: 'Free cancellation until 15:00', page: '2', quoteVerified: true, at: '2026-06-09T15:00',
        tz: 'Asia/Singapore', tzSource: 'document',
        document: { key: 'artifactFile:1', kind: 'pdf', mediaType: 'application/pdf', filename: 'Hotel.pdf', url: '/api/docs/hotel-1' },
      },
      {
        id: 'f-window', kind: 'window', label: 'Check-in window', value: 'From 2 pm',
        quote: 'Check-in from 14:00', page: '', quoteVerified: false, at: '2026-06-10T14:00', tz: '', tzSource: 'none',
        document: { key: 'attachment:2', kind: 'image', mediaType: 'image/png', filename: '', url: '/api/docs/att-2' },
      },
      {
        id: 'f-text', kind: 'requirement', label: 'Deposit', value: 'Card held at arrival',
        quote: 'A card is held at arrival', page: '', quoteVerified: true, at: '', tz: '', tzSource: 'none',
        document: { key: 'artifactText:9', kind: 'text', mediaType: 'text/plain', filename: '', url: null },
      },
    ],
  }],
  readsPending: 0,
};

beforeEach(() => {
  vi.clearAllMocks();
  factsApi.list.mockResolvedValue(FACTS);
  mockAi.value = { off: false };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function renderTab() {
  return render(<MemoryRouter><LogisticsTab /></MemoryRouter>);
}

async function openHotelSheet() {
  renderTab();
  await waitFor(() => expect(factsApi.list).toHaveBeenCalled());
  fireEvent.click(screen.getByText('hotel:Marina Hotel'));
}

describe('LogisticsTab — Conditions in the detail sheet (Plan 37 W2)', () => {
  it('shows Conditions with the primary group first, then "Also in the document"', async () => {
    await openHotelSheet();
    await screen.findByText('Conditions');
    const text = document.body.textContent;
    const deadline = text.indexOf('Free cancellation until');
    const window_ = text.indexOf('Check-in window');
    const requirement = text.indexOf('Deposit');
    const secondaryLabel = text.indexOf('Also in the document');
    const instruction = text.indexOf('Early check-in');
    expect(deadline).toBeGreaterThan(-1);
    expect(deadline).toBeLessThan(window_);
    expect(window_).toBeLessThan(requirement);
    expect(requirement).toBeLessThan(secondaryLabel);
    expect(secondaryLabel).toBeLessThan(instruction);
  });

  it('opens a PDF source at its page without changing the document url', async () => {
    await openHotelSheet();
    // The deadline and the instruction both cite page 2 of the hotel PDF; either opens it there.
    const sources = await screen.findAllByRole('button', { name: /p\.2 · read from PDF · Hotel\.pdf/ });
    expect(sources).toHaveLength(2);
    fireEvent.click(sources[0]);
    const frame = document.querySelector('iframe');
    expect(frame.getAttribute('src')).toBe('/api/docs/hotel-1#page=2');
    expect(hotel.documents[0].url).toBe('/api/docs/hotel-1');

    fireEvent.click(within(screen.getByRole('dialog', { name: 'Hotel.pdf' })).getByRole('button', { name: 'Close' }));
    expect(document.querySelector('iframe')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Hotel.pdf' }));
    expect(document.querySelector('iframe').getAttribute('src')).toBe('/api/docs/hotel-1');
  });

  it('shows a pasted-text source as plain text, not a button', async () => {
    await openHotelSheet();
    const line = await screen.findByText('from the pasted confirmation');
    expect(line.closest('button')).toBeNull();
  });

  it('keeps a time as written and says when the zone is not stated', async () => {
    await openHotelSheet();
    await screen.findByText('Conditions');
    expect(screen.getByText('10 Jun 14:00 zone not stated')).toBeInTheDocument();
    expect(screen.getByText(/^9 Jun 15:00 \S+/)).toBeInTheDocument();
  });

  it('shows no Conditions for a booking without facts', async () => {
    renderTab();
    await waitFor(() => expect(factsApi.list).toHaveBeenCalled());
    fireEvent.click(screen.getByText('flight:SQ 12'));
    await screen.findByText('Costs');
    expect(screen.queryByText('Conditions')).toBeNull();
    expect(screen.queryByText('Also in the document')).toBeNull();
  });
});

describe('LogisticsTab — facts failing to load', () => {
  it('renders the bookings with no error text and logs to the console', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    factsApi.list.mockRejectedValue(new Error('Network down'));
    renderTab();
    await waitFor(() => expect(consoleError).toHaveBeenCalledWith('[facts] load failed:', 'Network down'));
    expect(screen.getByText('hotel:Marina Hotel')).toBeInTheDocument();
    expect(screen.getByText('flight:SQ 12')).toBeInTheDocument();
    expect(screen.queryByText(/network down/i)).toBeNull();
    consoleError.mockRestore();
  });
});

function deferred() {
  let resolve;
  const promise = new Promise((res) => { resolve = res; });
  return { promise, resolve };
}

describe('LogisticsTab — the reading indicator after an attach (D-37-15)', () => {
  it('shows the reading row with the file name, then the facts when the held reply lands', async () => {
    bookingsApi.addAttachment.mockResolvedValue({});
    mockContext.refresh.mockResolvedValue(undefined);
    factsApi.list.mockResolvedValueOnce({ bookings: [], readsPending: 0 });
    renderTab();
    await waitFor(() => expect(factsApi.list).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByText('flight:SQ 12'));
    const held = deferred();
    factsApi.list.mockReturnValueOnce(held.promise);
    const input = document.querySelector('input[type="file"]');
    const file = new File(['x'], 'ticket.pdf', { type: 'application/pdf' });
    await act(async () => { fireEvent.change(input, { target: { files: [file] } }); });

    await screen.findByText('Reading ticket.pdf for its conditions…');
    expect(screen.getByText('Usually under fifteen seconds.')).toBeInTheDocument();
    expect(factsApi.list).toHaveBeenLastCalledWith('trip-1', { wait: true });

    await act(async () => {
      held.resolve({ bookings: [{ bookingId: 'b-flight', facts: FACTS.bookings[0].facts }], readsPending: 0 });
    });
    expect(screen.queryByText(/Reading ticket\.pdf/)).toBeNull();
    expect(screen.getByText('Free cancellation until')).toBeInTheDocument();
    expect(document.querySelector('.facts-arrived')).not.toBeNull();
    expect(factsApi.list).toHaveBeenCalledTimes(2);
  });

  it('says "Still reading" after two held requests and makes no third', async () => {
    bookingsApi.addAttachment.mockResolvedValue({});
    mockContext.refresh.mockResolvedValue(undefined);
    factsApi.list.mockResolvedValue({ bookings: [], readsPending: 1 });
    renderTab();
    await waitFor(() => expect(factsApi.list).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByText('flight:SQ 12'));
    const input = document.querySelector('input[type="file"]');
    const file = new File(['x'], 'ticket.pdf', { type: 'application/pdf' });
    await act(async () => { fireEvent.change(input, { target: { files: [file] } }); });

    await screen.findByText('Still reading');
    expect(screen.getByText(/taking longer/)).toBeInTheDocument();
    expect(factsApi.list).toHaveBeenCalledTimes(3);
    expect(factsApi.list).toHaveBeenNthCalledWith(2, 'trip-1', { wait: true });
    expect(factsApi.list).toHaveBeenNthCalledWith(3, 'trip-1', { wait: true });
  });

  it('waits on the bookings an import confirm created, with no file name', async () => {
    mockContext.refresh.mockResolvedValue(undefined);
    factsApi.list.mockResolvedValueOnce({ bookings: [], readsPending: 0 });
    renderTab();
    await waitFor(() => expect(factsApi.list).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));

    const held = deferred();
    factsApi.list.mockReturnValueOnce(held.promise);
    await act(async () => { await globalThis.__captureProps.onAdded({ bookings: [{ bookingId: 'b-flight' }], firstDate: null, isPlan: false }); });
    expect(factsApi.list).toHaveBeenLastCalledWith('trip-1', { wait: true });

    fireEvent.click(screen.getByText('flight:SQ 12'));
    await screen.findByText('Reading the document for its conditions…');
    await act(async () => { held.resolve({ bookings: [], readsPending: 0 }); });
    expect(screen.queryByText(/Reading the document/)).toBeNull();
  });
});

describe('LogisticsTab — a document waiting for AI (Plan 43)', () => {
  it('says the document waits, then reads it when AI is back, without a reload', async () => {
    mockAi.value = { off: true };
    factsApi.list.mockResolvedValue({ bookings: [], readsPending: 0, readsHeld: [{ key: 'attachment:9', bookingIds: ['b-flight'] }] });
    const { rerender } = render(<MemoryRouter><LogisticsTab /></MemoryRouter>);
    await waitFor(() => expect(factsApi.list).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText('flight:SQ 12'));
    await screen.findByText('Will be read when AI is back on');
    expect(screen.getByText('The document is saved with your booking.')).toBeInTheDocument();

    const held = deferred();
    factsApi.list.mockReturnValueOnce(held.promise);
    mockAi.value = { off: false };
    rerender(<MemoryRouter><LogisticsTab /></MemoryRouter>);
    await screen.findByText('Reading the document for its conditions…');
    expect(factsApi.list).toHaveBeenLastCalledWith('trip-1', { wait: true });
    await act(async () => {
      held.resolve({ bookings: [{ bookingId: 'b-flight', facts: FACTS.bookings[0].facts }], readsPending: 0, readsHeld: [] });
    });
    expect(screen.getByText('Free cancellation until')).toBeInTheDocument();
    expect(screen.queryByText('Will be read when AI is back on')).toBeNull();
  });

  it('opens the booking form from the paused import sheet', async () => {
    renderTab();
    await waitFor(() => expect(factsApi.list).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    globalThis.__addBookingOpen = false;
    act(() => { globalThis.__captureProps.onEnterManually(); });
    expect(globalThis.__addBookingOpen).toBe(true);
  });
});

describe('LogisticsTab — a document pasted into the booking sheet (D-47-22, Plan 47)', () => {
  const png = [0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0];
  const shot = (name = 'image.png') => new File([new Uint8Array(png)], name, { type: 'image/png' });
  const paste = (files, words = '') => act(async () => {
    document.body.dispatchEvent(Object.assign(new Event('paste', { bubbles: true, cancelable: true }), { clipboardData: { getData: () => words, files } }));
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  });
  const press = (name) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });

  beforeEach(async () => {
    vi.spyOn(browserPictures, 'open').mockResolvedValue({ image: {}, width: 100, height: 200, done: () => {} });
    URL.createObjectURL = vi.fn(() => 'blob:picture');
    URL.revokeObjectURL = vi.fn();
    bookingsApi.addAttachment.mockResolvedValue({});
    mockContext.refresh.mockResolvedValue(undefined);
    renderTab();
    await waitFor(() => expect(factsApi.list).toHaveBeenCalled());
    fireEvent.click(screen.getByText('flight:SQ 12'));
  });
  afterEach(() => vi.restoreAllMocks());

  it('asks first, then adds it', async () => {
    await paste([shot()]);
    expect(screen.getByText('Add this picture to SQ 12?')).toBeInTheDocument();
    expect(bookingsApi.addAttachment).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Add it' })).toHaveFocus();
    await press('Add it');
    expect(bookingsApi.addAttachment).toHaveBeenCalledWith('b-flight', expect.objectContaining({ kind: 'image', mediaType: 'image/png', filename: 'Screenshot 1.png' }));
    expect(screen.queryByText(/^Add this picture/)).toBeNull();
  });

  it('adds nothing on "Not this", and asks about the next one', async () => {
    await paste([shot('one.png'), shot('two.png')]);
    await press('Not this');
    expect(screen.getByText('Add this picture to SQ 12?')).toBeInTheDocument();
    await press('Not this');
    expect(screen.queryByText('Add this picture to SQ 12?')).toBeNull();
    expect(bookingsApi.addAttachment).not.toHaveBeenCalled();
  });

  it('keeps the question when it could not be added', async () => {
    bookingsApi.addAttachment.mockRejectedValueOnce(new Error('No connection.'));
    await paste([shot()]);
    await press('Add it');
    expect(screen.getByText('No connection.')).toBeInTheDocument();
    expect(screen.getByText('Add this picture to SQ 12?')).toBeInTheDocument();
  });

  it('says what cannot be kept, and does nothing with words', async () => {
    await paste([], 'Gate B12');
    expect(screen.queryByText(/^Add /, { selector: 'p' })).toBeNull();
    await paste([new File(['x'], 'plan.docx')]);
    expect(screen.getByText('"plan.docx" cannot be kept with a booking. Use a picture or a PDF.')).toBeInTheDocument();
  });
});

describe('LogisticsTab — after an import (Plan 47 W5)', () => {
  function Where() {
    return <p>{`at ${useLocation().pathname}`}</p>;
  }
  const mount = () => {
    render(
      <MemoryRouter initialEntries={['/trips/trip-1/logistics']}>
        <LogisticsTab />
        <Where />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
  };

  beforeEach(() => {
    vi.clearAllMocks();
    factsApi.list.mockResolvedValue({ facts: [], reading: [] });
    mockContext.days = [{ id: 'day-1', date: '2099-05-12' }, { id: 'day-2', date: '2099-05-13' }];
    mockContext.setActiveDayId = vi.fn();
  });

  it('lands in Plan on the first day that got something, after a plan', async () => {
    mount();
    await act(async () => globalThis.__captureProps.onAdded({ bookings: [{ bookingId: 'b9' }], firstDate: '2099-05-13', isPlan: true }));
    expect(mockContext.refresh).toHaveBeenCalled();
    expect(mockContext.setActiveDayId).toHaveBeenCalledWith('day-2');
    expect(screen.getByText('at /trips/trip-1/plan')).toBeInTheDocument();
  });

  it('stays in Logistics after bookings alone', async () => {
    mount();
    await act(async () => globalThis.__captureProps.onAdded({ bookings: [{ bookingId: 'b9' }], firstDate: '2099-05-13', isPlan: false }));
    expect(screen.getByText('at /trips/trip-1/logistics')).toBeInTheDocument();
    expect(mockContext.setActiveDayId).not.toHaveBeenCalled();
  });
});
