// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import NewTripModal from './NewTripModal.jsx';
import { aiApi } from '../../services/aiApi.js';
import { bookingsApi } from '../../services/bookingsApi.js';
import { planApi } from '../../services/planApi.js';
import { bareList, datedPlan } from '../../utils/planReview.fixtures.js';

const ai = vi.hoisted(() => ({ off: false, reportRefusal: null }));
vi.mock('../../context/AiStatusContext.jsx', () => ({ useAiStatus: () => ({ off: ai.off, reportRefusal: ai.reportRefusal }) }));
vi.mock('../import/ImportPaused.jsx', () => ({ default: () => <p>AI is paused.</p> }));
vi.mock('../../services/aiApi.js', () => ({ aiApi: { preview: vi.fn() } }));
vi.mock('../../services/planApi.js', () => ({ planApi: { read: vi.fn(), checkPins: vi.fn(), save: vi.fn() } }));
vi.mock('../planReview/PlanDayMap.jsx', () => ({
  default: ({ places }) => <div data-testid="map">{places.map((p) => p.number).join(',')}</div>,
}));

const CHINA = { startDate: '2099-05-12', endDate: '2099-05-14', place: 'China' };
const LINE = /AI pauses 12/;
const lookupCities = async () => ({ suggestions: [{ label: 'Evora', countryCode: 'PT', kind: 'city', placeId: 'p' }] });
const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const click = (name) => fireEvent.click(screen.getByRole('button', { name }));
const dates = () => document.querySelectorAll('input[type="date"]');
const setDate = (index, value) => fireEvent.change(dates()[index], { target: { value } });
const text = () => document.body.textContent;

let onClose;
let onSaved;
let onSubmit;
const modal = () => <NewTripModal open onClose={onClose} onSubmit={onSubmit} onSaved={onSaved} lookupCities={lookupCities} />;

const readAs = (extraction) => planApi.read.mockResolvedValue({ artifact: { id: 'a1' }, extraction });
async function read(extraction) {
  if (extraction) readAs(extraction);
  const view = render(modal());
  fireEvent.change(document.querySelector('textarea'), { target: { value: 'a plan' } });
  click('Read it');
  await settle();
  return view;
}
const sent = () => planApi.save.mock.calls.at(-1)[1];

