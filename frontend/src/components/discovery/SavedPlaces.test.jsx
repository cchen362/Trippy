// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import DiscoveryPanel from './DiscoveryPanel.jsx';
import { discoveryApi } from '../../services/discoveryApi.js';
import { SAVED_TAB_KEY } from '../../utils/savedPlaces.js';

afterEach(cleanup);

const { mockAi } = vi.hoisted(() => ({ mockAi: { value: null } }));
vi.mock('../../context/AiStatusContext.jsx', () => ({ useAiStatus: () => mockAi.value }));
vi.mock('../../services/discoveryApi.js', () => ({ discoveryApi: { discover: vi.fn(), reportPlace: vi.fn() } }));
vi.mock('../../services/bookingsApi.js', () => ({
  bookingsApi: { lookupPlaces: vi.fn(() => Promise.resolve({ suggestions: [] })), lookupHotelDetails: vi.fn(), lookupCountries: vi.fn() },
}));

const TRIP = { id: 'trip-1', interestTags: ['food & drink'], destinations: ['Kyoto'], destinationCountries: ['JP'] };
const day = (stops = []) => ({ id: 'day-1', date: '2027-04-12', dayIndex: 0, resolvedCity: 'Kyoto', resolvedCountry: 'JP', stops });

const ALEX = { userId: 'u1', displayName: 'Alex', isYou: true, savedId: 's1' };
const SAM = { userId: 'u2', displayName: 'Sam', isYou: false };

function entry(id, name, savedBy = [ALEX], extra = {}) {
  return {
    key: `k-${name}`,
    cityKey: 'kyoto',
    countryCode: 'JP',
    cityName: 'Kyoto',
    listed: true,
    place: { id, name, category: 'food', description: `About ${name}`, whyGo: `Why ${name}`, provenance: 'pending' },
    savedBy,
    ...extra,
  };
}

// One set of functions for the whole test, as the real hook keeps them stable across renders.
function makeSaved(initial = [], overrides = {}) {
  const store = { entries: initial };
  const saved = {
    forCity: () => store.entries,
    entryOf: (placeId) => (store.entries ?? []).find((held) => held.place.id === placeId),
    pendingOf: vi.fn(() => undefined),
    openCity: vi.fn(() => Promise.resolve()),
    closeCity: vi.fn(),
    save: vi.fn(() => Promise.resolve()),
    unsave: vi.fn(() => Promise.resolve()),
    refresh: vi.fn(() => Promise.resolve()),
    ...overrides,
  };
  return { saved, store };
}

function makeDiscovery(state = {}) {
  const value = {
    partialResults: {}, completedCategories: new Set(), loading: false, error: null, notice: null, progress: null, startedAt: null, ...state,
  };
  return { discover: vi.fn(), showMore: vi.fn(), getDestination: () => value, isAnyLoading: false };
}

const CATALOGUE = {
  partialResults: {
    essentials: [
      { id: 1, name: 'Mine Place' },
      { id: 2, name: 'Their Place' },
      { id: 3, name: 'Open Place' },
    ],
  },
  completedCategories: new Set(['essentials']),
};

async function renderPanel({ saved, discovery = makeDiscovery(CATALOGUE), days = [day()], initialTab, onAddStop = vi.fn() }) {
  const node = (nextDays) => (
    <DiscoveryPanel
      trip={TRIP}
      days={nextDays}
      activeDay={nextDays[0]}
      onAddStop={onAddStop}
      onClose={vi.fn()}
      discovery={discovery}
      saved={saved}
      initialTab={initialTab}
    />
  );
  const view = render(node(days));
  await act(async () => {});
  return { ...view, update: (nextDays = days) => view.rerender(node(nextDays)) };
}

const savedTab = () => screen.getByRole('button', { name: /^saved\s*\d*$/i });
const titles = (container) => [...container.querySelectorAll('.discovery-card-title')].map((node) => node.textContent);
const groups = (container) => [...container.querySelectorAll('.discovery-saved-group')].map((node) => node.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  mockAi.value = { status: null, off: false, busy: false, actionError: null, reportRefusal: vi.fn(), resume: vi.fn() };
});

