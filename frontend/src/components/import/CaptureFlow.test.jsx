// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import CaptureFlow from './CaptureFlow.jsx';
import NewTripModal from '../trips/NewTripModal.jsx';
import { aiApi } from '../../services/aiApi.js';
import { planApi } from '../../services/planApi.js';
import { datedPlan } from '../../utils/planReview.fixtures.js';
import { addDays } from '../../utils/planReview.js';

const { mockAi } = vi.hoisted(() => ({ mockAi: { value: null } }));
vi.mock('../../context/AiStatusContext.jsx', () => ({ useAiStatus: () => mockAi.value }));
vi.mock('../../services/planApi.js', () => ({ planApi: { read: vi.fn(), add: vi.fn(), checkPins: vi.fn() } }));
vi.mock('../../services/aiApi.js', () => ({ aiApi: { preview: vi.fn() } }));

const LOCKED = { state: 'locked', place: 'China', lockedUntilDate: '2026-06-18', upcoming: [] };
const PAUSED = { state: 'paused', reason: 'region', place: 'China', upcoming: [] };
const aiValue = (status = null) => ({
  status, off: Boolean(status), busy: false, actionError: null, reportRefusal: vi.fn(() => false), resume: vi.fn(),
});

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  mockAi.value = aiValue();
  planApi.checkPins.mockResolvedValue({});
  aiApi.preview.mockResolvedValue({ windows: [] });
});

const flow = (props = {}) => (
  <CaptureFlow open onClose={vi.fn()} tripId="t1" onAdded={vi.fn()} onEnterManually={vi.fn()} {...props} />
);
const modal = () => <NewTripModal open onClose={vi.fn()} onSubmit={vi.fn()} />;
const pasteBox = () => document.querySelector('textarea');