beforeEach(() => {
  vi.useFakeTimers();
  ai.off = false;
  ai.reportRefusal = vi.fn(() => false);
  onClose = vi.fn();
  onSaved = vi.fn();
  onSubmit = vi.fn();
  aiApi.preview.mockReset().mockResolvedValue({ windows: [] });
  planApi.read.mockReset();
  planApi.checkPins.mockReset().mockImplementation(() => new Promise(() => {}));
  planApi.save.mockReset().mockResolvedValue({ tripId: 't1' });
  vi.spyOn(bookingsApi, 'lookupDestinationBounds').mockResolvedValue({ bounds: null });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('reading', () => {
  it('shows what is found while it reads, then the first step', async () => {
    let finish;
    planApi.read.mockImplementation((inputs, { onProgress }) => new Promise((resolve) => {
      onProgress({ places: 14, bookingsRead: true });
      finish = resolve;
    }));
    await read();
    expect(screen.getByText('Reading your plan.')).toBeInTheDocument();
    expect(screen.getByText('14 so far')).toBeInTheDocument();
    expect(planApi.read.mock.calls[0][0]).toEqual([{ kind: 'text', mediaType: 'text/plain', content: 'a plan' }]);
    finish({ artifact: { id: 'a1' }, extraction: datedPlan() });
    await settle();
    expect(screen.getByText('Here is your trip.')).toBeInTheDocument();
    expect(text()).toContain('Three days in Lisbon and Porto. Three bookings, 4 places on your days, and 2 more you have not placed yet.');
  });

  it('keeps the text when it is not a plan', async () => {
    const extraction = datedPlan();
    extraction.summary = 'This does not look like a travel plan.';
    extraction.plan = { ...extraction.plan, kind: 'not_travel', trip: null };
    await read(extraction);
    expect(screen.getByText('This does not look like a travel plan. Check what you added, or start from scratch.')).toBeInTheDocument();
    expect(document.querySelector('textarea')).toHaveValue('a plan');
  });

  it('says a failed read, and shows the message of a refused input', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    planApi.read.mockRejectedValueOnce(Object.assign(new Error('boom'), { status: 502 }));
    await read();
    expect(screen.getByText('Trippy could not read that plan. What you added is still here. Try again.')).toBeInTheDocument();
    planApi.read.mockRejectedValueOnce(Object.assign(new Error('That PDF is locked.'), { status: 400 }));
    click('Read it');
    await settle();
    expect(screen.getByText('That PDF is locked.')).toBeInTheDocument();
  });

  it('hands an AI refusal to the status', async () => {
    const refusal = Object.assign(new Error('paused'), { status: 423, code: 'ai_paused', ai: {} });
    ai.reportRefusal = vi.fn(() => true);
    planApi.read.mockRejectedValue(refusal);
    await read();
    expect(ai.reportRefusal).toHaveBeenCalledWith(refusal);
    expect(screen.queryByText(/could not read/)).not.toBeInTheDocument();
  });

  it('closes while reading and drops the request', async () => {
    let signal;
    planApi.read.mockImplementation((inputs, options) => new Promise(() => { signal = options.signal; }));
    await read();
    click('Close');
    expect(onClose).toHaveBeenCalled();
    expect(signal.aborted).toBe(true);
  });

  it('is the paused notice while AI is off (D-43-10, Plan 43)', () => {
    ai.off = true;
    render(modal());
    expect(screen.getByText('Imports are paused.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Read it' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /start from scratch/i })).toBeInTheDocument();
  });
});

