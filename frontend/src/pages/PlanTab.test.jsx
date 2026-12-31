// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import PlanTab from './PlanTab.jsx';
import { stopsApi } from '../services/stopsApi.js';
import { SAVED_TAB_KEY, stopFromSave } from '../utils/savedPlaces.js';

afterEach(cleanup);

const mockContext = {
  trip: { id: 'trip-1' },
  days: [{ id: 'day-1' }, { id: 'day-2' }],
  activeDay: { id: 'day-1' },
  activeDayId: 'day-1',
  setActiveDayId: vi.fn(),
  stopActions: {
    reorderStops: vi.fn(),
    createStop: vi.fn(),
    saving: false,
    deleteStop: vi.fn(),
    updateStop: vi.fn(),
  },
  discovery: {},
  refresh: vi.fn(),
  reportError: vi.fn(),
  saved: { entries: null },
};

vi.mock('./TripPage.jsx', () => ({
  useTripContext: () => mockContext,
}));

vi.mock('../services/stopsApi.js', () => ({ stopsApi: { create: vi.fn() } }));

vi.mock('../hooks/useMapData.js', () => ({
  useMapData: () => ({ mapConfig: null, mapConfigByDay: {} }),
}));

// Timeline/DayHeader/DayTabs are presentational leaves that just wire props
// through to StopCard — stubbed here so the test exercises only PlanTab's
// own handleMove wiring, not Timeline's dnd-kit reorder machinery.
vi.mock('../components/timeline/Timeline.jsx', () => ({
  default: ({ onMove, emptyDay }) => (
    <>
      <button type="button" onClick={() => onMove('stop-1', 'day-2')}>trigger-move</button>
      {emptyDay}
    </>
  ),
}));
vi.mock('../components/timeline/DayHeader.jsx', () => ({ default: ({ children }) => <div>{children}</div> }));
vi.mock('../components/discovery/DiscoveryPanel.jsx', () => ({
  default: ({ initialTab, saved, onClose, onAddStop }) => (
    <div>
      <p>panel tab: {initialTab ?? 'default'}</p>
      <p>panel saves: {saved.entries?.length ?? 'none'}</p>
      <button type="button" onClick={onClose}>close-panel</button>
      <button type="button" onClick={() => onAddStop('day-1', { title: 'A' }).catch(() => {})}>panel-add</button>
    </div>
  ),
}));
vi.mock('../components/timeline/DayTabs.jsx', () => ({ default: () => null }));
vi.mock('../components/import/CaptureFlow.jsx', () => ({
  default: ({ onAdded }) => (
    <button type="button" onClick={() => onAdded({ bookings: [], firstDate: '2099-05-13', isPlan: true })}>finish-import</button>
  ),
}));

describe('PlanTab — who tells of a failed Discovery add (Plan 21 contract)', () => {
  const err = new Error('Network drop');
  let fail;
  beforeEach(() => {
    vi.clearAllMocks();
    stopsApi.create.mockReturnValue(new Promise((_, reject) => { fail = () => reject(err); }));
    render(<PlanTab />);
    fireEvent.click(screen.getByRole('button', { name: 'DISCOVER' }));
    fireEvent.click(screen.getByText('panel-add'));
  });

  it('leaves it to the open panel, never the page banner', async () => {
    await act(async () => fail());
    expect(stopsApi.create).toHaveBeenCalledWith('day-1', { title: 'A' });
    // The shared createStop is the one wired to the banner.
    expect(mockContext.stopActions.createStop).not.toHaveBeenCalled();
    expect(mockContext.reportError).not.toHaveBeenCalled();
  });

  it('uses the page banner once when the panel was closed before the add failed', async () => {
    fireEvent.click(screen.getByText('close-panel'));
    await act(async () => fail());
    expect(mockContext.reportError).toHaveBeenCalledTimes(1);
    expect(mockContext.reportError).toHaveBeenCalledWith(err, 'Could not add that place.');
  });
});

describe('PlanTab — move failure surfaces feedback (Wave 4 §4.2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reports a failed move via reportError instead of silently swallowing it', async () => {
    const err = new Error('Network drop');
    mockContext.stopActions.updateStop.mockRejectedValueOnce(err);

    render(<PlanTab />);
    fireEvent.click(screen.getByText('trigger-move'));

    await waitFor(() => {
      expect(mockContext.reportError).toHaveBeenCalledWith(err, 'Could not move that stop.');
    });
    expect(mockContext.stopActions.updateStop).toHaveBeenCalledWith('stop-1', { dayId: 'day-2' });
  });

  it('does not call reportError on a successful move', async () => {
    mockContext.stopActions.updateStop.mockResolvedValueOnce({});

    render(<PlanTab />);
    fireEvent.click(screen.getByText('trigger-move'));

    await waitFor(() => {
      expect(mockContext.stopActions.updateStop).toHaveBeenCalledWith('stop-1', { dayId: 'day-2' });
    });
    expect(mockContext.reportError).not.toHaveBeenCalled();
  });
});

