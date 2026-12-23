// @vitest-environment jsdom
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import AiPrompts from './AiPrompts.jsx';
import ModalShell from '../shell/ModalShell.jsx';

let mockAi;
vi.mock('../../context/AiStatusContext.jsx', () => ({ useAiStatus: () => mockAi }));

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(2027, 5, 1, 12, 0);
const question = () => ({
  state: 'paused', reason: 'region', place: 'China', pausedSinceDate: '2027-05-20',
  upcoming: [], tripsWithoutCountry: [],
});
const windowIn = (days, extra) => ({
  tripId: 't1', tripTitle: 'Spring', start: new Date(NOW.getTime() + days * DAY).toISOString(),
  startDate: '2027-06-08', endDate: '2027-06-17', place: 'China', ...extra,
});
const onWith = (...upcoming) => ({ state: 'on', reason: null, upcoming, tripsWithoutCountry: [] });

const setStatus = (status) => { mockAi = { ...mockAi, status }; };
const heading = () => screen.queryByRole('heading', { name: 'Have you left China?' });
const reminder = () => screen.queryByRole('heading', { name: 'Before you go.' });
const mount = (userId = 'u1') => render(<AiPrompts userId={userId} />);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  localStorage.clear();
  mockAi = { status: null, busy: false, actionError: null, resume: vi.fn().mockResolvedValue(true) };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('AiPrompts: the question', () => {
  it('asks once a day, again the next day, and separately per person', () => {
    setStatus(question());
    mount();
    expect(heading()).toBeInTheDocument();
    cleanup();

    mount();
    expect(heading()).not.toBeInTheDocument();
    cleanup();

    mount('u2');
    expect(heading()).toBeInTheDocument();
    cleanup();

    vi.setSystemTime(new Date(NOW.getTime() + DAY));
    mount();
    expect(heading()).toBeInTheDocument();
  });

  it.each([
    ['locked', { ...question(), state: 'locked' }],
    ['paused by hand', { ...question(), reason: 'manual' }],
    ['on', onWith()],
    ['unknown', null],
  ])('is not asked while %s', (_name, status) => {
    setStatus(status);
    mount();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it.each(['Not yet', 'Close'])('%s closes without resuming', (name) => {
    setStatus(question());
    mount();
    fireEvent.click(screen.getByRole('button', { name }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockAi.resume).not.toHaveBeenCalled();
  });

  it('resumes and closes', async () => {
    setStatus(question());
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'I’ve left, turn AI on' }));
    expect(mockAi.resume).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('stays open through a refresh that says the same, shows a failure, and closes once locked', () => {
    setStatus(question());
    const view = mount();
    setStatus(question());
    mockAi.actionError = 'No connection.';
    view.rerender(<AiPrompts userId="u1" />);
    expect(heading()).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('No connection.');

    setStatus({ ...question(), state: 'locked' });
    view.rerender(<AiPrompts userId="u1" />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('waits until another sheet has closed', () => {
    const tree = (otherOpen) => (
      <>
        <ModalShell open={otherOpen} onRequestClose={() => {}} headline="Other sheet">x</ModalShell>
        <AiPrompts userId="u1" />
      </>
    );
    const view = render(tree(true));
    setStatus(question());
    view.rerender(tree(true));
    expect(heading()).not.toBeInTheDocument();
    expect(localStorage.getItem('trippy:aiAsked:u1')).toBeNull();
    view.rerender(tree(false));
    expect(heading()).toBeInTheDocument();
  });

  it('shows under StrictMode', () => {
    setStatus(question());
    render(<StrictMode><AiPrompts userId="u1" /></StrictMode>);
    expect(heading()).toBeInTheDocument();
  });
});

describe('AiPrompts: the week before', () => {
  it('reminds at seven days, once per window', () => {
    setStatus(onWith(windowIn(7)));
    mount();
    expect(reminder()).toBeInTheDocument();
    expect(screen.getByText(
      'AI pauses 8 – 17 Jun for your days in China. Import bookings and open Discovery before then.',
    )).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(reminder()).not.toBeInTheDocument();
    cleanup();

    mount();
    expect(reminder()).not.toBeInTheDocument();
  });

  it.each([
    ['eight days out', onWith(windowIn(8))],
    ['paused', { ...onWith(windowIn(3)), state: 'paused', reason: 'manual' }],
  ])('does not remind when %s', (_name, status) => {
    setStatus(status);
    mount();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('puts two windows in one sheet, holds its words, and drops keys of past windows', () => {
    localStorage.setItem('trippy:aiReminded:u1', JSON.stringify(['gone|2026-01-01']));
    const second = windowIn(5, { tripId: 't2', startDate: '2027-06-06', endDate: '2027-06-06', place: 'Cuba' });
    setStatus(onWith(second, windowIn(7)));
    const view = mount();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    const words = /6 Jun for your days in Cuba and 8 – 17 Jun for your days in China/;
    expect(screen.getByText(words)).toBeInTheDocument();
    setStatus(onWith());
    view.rerender(<AiPrompts userId="u1" />);
    expect(screen.getByText(words)).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('trippy:aiReminded:u1'))).toEqual(['t2|2027-06-06', 't1|2027-06-08']);
  });

  it('survives malformed storage and StrictMode', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    localStorage.setItem('trippy:aiReminded:u1', '{nope');
    setStatus(onWith(windowIn(2)));
    render(<StrictMode><AiPrompts userId="u1" /></StrictMode>);
    expect(reminder()).toBeInTheDocument();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
