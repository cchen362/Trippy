// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import Timeline from './Timeline.jsx';
import { planTimeline } from './planJourneys.js';
import { EK355, EK007, OUT_JOURNEY } from '../logistics/londonFixtures.js';

if (!window.matchMedia) {
  window.matchMedia = (query) => ({
    matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
  });
}

afterEach(cleanup);

const days = [
  { id: 'd0', date: '2027-01-23', stops: [{ id: 's355', dayId: 'd0', bookingId: 'ek355', type: 'flight', title: 'EK 355', time: '21:00' }] },
  {
    id: 'd1', date: '2027-01-24',
    stops: [
      { id: 's007', dayId: 'd1', bookingId: 'ek007', type: 'flight', title: 'EK007', time: '03:10' },
      { id: 'hotel', dayId: 'd1', bookingId: null, type: 'hotel', title: 'Citadines Barbican', time: '15:00' },
    ],
  },
];
const plan = planTimeline({ days, bookings: [EK355, EK007], journeys: [OUT_JOURNEY] });

function renderDay(day, onReorder = vi.fn()) {
  return render(
    <MemoryRouter><Timeline day={day} journeyPlan={plan.get(day.id)} onReorder={onReorder} saving={false} onDelete={() => {}} onUpdate={() => {}} days={days} onMove={() => {}} onOpenCopilot={() => {}} mapConfig={null} /></MemoryRouter>,
  );
}

describe('Timeline with a journey', () => {
  it('the 23rd shows one journey row', () => {
    renderDay(days[0]);
    expect(screen.getByText('Singapore to London')).toBeInTheDocument();
    expect(screen.queryByText('EK 355')).not.toBeInTheDocument();
  });

  it('the 24th hides EK007 and puts the arrival line before the hotel', () => {
    renderDay(days[1]);
    expect(screen.queryByText('EK007')).not.toBeInTheDocument();
    const arrival = screen.getByTestId('plan-arrival-line');
    const hotel = screen.getByText('Citadines Barbican');
    expect(arrival).toHaveTextContent('From Singapore, by way of Dubai.');
    expect(arrival.compareDocumentPosition(hotel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('Timeline while a write is running', () => {
  const show = (day) => render(
    <MemoryRouter><Timeline day={day} saving days={[day]} onReorder={() => {}} onDelete={() => {}} onUpdate={() => {}} onMove={() => {}} onOpenCopilot={() => {}} mapConfig={null} emptyDay={<p>the empty day</p>} /></MemoryRouter>,
  );

  it('names the order only when the day has one', () => {
    show(days[1]);
    expect(screen.getByText('Saving order...')).toBeInTheDocument();
    cleanup();
    show({ id: 'd2', date: '2027-01-25', stops: [] });
    expect(screen.getByText('the empty day')).toBeInTheDocument();
    expect(screen.queryByText('Saving order...')).not.toBeInTheDocument();
  });
});