const save = (name, over = {}) => ({
  key: name,
  cityKey: 'kyoto',
  cityName: 'Kyoto',
  countryCode: 'JP',
  place: {
    id: name, name, localName: null, aliases: [], category: 'food', description: 'Noodles.',
    estimatedDuration: '1 hr', provenance: 'pending', photoQuery: null, sceneType: null,
  },
  savedBy: [{ userId: 'u1', displayName: 'Alex', isYou: true, savedId: `s-${name}` }],
  ...over,
});

describe('PlanTab saved places', () => {
  const kyoto = { id: 'day-1', date: '2026-08-05', city: 'Kyoto', resolvedCity: 'Kyoto', resolvedCountry: 'JP', stops: [] };
  const osaka = { id: 'day-2', date: '2026-08-06', city: 'Osaka', resolvedCity: 'Osaka', resolvedCountry: 'JP', stops: [] };
  const temple = { id: 'stop-9', title: 'Temple Walk', time: null };
  const original = {};

  const setup = ({ stops = [], entries = [], otherStops = [], bookings, journeys, days } = {}) => {
    const day = { ...kyoto, stops };
    Object.assign(mockContext, {
      days: days ?? [day, { ...osaka, stops: otherStops }],
      activeDay: day,
      saved: { entries },
      bookings,
      journeys,
    });
    return render(<PlanTab />);
  };
  const line = () => screen.queryByRole('button', { name: /saved for .* not planned yet/i });
  const block = () => screen.queryByText(/Nothing is planned for/);

  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(original, mockContext);
  });
  afterEach(() => {
    Object.assign(mockContext, original);
    vi.restoreAllMocks();
  });

  it('shows one line under the date of a day with stops, at one and at many', () => {
    setup({ stops: [temple], entries: [save('Udon Bar')] });
    expect(line()).toHaveTextContent('1 saved for Kyoto · not planned yet');
    expect(block()).not.toBeInTheDocument();
    cleanup();
    setup({ stops: [temple], entries: ['A', 'B', 'C', 'D'].map((n) => save(n)) });
    expect(line()).toHaveTextContent('4 saved for Kyoto · not planned yet');
  });

  it('draws neither when nothing is waiting', () => {
    setup({ stops: [temple], entries: [] });
    expect(line()).not.toBeInTheDocument();
    cleanup();
    setup({ entries: [] });
    expect(block()).not.toBeInTheDocument();
  });

  it('shows the block on an empty day with one place', () => {
    setup({ entries: [save('Udon Bar')] });
    expect(line()).not.toBeInTheDocument();
    expect(block()).toHaveTextContent('Nothing is planned for Wednesday. Add it here, or see it in Discover.');
    expect(screen.getByText('1 not planned yet')).toBeInTheDocument();
    expect(screen.getByText('Food')).toBeInTheDocument();
    expect(screen.getByText('1 hr')).toBeInTheDocument();
    expect(screen.getByText('You')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'See it in Saved →' })).toBeInTheDocument();
  });

  it('counts two in the block', () => {
    setup({ entries: [save('A'), save('B')] });
    expect(block()).toHaveTextContent('Add one here, or see them all.');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'See all 2 saved →' })).toBeInTheDocument();
  });

  it('lists only the first three of four, in the given order', () => {
    setup({ entries: ['A', 'B', 'C', 'D'].map((n) => save(n)) });
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['A', 'B', 'C']);
    expect(screen.getByRole('button', { name: 'See all 4 saved →' })).toBeInTheDocument();
  });

  it('shows the line, not the block, on a day whose only row is an arrival line', () => {
    const departure = { ...osaka, id: 'day-0', date: '2026-08-04', stops: [{ id: 'stop-f', bookingId: 'b1', title: 'Flight' }] };
    const arrival = { ...kyoto, stops: [] };
    setup({
      entries: [save('Udon Bar')],
      days: [departure, arrival],
      bookings: [{ id: 'b1', type: 'flight' }],
      journeys: [{
        id: 'j1', type: 'flight', legIds: ['b1'],
        departsAt: '2026-08-04T22:00', arrivesAt: '2026-08-05T06:00',
      }],
    });
    expect(line()).toBeInTheDocument();
    expect(block()).not.toBeInTheDocument();
  });

  it('shows neither on a day of another city', () => {
    const tokyo = { cityKey: 'tokyo', cityName: 'Tokyo' };
    setup({ stops: [temple], entries: [save('Udon Bar', tokyo)] });
    expect(line()).not.toBeInTheDocument();
    cleanup();
    setup({ entries: [save('Udon Bar', tokyo)] });
    expect(block()).not.toBeInTheDocument();
  });

  it('does not count a place whose stop is on any other day', () => {
    setup({ entries: [save('Udon Bar')], otherStops: [{ id: 'stop-u', title: 'Udon Bar' }] });
    expect(block()).not.toBeInTheDocument();
    expect(line()).not.toBeInTheDocument();
  });

  it('adds to the day on screen with the shared payload and takes one add at a time', async () => {
    let settle;
    mockContext.stopActions.createStop.mockReturnValueOnce(new Promise((resolve) => { settle = resolve; }));
    const entries = [save('A'), save('B')];
    setup({ entries });

    const addA = screen.getByRole('button', { name: 'Add A to Wednesday' });
    const addB = screen.getByRole('button', { name: 'Add B to Wednesday' });
    fireEvent.click(addA);

    expect(addA).toHaveTextContent('Adding…');
    expect(addA).toBeDisabled();
    expect(addB).toBeDisabled();
    expect(addB).toHaveTextContent('+ Add');
    fireEvent.click(addA);
    fireEvent.click(addB);
    expect(mockContext.stopActions.createStop).toHaveBeenCalledTimes(1);
    expect(mockContext.stopActions.createStop).toHaveBeenCalledWith('day-1', stopFromSave(entries[0]));

    settle({});
    await waitFor(() => expect(addB).toBeEnabled());
  });

  it('still refuses a second add after the day was switched away and back', async () => {
    let settle;
    mockContext.stopActions.createStop.mockReturnValueOnce(new Promise((resolve) => { settle = resolve; }));
    const { rerender } = setup({ entries: [save('A')] });
    const day = mockContext.activeDay;
    fireEvent.click(screen.getByRole('button', { name: 'Add A to Wednesday' }));

    Object.assign(mockContext, { activeDay: osaka, activeDayId: osaka.id });
    rerender(<PlanTab />);
    Object.assign(mockContext, { activeDay: day, activeDayId: day.id });
    rerender(<PlanTab />);

    const add = screen.getByRole('button', { name: 'Add A to Wednesday' });
    expect(add).toBeDisabled();
    fireEvent.click(add);
    expect(mockContext.stopActions.createStop).toHaveBeenCalledTimes(1);
    settle({});
    await waitFor(() => expect(add).toBeEnabled());
  });

  it('leaves a failed add to the banner useStops already raised', async () => {
    const err = new Error('Network drop');
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockContext.stopActions.createStop.mockRejectedValueOnce(err);
    setup({ entries: [save('A')] });

    fireEvent.click(screen.getByRole('button', { name: 'Add A to Wednesday' }));

    await waitFor(() => expect(logged).toHaveBeenCalledWith('[stops] add from saved failed:', err));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add A to Wednesday' })).toBeEnabled());
    expect(mockContext.reportError).not.toHaveBeenCalled();
  });

  it('opens Discovery on Saved from the line, and on the default tab from DISCOVER', async () => {
    setup({ stops: [temple], entries: [save('A')] });

    fireEvent.click(line());
    expect(screen.getByText(`panel tab: ${SAVED_TAB_KEY}`)).toBeInTheDocument();
    expect(screen.getByText('panel saves: 1')).toBeInTheDocument();

    fireEvent.click(screen.getByText('close-panel'));
    await waitFor(() => expect(screen.queryByText('close-panel')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'DISCOVER' }));
    expect(screen.getByText('panel tab: default')).toBeInTheDocument();
  });

  it('opens Discovery on Saved from "See all"', () => {
    setup({ entries: [save('A'), save('B')] });
    fireEvent.click(screen.getByRole('button', { name: 'See all 2 saved →' }));
    expect(screen.getByText(`panel tab: ${SAVED_TAB_KEY}`)).toBeInTheDocument();
  });
});

describe('PlanTab — after an import from "+ Add" (Plan 47 W5)', () => {
  it('reads the trip again and opens the first day that got something', async () => {
    vi.clearAllMocks();
    const before = mockContext.days;
    mockContext.days = [{ id: 'day-1', date: '2099-05-12' }, { id: 'day-2', date: '2099-05-13' }];
    render(<PlanTab />);
    fireEvent.click(screen.getByRole('button', { name: 'ADD' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /^Import/ }));
    fireEvent.click(screen.getByText('finish-import'));
    await waitFor(() => expect(mockContext.setActiveDayId).toHaveBeenCalledWith('day-2'));
    expect(mockContext.refresh).toHaveBeenCalled();
    expect(screen.queryByText('finish-import')).not.toBeInTheDocument();
    mockContext.days = before;
  });
});