describe('the review', () => {
  it('walks the four steps and saves what was read', async () => {
    await read(datedPlan());
    click('Next: Bookings');
    expect(screen.getByText('What is already booked.')).toBeInTheDocument();
    expect(text()).toContain('The nights are assumed from Day 1: check in at Casa Azul');
    expect(screen.queryByText('The nights are worked out.')).not.toBeInTheDocument();
    click('1 note');
    expect(screen.getByText('The nights are worked out.')).toBeInTheDocument();
    click('Next: Your days');
    expect(screen.getByText('Your days.')).toBeInTheDocument();
    expect(text()).toContain('TP 1359 Zurich to Lisbon, 07:20 → 09:40. Check in at Casa Azul.');
    click('Last step');
    expect(text()).toContain('3 bookings · 4 places · 2 for later');
    click('Culture');
    click('Save trip');
    await settle();
    expect(onSaved).toHaveBeenCalledWith('t1');
    const extraction = datedPlan();
    expect(planApi.save.mock.calls[0][0]).toBe('a1');
    expect(sent()).toEqual({
      trip: {
        title: 'Portugal in May', startDate: '2099-05-12', endDate: '2099-05-14',
        destinations: [
          { city: 'Lisbon', countryCode: 'PT', kind: null, placeId: null, bounds: null },
          { city: 'Porto', countryCode: 'PT', kind: null, placeId: null, bounds: null },
        ],
        travellers: 'couple', pace: 'moderate', interestTags: ['Culture'],
      },
      bookings: extraction.bookings,
      days: extraction.plan.days.map(({ day, night, places }) => ({ day, night, places })),
      undated: extraction.plan.undated,
    });
  });

  it('asks for the first day of a plan without dates, and lays the rest from it', async () => {
    const extraction = datedPlan({ startDate: '' });
    extraction.bookings = extraction.bookings.slice(1);
    await read(extraction);
    expect(screen.getByText('Choose a start date to go on.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next: Bookings' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Days' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save it now' })).not.toBeInTheDocument();
    setDate(0, '2099-07-01');
    expect(dates()[1]).toHaveValue('2099-07-03');
    click('Save it now');
    await settle();
    expect(sent().trip).toMatchObject({ startDate: '2099-07-01', endDate: '2099-07-03' });
    expect(sent().bookings.map((b) => [b.title, b.startDatetime, b.plan.startDay])).toEqual([['Casa Azul', null, 1], ['Train to Sintra', null, 2]]);
    expect(sent().days.map((d) => d.day)).toEqual([1, 2, 3]);
  });

  it('saves a bare list as places for later', async () => {
    await read(bareList());
    expect(screen.getByText('Your list has no dates. When are you going?')).toBeInTheDocument();
    setDate(0, '2099-10-02');
    expect(screen.getByText('Choose an end date to go on.')).toBeInTheDocument();
    setDate(1, '2099-10-06');
    click('Next: Your places');
    expect(screen.getByText('Your places.')).toBeInTheDocument();
    expect(text()).toContain('Each empty day of your trip offers them, one tap to add.');
    click('Last step');
    click('Save trip');
    await settle();
    expect(sent()).toMatchObject({ bookings: [], days: [], undated: bareList().plan.undated });
    expect(planApi.checkPins).not.toHaveBeenCalled();
  });

  it('removes and puts back, keeping each place’s number', async () => {
    await read(datedPlan());
    click('Booked');
    click('Remove Train to Sintra');
    expect(screen.getByRole('button', { name: 'Put back' })).toBeInTheDocument();
    click('Days');
    click('Remove Miradouro de Santa Luzia');
    expect(screen.getByRole('button', { name: 'Remove Castle' }).closest('li')).toHaveTextContent('2');
    click('You');
    expect(text()).toContain('2 bookings · 3 places');
    click('Days');
    click('Put back');
    click('You');
    click('Save trip');
    await settle();
    expect(sent().bookings.map((b) => b.title)).not.toContain('Train to Sintra');
    expect(sent().days[0].places.map((p) => p.ref)).toEqual(['p1', 'p2']);
  });

  it('shows each pin on its day as the check goes', async () => {
    let handlers;
    planApi.checkPins.mockImplementation((id, body, options) => new Promise(() => { handlers = options; }));
    await read(datedPlan());
    expect(planApi.checkPins.mock.calls[0][0]).toBe('a1');
    click('Days');
    expect(screen.getByText('Finding your places…')).toBeInTheDocument();
    act(() => {
      handlers.onMaps([{ day: 1, map: { tileProvider: 'osm' } }]);
      handlers.onPin({ ref: 'p1', pin: 'pinned', position: { lat: 1, lng: 2 } });
    });
    await settle();
    expect(screen.getByTestId('map')).toHaveTextContent('1');
    expect(screen.getByText('Finding your places…')).toBeInTheDocument();
    act(() => handlers.onPin({ ref: 'p2', pin: 'no_pin', position: null }));
    await settle();
    expect(screen.queryByText('Finding your places…')).not.toBeInTheDocument();
    expect(screen.getByText('Not found on the map. Kept without a pin.')).toBeInTheDocument();
  });

  it('says when the map check stopped, and checks again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    planApi.checkPins.mockRejectedValueOnce(new Error('dropped'));
    await read(datedPlan());
    click('Days');
    await settle();
    expect(text()).toContain('The map check stopped. Your places are kept either way.');
    click('Check again');
    expect(planApi.checkPins).toHaveBeenCalledTimes(2);
  });

  it('names a place saved outside the trip until its town is added (D-47-15)', async () => {
    const line = 'Saved under Évora, which is not in this trip yet.';
    await read(datedPlan());
    click('Days');
    click(/Later 2/);
    expect(screen.getByText(line)).toBeInTheDocument();
    click('Trip');
    fireEvent.change(screen.getByLabelText('Destinations'), { target: { value: 'Evora' } });
    await settle(1000);
    fireEvent.click(screen.getByText('Evora').closest('button'));
    click('Days');
    expect(screen.queryByText(line)).not.toBeInTheDocument();
  });

  it('asks what happens to days after an earlier end, and can leave them out or end later', async () => {
    await read(datedPlan());
    setDate(1, '2099-05-13');
    expect(text()).toContain('Your plan has places on day 3, after this end date.');
    expect(screen.getByRole('button', { name: 'Next: Bookings' })).toBeDisabled();
    click('End on Thu 14 May');
    expect(dates()[1]).toHaveValue('2099-05-14');
    setDate(1, '2099-05-13');
    click('Leave that day out');
    expect(screen.getByRole('button', { name: 'Next: Bookings' })).toBeEnabled();
    setDate(1, '2099-05-14');
    click('Days');
    click(/Thu 14/);
    expect(screen.getByRole('button', { name: 'Put back' })).toBeInTheDocument();
  });

  it('keeps the length when the start moves, and offers to start on an earlier booking', async () => {
    await read(datedPlan());
    setDate(0, '2099-05-13');
    expect(dates()[1]).toHaveValue('2099-05-15');
    click('Booked');
    expect(text()).toContain('This is before your trip starts, so it shows on no day.');
    click('Start the trip on Tue 12 May');
    click('Trip');
    expect(dates()[0]).toHaveValue('2099-05-12');
    expect(dates()[1]).toHaveValue('2099-05-15');
  });

  it('keeps a stay’s dates unstated when only its name is edited, and states a changed one', async () => {
    await read(datedPlan());
    click('Booked');
    const card = () => screen.getByText(/Casa Azul/, { selector: 'h4' }).closest('li');
    fireEvent.click(within(card()).getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByDisplayValue('Casa Azul'), { target: { value: 'Casa Azul Alfama' } });
    fireEvent.submit(document.getElementById('add-booking-form'));
    await settle();
    expect(card()).toHaveTextContent('Casa Azul Alfama');
    expect(text()).not.toContain('The nights are assumed');
    fireEvent.click(within(card()).getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByDisplayValue('2099-05-14T11:00'), { target: { value: '2099-05-13T11:00' } });
    fireEvent.submit(document.getElementById('add-booking-form'));
    await settle();
    click('You');
    click('Save trip');
    await settle();
    expect(sent().bookings[1]).toMatchObject({
      title: 'Casa Azul Alfama', startDatetime: null, endDatetime: '2099-05-13T11:00',
      plan: { startDay: 1, endDay: null, assumed: false },
    });
  });

  it('asks before an open review is left', async () => {
    await read(datedPlan());
    click('‹ Back');
    expect(text()).toContain('Leave this plan? What you changed here is lost.');
    click('Keep going');
    expect(text()).not.toContain('Leave this plan?');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    click('Leave');
    expect(onClose).toHaveBeenCalled();
  });

  it('goes on and saves when AI goes off while it is open (D-47-6)', async () => {
    const view = await read(datedPlan());
    ai.off = true;
    view.rerender(modal());
    expect(screen.getByText('Here is your trip.')).toBeInTheDocument();
    click('Save it now');
    await settle();
    expect(onSaved).toHaveBeenCalledWith('t1');
  });

  it('says when AI pauses for the pasted trip, with its bookings laid (D-43-15, Plan 43)', async () => {
    aiApi.preview.mockResolvedValue({ windows: [CHINA] });
    await read(datedPlan());
    await settle(1000);
    expect(screen.getByText(LINE)).toBeInTheDocument();
    expect(aiApi.preview).toHaveBeenLastCalledWith(expect.objectContaining({
      startDate: '2099-05-12', endDate: '2099-05-14',
      bookings: expect.arrayContaining([expect.objectContaining({ type: 'hotel', startDatetime: '2099-05-12T15:00:00' })]),
    }));
    expect(screen.getByRole('button', { name: 'Save it now' })).toBeInTheDocument();
  });
});