describe('CaptureFlow while AI is off (D-43-10, Plan 43)', () => {
  it.each([
    ['locked', LOCKED, /AI is paused while you are in China/, false],
    ['paused', PAUSED, /until you have left China/, true],
  ])('replaces the input when %s', (_name, status, sentence, hasResume) => {
    mockAi.value = aiValue(status);
    const onEnterManually = vi.fn();
    render(flow({ onEnterManually }));
    expect(screen.getByText('Imports are paused.')).toBeInTheDocument();
    expect(screen.getByText(sentence)).toBeInTheDocument();
    expect(pasteBox()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Read it' })).not.toBeInTheDocument();
    expect(Boolean(screen.queryByRole('button', { name: 'I’ve left' }))).toBe(hasResume);
    fireEvent.click(screen.getByRole('button', { name: 'Enter manually' }));
    expect(onEnterManually).toHaveBeenCalled();
  });

  it('keeps the pasted text through a refused read', async () => {
    const refusal = Object.assign(new Error('AI is paused'), { code: 'ai_paused', ai: PAUSED });
    planApi.read.mockRejectedValue(refusal);
    const reportRefusal = vi.fn(() => true);
    mockAi.value = { ...aiValue(), reportRefusal };
    const { rerender } = render(flow());
    fireEvent.change(pasteBox(), { target: { value: 'EK007 confirmation' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read it' }));
    await waitFor(() => expect(reportRefusal).toHaveBeenCalledWith(refusal));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Read it' })).toBeInTheDocument());
    expect(screen.queryByText('AI is paused')).not.toBeInTheDocument();

    mockAi.value = aiValue(PAUSED);
    rerender(flow());
    expect(pasteBox()).toBeNull();
    mockAi.value = aiValue();
    rerender(flow());
    expect(pasteBox()).toHaveValue('EK007 confirmation');
  });
});

describe('NewTripModal while AI is off (D-43-10, Plan 43)', () => {
  it('leaves only the start from scratch path', () => {
    mockAi.value = aiValue(LOCKED);
    render(modal());
    expect(screen.getByText('Imports are paused.')).toBeInTheDocument();
    expect(screen.getByText(/AI is paused while you are in China/)).toBeInTheDocument();
    expect(pasteBox()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Read it' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /start from scratch/i })).toBeInTheDocument();
  });
});

// An invented trip of nine days in Lisbon.
function tripState({ stops = {}, bookings = [], savedNames = [], basis = 'one' } = {}) {
  const days = [];
  for (let date = '2099-05-10'; date <= '2099-05-18'; date = addDays(date, 1)) {
    days.push({
      date, city: 'Lisbon', countryCode: 'PT', source: 'seed', hotel: null,
      stops: (stops[date] ?? []).map((title, i) => ({ id: `${date}:${i}`, title, time: null })),
    });
  }
  return { tripId: 't1', title: 'Portugal', startDate: '2099-05-10', endDate: '2099-05-18', days, bookings, savedNames, savedElsewhere: [], basis };
}

const answer = (extraction = datedPlan(), trip = tripState()) => ({ artifact: { id: 'a1' }, extraction, trip, cached: false });

const alone = () => ({
  ...datedPlan(),
  summary: 'Found 1 flight.',
  bookings: datedPlan().bookings.slice(0, 1).map((b) => ({ ...b, plan: { ...b.plan, startDay: null } })),
  plan: { kind: 'bookings', trip: null, days: [], undated: [] },
});

const press = (name) => fireEvent.click(screen.getByRole('button', { name }));

async function read(result, props) {
  planApi.read.mockResolvedValue(result);
  const view = render(flow(props));
  fireEvent.change(pasteBox(), { target: { value: 'Day 1: Belém' } });
  press('Read it');
  return view;
}

describe('a plan into a trip (Plan 47 W5)', () => {
  it('goes through Dates, Booked and Days and adds what is shown', async () => {
    const onAdded = vi.fn();
    planApi.add.mockResolvedValue({ bookings: [{ bookingId: 'bk1' }], firstDate: '2099-05-12', alreadySaved: false });
    await read(answer(datedPlan(), tripState({ stops: { '2099-05-12': ['Castle'] } })), { onAdded });

    await screen.findByText('Where it lands.');
    expect(planApi.read).toHaveBeenCalledWith(
      [{ kind: 'text', mediaType: 'text/plain', content: 'Day 1: Belém' }],
      expect.objectContaining({ tripId: 't1' }),
    );
    expect(screen.getByText('Its dates fit your trip, so each day keeps its own.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tue 12 May, 1 already there, 1 from your plan' })).toHaveAttribute('aria-pressed', 'true');
    press('Next: Bookings');
    expect(screen.getByText('Casa Azul')).toBeInTheDocument();
    press('Remove Train to Sintra');
    press('Next: Your days');
    expect(screen.getByText('Already on this day.')).toBeInTheDocument();
    expect(screen.getByText(/^Adding 2 bookings/)).toBeInTheDocument();
    press('Add to trip');

    await waitFor(() => expect(onAdded).toHaveBeenCalledWith({ bookings: [{ bookingId: 'bk1' }], firstDate: '2099-05-12', isPlan: true }));
    const [artifactId, body] = planApi.add.mock.calls[0];
    expect(artifactId).toBe('a1');
    expect(body).toMatchObject({ basis: 'one', startDate: '2099-05-12', dates: null });
    expect(body.bookings.map((b) => b.title)).toEqual(['TP 1359 Zurich to Lisbon', 'Casa Azul']);
    expect(body.days.flatMap((d) => d.places.map((p) => [p.ref, p.addAnyway]))).toEqual([['p1', false], ['p2', false], ['p3', false], ['p4', false]]);
  });

  it('shows bookings alone on one screen', async () => {
    planApi.add.mockResolvedValue({ bookings: [], firstDate: '2099-05-12' });
    const onAdded = vi.fn();
    await read(answer(alone()), { onAdded });
    await screen.findByText('Here is what we found.');
    expect(screen.queryByText('Booked')).not.toBeInTheDocument();
    expect(screen.queryByText(/^Adding/)).not.toBeInTheDocument();
    press('Add 1 booking');
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith(expect.objectContaining({ isPlan: false })));
  });

  it('says so when the trip has all of it, and can still show it', async () => {
    const onClose = vi.fn();
    const flight = alone().bookings[0];
    await read(answer(alone(), tripState({ bookings: [{ ...flight, id: 'old' }] })), { onClose });
    await screen.findByText('You already have all of this.');
    expect(screen.getByText('Everything in it is in your trip: 1 booking. Nothing was added again.')).toBeInTheDocument();
    press('Look anyway');
    expect(screen.getByRole('button', { name: 'Add it anyway' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nothing to add' })).toBeDisabled();
  });

  it('shows what changed meanwhile and keeps a removed place removed', async () => {
    const changed = Object.assign(new Error('Your trip changed'), {
      code: 'trip_changed', trip: tripState({ stops: { '2099-05-14': ['Castle'] }, basis: 'two' }),
    });
    planApi.add.mockRejectedValueOnce(changed).mockResolvedValue({ alreadySaved: true });
    const onAdded = vi.fn();
    await read(answer(), { onAdded });
    await screen.findByText('Where it lands.');
    press('Next: Bookings');
    press('Next: Your days');
    press('Remove Miradouro de Santa Luzia');
    press('Add to trip');

    expect(await screen.findByRole('status')).toHaveTextContent('Castle is on Thu 14 May now, so it is left out here.');
    expect(screen.getByRole('button', { name: 'Put back' })).toBeInTheDocument();
    press('Add to trip');
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith({ bookings: [], firstDate: null, isPlan: true }));
    const body = planApi.add.mock.calls[1][1];
    expect(body.basis).toBe('two');
    expect(body.days[0].places.map((p) => p.ref)).toEqual(['p2']);
  });

  it('offers to add it again after a failed add', async () => {
    planApi.add.mockRejectedValue(Object.assign(new Error('dropped'), { code: 'NETWORK_ERROR' }));
    await read(answer());
    await screen.findByText('Where it lands.');
    press('Add it now');
    expect(await screen.findByRole('alert')).toHaveTextContent('The connection dropped. Add it again: nothing goes in twice.');
    expect(screen.getByRole('button', { name: 'Add it again' })).toBeEnabled();
  });

  it('goes back to the box with what was added when it is no travel', async () => {
    await read(answer({ isTravelRelated: false, summary: 'These are meeting minutes.', bookings: [], plan: { kind: 'none', trip: null, days: [], undated: [] } }));
    await screen.findByText('These are meeting minutes. Check what you added, or enter it by hand.');
    expect(pasteBox()).toHaveValue('Day 1: Belém');
    expect(screen.queryByText(/co-pilot/)).toBeNull();
  });

  it('asks before an open review is thrown away', async () => {
    const onClose = vi.fn();
    await read(answer(), { onClose });
    await screen.findByText('Where it lands.');
    press('Close');
    expect(onClose).not.toHaveBeenCalled();
    press('Keep going');
    press('‹ Back');
    press('Leave');
    expect(onClose).toHaveBeenCalled();
  });

  it('takes nothing while AI is off', () => {
    mockAi.value = aiValue(LOCKED);
    render(flow());
    const paste = Object.assign(new Event('paste', { bubbles: true, cancelable: true }), { clipboardData: { getData: () => 'Day 1', files: [] } });
    fireEvent(document.body, paste);
    expect(paste.defaultPrevented).toBe(false);
  });
});