describe('a failed add in Discovery', () => {
  let logged;
  beforeEach(() => { logged = vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => logged.mockRestore());

  const offline = () => Object.assign(new Error('Failed to fetch'), { code: 'NETWORK_ERROR' });
  const addFirst = async (root = screen) => {
    fireEvent.click(root.getAllByRole('button', { name: 'Add to day' })[0]);
    await act(async () => { fireEvent.click(screen.getByText('Day 1')); });
  };

  it.each([
    ['a Discovery card', undefined],
    ['a Saved-tab card', SAVED_TAB_KEY],
  ])('is said on the panel’s line from %s, and no card moves', async (_label, initialTab) => {
    const onAddStop = vi.fn(() => Promise.reject(offline()));
    const { saved } = makeSaved([entry(1, 'Mine Place'), entry(2, 'Their Place', [SAM])]);
    const { container } = await renderPanel({ saved, initialTab, onAddStop });
    const cards = [...container.querySelectorAll('.discovery-card')];

    await addFirst();

    expect(onAddStop).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('status')).toHaveTextContent("Can't reach Trippy right now. Check your connection and try again.");
    expect(screen.getByRole('status')).toHaveClass('discovery-panel-notice');
    expect([...container.querySelectorAll('.discovery-card')]).toEqual(cards);
    expect(screen.getAllByRole('button', { name: 'Add to day' })[0]).toBeEnabled();
  });

  it('clears the line when the next add works, and a working add says nothing', async () => {
    const onAddStop = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(undefined);
    const { saved } = makeSaved([]);
    await renderPanel({ saved, onAddStop });

    await addFirst();
    expect(screen.getByRole('status')).toHaveTextContent('Could not add that place.');
    await addFirst();
    expect(onAddStop).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('keeps the Surprise card open', async () => {
    const { saved } = makeSaved([]);
    await renderPanel({ saved, onAddStop: vi.fn(() => Promise.reject(offline())) });

    fireEvent.click(screen.getByRole('button', { name: 'Surprise me' }));
    const spotlight = screen.getByText(/Your surprise/).parentElement;
    await addFirst(within(spotlight));

    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.getByText(/Your surprise/)).toBeInTheDocument();
  });

  it('is said for an "On the map" row too', async () => {
    const { bookingsApi } = await import('../../services/bookingsApi.js');
    bookingsApi.lookupPlaces.mockResolvedValue({ suggestions: [{ placeId: 'p1', mainText: 'Somewhere Else' }] });
    bookingsApi.lookupHotelDetails.mockResolvedValue({ place: null });
    const { saved } = makeSaved([]);
    await renderPanel({ saved, onAddStop: vi.fn(() => Promise.reject(offline())) });

    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Find a place' }), { target: { value: 'Somewhere' } });
    await screen.findByText('Somewhere Else');
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await act(async () => { fireEvent.click(screen.getByText('Day 1')); });

    expect(screen.getByRole('status')).toHaveTextContent("Can't reach Trippy right now.");
    expect(screen.getByRole('button', { name: 'Add' })).toBeEnabled();
  });
});

describe('the save mark in Discovery', () => {
  const entries = [entry(1, 'Mine Place'), entry(2, 'Their Place', [SAM])];

  it('has three looks, each with its label and pressed state', async () => {
    const { saved } = makeSaved(entries);
    await renderPanel({ saved });

    const mine = screen.getByRole('button', { name: 'Saved by you. Remove' });
    const others = screen.getByRole('button', { name: 'Saved by Sam. Save it too' });
    const none = screen.getByRole('button', { name: 'Save for this trip' });
    expect(mine).toHaveClass('is-mine');
    expect(mine).toHaveAttribute('aria-pressed', 'true');
    expect(others).toHaveClass('is-others');
    expect(others).toHaveAttribute('aria-pressed', 'false');
    expect(none.className).toBe('discovery-card-save');
  });

  it('saves the tapped place and removes the viewer’s own save', async () => {
    const { saved } = makeSaved(entries);
    await renderPanel({ saved });

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save for this trip' })); });
    expect(saved.save).toHaveBeenLastCalledWith(expect.objectContaining({ id: 3 }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Saved by Sam. Save it too' })); });
    expect(saved.save).toHaveBeenLastCalledWith(expect.objectContaining({ id: 2 }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Saved by you. Remove' })); });
    expect(saved.unsave).toHaveBeenCalledWith(entries[0]);
  });

  it('does nothing while a write is in flight', async () => {
    const { saved } = makeSaved([], { pendingOf: () => 'saving' });
    await renderPanel({ saved });

    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Saved by you. Remove' })[0]); });
    expect(saved.save).not.toHaveBeenCalled();
    expect(saved.unsave).not.toHaveBeenCalled();
  });

  it('cannot save a place that has left the catalogue', async () => {
    const gone = [
      entry(null, 'Gone Place', [SAM], { listed: false }),
      entry(null, 'Dropped Place', [], { listed: false }),
    ];
    const { saved } = makeSaved(gone);
    await renderPanel({ saved, initialTab: SAVED_TAB_KEY });

    expect(screen.getByRole('button', { name: 'Saved by Sam' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'No longer saved' })).toBeDisabled();
  });

  it('says a failed tap in one line, cleared by a tab change', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { saved } = makeSaved([], { save: vi.fn(() => Promise.reject(new Error('boom'))) });
    await renderPanel({ saved });

    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Save for this trip' })[0]); });
    expect(screen.getByRole('status')).toHaveTextContent('Could not save that place.');
    expect(screen.getByRole('status')).toHaveClass('discovery-panel-notice');
    fireEvent.click(savedTab());
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('is on the Surprise card', async () => {
    const { saved } = makeSaved([]);
    const { container } = await renderPanel({ saved });

    fireEvent.click(screen.getByRole('button', { name: 'Surprise me' }));
    expect(container.querySelectorAll('.discovery-card-save')).toHaveLength(4);
  });

  it('is not on the "On the map" rows', async () => {
    const { bookingsApi } = await import('../../services/bookingsApi.js');
    bookingsApi.lookupPlaces.mockResolvedValue({ suggestions: [{ placeId: 'p1', mainText: 'Somewhere Else' }] });
    const { saved } = makeSaved([]);
    const { container } = await renderPanel({ saved });

    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Find a place' }), { target: { value: 'Somewhere' } });
    await screen.findByText('Somewhere Else');
    expect(container.querySelector('.discovery-place-row .discovery-card-save')).toBeNull();
  });
});

describe('the Saved tab', () => {
  const planned = day([{ id: 'stop-1', title: 'Planned Place' }]);
  const entries = () => [entry(1, 'Waiting One'), entry(2, 'Planned Place', [SAM]), entry(3, 'Waiting Two')];

  it('is first, counts its places, and is not the default', async () => {
    const { saved } = makeSaved(entries());
    const { container } = await renderPanel({ saved });

    const tabs = container.querySelectorAll('.discovery-tab-btn');
    expect(tabs[0]).toHaveTextContent('Saved3');
    expect(screen.getByText('3 curated places')).toBeInTheDocument();
    expect(titles(container)).toEqual(['Mine Place', 'Their Place', 'Open Place']);
    expect(saved.openCity).toHaveBeenCalledWith('Kyoto', 'JP');
  });

  it('shows no number at zero', async () => {
    const { saved } = makeSaved([]);
    await renderPanel({ saved });

    expect(savedTab().textContent).toBe('Saved');
  });

  it('opens on initialTab and lists two labelled groups as siblings of their grids', async () => {
    const { saved } = makeSaved(entries());
    const { container } = await renderPanel({ saved, days: [planned], initialTab: SAVED_TAB_KEY });

    expect(groups(container)).toEqual(['Not planned yet 2', 'In your plan 1']);
    expect(titles(container)).toEqual(['Waiting One', 'Waiting Two', 'Planned Place']);
    const scroller = screen.getByRole('region', { name: 'Discovery results' });
    expect([...scroller.children].map((node) => node.className).filter(Boolean)).toEqual([
      'discovery-saved-group', 'discovery-register-grid', 'discovery-saved-group', 'discovery-register-grid',
    ]);
    expect(container.querySelector('.discovery-card-saved-by')).toHaveTextContent('Food · saved by You');
  });

  it('moves nothing while looked at, and regroups when reopened', async () => {
    const list = entries();
    const { saved, store } = makeSaved(list);
    const { container, update } = await renderPanel({ saved, days: [planned], initialTab: SAVED_TAB_KEY });

    // The first is removed by its only saver, the second added to a day.
    store.entries = [list[1], list[2]];
    update([day([...planned.stops, { id: 'stop-2', title: 'Waiting Two' }])]);

    expect(titles(container)).toEqual(['Waiting One', 'Waiting Two', 'Planned Place']);
    expect(groups(container)).toEqual(['Not planned yet 2', 'In your plan 1']);
    expect(screen.getAllByRole('button', { name: '✓ Added' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Save for this trip' })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Saved by you. Remove' })).toBeInTheDocument();
    expect(container.querySelector('.discovery-card-saved-by').textContent).toBe('Food');

    fireEvent.click(screen.getByRole('button', { name: /^essentials/i }));
    fireEvent.click(savedTab());
    expect(titles(container)).toEqual(['Planned Place', 'Waiting Two']);
    expect(groups(container)).toEqual(['In your plan 2']);
  });

  it('draws the empty state, with a way to Essentials', async () => {
    const { saved } = makeSaved([]);
    const { container } = await renderPanel({ saved, initialTab: SAVED_TAB_KEY });

    expect(screen.getByRole('heading', { name: 'Nothing saved for Kyoto yet.' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Browse Essentials →' }));
    expect(titles(container)).toContain('Open Place');
  });

  it('draws nothing while loading with nothing to show', async () => {
    const { saved } = makeSaved(null, { openCity: vi.fn(() => new Promise(() => {})) });
    await renderPanel({ saved, initialTab: SAVED_TAB_KEY });

    expect(screen.getByRole('region', { name: 'Discovery results' })).toBeEmptyDOMElement();
  });

  it('says a failed load, and shows what the trip’s list holds regardless', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const openCity = vi.fn(() => Promise.reject(Object.assign(new Error('x'), { code: 'NETWORK_ERROR' })));
    await renderPanel({ saved: makeSaved(null, { openCity }).saved, initialTab: SAVED_TAB_KEY });
    expect(screen.getByText(/Can't reach Trippy/)).toHaveClass('discovery-register-notice');
    cleanup();

    const { container } = await renderPanel({ saved: makeSaved(entries(), { openCity }).saved, initialTab: SAVED_TAB_KEY });
    expect(titles(container)).toHaveLength(3);
    expect(screen.queryByText(/Can't reach Trippy/)).not.toBeInTheDocument();
    error.mockRestore();
  });

  it('is drawn when Discovery has failed, without the catalogue’s own messages', async () => {
    const { saved } = makeSaved(entries());
    const { container } = await renderPanel({ saved, initialTab: SAVED_TAB_KEY, discovery: makeDiscovery({ error: 'down' }) });

    expect(titles(container)).toHaveLength(3);
    expect(screen.queryByText(/Couldn’t load places/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Enter a destination/)).not.toBeInTheDocument();
  });

  it('is drawn while AI is paused, without the paused notice', async () => {
    mockAi.value = { ...mockAi.value, off: true, status: { state: 'paused', reason: 'manual', upcoming: [] } };
    const { saved } = makeSaved(entries());
    const { container } = await renderPanel({ saved, initialTab: SAVED_TAB_KEY, discovery: makeDiscovery({ notice: { code: 'ai_paused' } }) });

    expect(titles(container)).toHaveLength(3);
    expect(screen.queryByText(/Nothing is stored for/)).not.toBeInTheDocument();
    expect(screen.queryByText(/AI is paused/)).not.toBeInTheDocument();
  });

  it('keeps a saved card’s Details open', async () => {
    const { saved } = makeSaved(entries());
    await renderPanel({ saved, initialTab: SAVED_TAB_KEY });

    fireEvent.click(screen.getAllByRole('button', { name: /^details/i })[0]);
    expect(screen.getByRole('region', { name: 'Details for Waiting One' })).toBeInTheDocument();
  });

  it('adds from a saved card with the save’s own city, listed or not', async () => {
    const onAddStop = vi.fn(() => Promise.resolve());
    const { saved } = makeSaved([entry(null, 'Gone Place', [ALEX], { listed: false })]);
    await renderPanel({ saved, initialTab: SAVED_TAB_KEY, onAddStop });

    fireEvent.click(screen.getByRole('button', { name: 'Add to day' }));
    fireEvent.click(screen.getByText('Day 1'));

    await waitFor(() => expect(onAddStop).toHaveBeenCalledWith('day-1', expect.objectContaining({
      title: 'Gone Place', locationCity: 'Kyoto', locationCountry: 'JP', source: 'discovery',
    })));
  });

  it('reads the saves again after a report', async () => {
    discoveryApi.reportPlace.mockResolvedValue();
    const { saved } = makeSaved(entries());
    await renderPanel({ saved, initialTab: SAVED_TAB_KEY });

    fireEvent.click(screen.getAllByRole('button', { name: 'Report this place' })[0]);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Closed' })); });

    expect(discoveryApi.reportPlace).toHaveBeenCalledWith(1, 'trip-1');
    expect(saved.refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('heading', { name: 'Waiting One' })).toBeInTheDocument();
  });

  it('releases the city when the panel closes', async () => {
    const { saved } = makeSaved([]);
    const { unmount } = await renderPanel({ saved });

    unmount();
    expect(saved.closeCity).toHaveBeenCalled();
  });
});