describe('saving', () => {
  const pending = () => {
    const request = {};
    planApi.save.mockImplementation((id, body, options) => new Promise((resolve, reject) => {
      Object.assign(request, options, { resolve, reject });
    }));
    return request;
  };

  it('counts, and Stop goes back to the review with the check started again', async () => {
    const request = pending();
    await read(datedPlan());
    click('Save it now');
    act(() => request.onProgress({ done: 2, total: 7 }));
    expect(screen.getByText('2 of 7')).toBeInTheDocument();
    expect(planApi.checkPins.mock.calls[0][2].signal.aborted).toBe(true);
    click('Stop');
    expect(request.signal.aborted).toBe(true);
    expect(screen.getByText('Here is your trip.')).toBeInTheDocument();
    expect(planApi.checkPins).toHaveBeenCalledTimes(2);
    await act(async () => request.resolve({ tripId: 't1' }));
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('stops on Close too', async () => {
    const request = pending();
    await read(datedPlan());
    click('Save it now');
    click('Close');
    expect(request.signal.aborted).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each([
    [Object.assign(new Error('x'), { code: 'NETWORK_ERROR' }), 'The connection dropped. Save again: it never makes a second trip.'],
    [new Error('"Castle" has no usable type.'), '"Castle" has no usable type.'],
  ])('says why a save failed, and saves again', async (failure, line) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    planApi.save.mockRejectedValueOnce(failure);
    await read(datedPlan());
    click('Save it now');
    await settle();
    expect(screen.getByText('And how do you travel?')).toBeInTheDocument();
    expect(screen.getByText(line)).toBeInTheDocument();
    click('Save again');
    await settle();
    expect(onSaved).toHaveBeenCalledWith('t1');
  });
});

describe('start from scratch', () => {
  const addEvora = async () => {
    fireEvent.change(screen.getByLabelText('Destinations'), { target: { value: 'Evora' } });
    await settle(1000);
    fireEvent.click(screen.getByText('Evora').closest('button'));
  };

  it('asks once when AI pauses, only for a whole and ordered range (D-43-15, Plan 43)', async () => {
    aiApi.preview.mockResolvedValue({ windows: [CHINA] });
    render(modal());
    click('Start from scratch');
    await addEvora();
    setDate(0, '2099-05-12');
    await settle(1000);
    expect(aiApi.preview).not.toHaveBeenCalled();
    setDate(1, '2099-05-14');
    await settle(1000);
    expect(screen.getByText(LINE)).toBeInTheDocument();
    expect(aiApi.preview).toHaveBeenCalledTimes(1);
    expect(aiApi.preview).toHaveBeenCalledWith({
      tripId: null, startDate: '2099-05-12', endDate: '2099-05-14', destinations: [{ city: 'Evora', countryCode: 'PT', kind: 'city' }],
    });
    setDate(0, '0002-05-12');
    await settle(1000);
    expect(screen.queryByText(LINE)).not.toBeInTheDocument();
  });

  it('shows the newest answer when an older one arrives late', async () => {
    let answerFirst;
    aiApi.preview.mockReset()
      .mockImplementationOnce(() => new Promise((resolve) => { answerFirst = resolve; }))
      .mockResolvedValueOnce({ windows: [] });
    render(modal());
    click('Start from scratch');
    await addEvora();
    setDate(0, '2099-05-12');
    setDate(1, '2099-05-14');
    await settle(400);
    setDate(1, '2099-05-16');
    await settle(400);
    answerFirst({ windows: [CHINA] });
    await settle(400);
    expect(aiApi.preview).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/AI pauses/)).not.toBeInTheDocument();
  });

  it('creates the trip from the form alone', async () => {
    render(modal());
    click('Start from scratch');
    fireEvent.change(screen.getByLabelText('Trip Title'), { target: { value: 'Evora' } });
    await addEvora();
    setDate(0, '2099-05-12');
    setDate(1, '2099-05-14');
    click('Create Trip');
    await settle();
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ title: 'Evora', startDate: '2099-05-12' }));
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty('captureBookings');
  });
});
