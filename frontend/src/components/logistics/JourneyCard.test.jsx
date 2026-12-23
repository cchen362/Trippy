// @vitest-environment jsdom
import { describe, expect, it, afterEach, vi } from 'vitest';
import { render, cleanup, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import JourneyCard from './JourneyCard.jsx';
import {
  EK355, EK007, OUT_JOURNEY, EK010, EK352, BACK_JOURNEY, LOWCOST_A, LOWCOST_B, LOWCOST_JOURNEY,
} from './londonFixtures.js';

afterEach(cleanup);

describe('JourneyCard — London, fullest', () => {
  const renderOut = (props = {}) => render(
    <JourneyCard journey={OUT_JOURNEY} legs={[EK355, EK007]} onOpen={() => {}} {...props} />,
  );

  it('is an article, not a button, and names the airline once', () => {
    const { container } = renderOut();
    expect(container.firstElementChild.tagName).toBe('ARTICLE');
    expect(container.querySelector('.logistics-eyebrow').textContent).toBe('EMIRATES');
    expect(container.querySelector('.logistics-route-center').textContent).toBe('1 stop');
  });

  it('draws the whole route with place names, the total time, terminals and the day offset', () => {
    const { container } = renderOut();
    const codes = [...container.querySelectorAll('.logistics-route-code')].map((n) => n.textContent);
    expect(codes).toEqual(['SIN', 'LHR']);
    expect(container.querySelector('.logistics-route-places').textContent).toContain('Singapore Changi');
    expect(container.querySelector('.logistics-route-places').textContent).toContain('London');
    expect(container.querySelector('.logistics-duration').textContent).toBe('18h 10m');
    const times = [...container.querySelectorAll('.logistics-journey-times .logistics-time')].map((n) => n.textContent);
    expect(times).toEqual(['21:00', '07:10+1']);
    const labels = [...container.querySelectorAll('.logistics-journey-times .logistics-time-label')].map((n) => n.textContent);
    expect(labels).toEqual(['DEPART · SINT1', 'ARRIVE · LHR']);
  });

  it('lists each leg as a button with its own facts, and the layover between them', () => {
    const { container } = renderOut();
    const legs = container.querySelectorAll('button.logistics-leg');
    expect(legs).toHaveLength(2);
    expect(legs[0].textContent).toContain('EK 355');
    expect(legs[0].textContent).toContain('SIN 21:00 → DXB 01:00+1');
    expect([...legs[0].querySelectorAll('.logistics-leg-meta span')].map((n) => n.textContent))
      .toEqual(['8h 00m', 'T1 → T3', 'Business', '23K']);
    expect([...legs[1].querySelectorAll('.logistics-leg-meta span')].map((n) => n.textContent))
      .toEqual(['8h 00m', 'Business', '23K']);
    expect(container.querySelector('.logistics-layover').textContent).toBe('2h 10m in Dubai');
    expect(container.querySelector('.logistics-journey-legs').children).toHaveLength(3);
  });

  it('opens the tapped leg only; the header opens nothing (D-40-21)', () => {
    const onOpen = vi.fn();
    const { container } = renderOut({ onOpen });
    fireEvent.click(container.querySelector('.logistics-card-top'));
    fireEvent.click(container.querySelector('.logistics-journey-times'));
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'EK 007, Dubai to London. Opens details.' }));
    expect(onOpen).toHaveBeenCalledWith(EK007);
  });

  it('shows the reference once and merges the legs\' costs into one line', () => {
    const single = { amount: 648000, currency: 'SGD' };
    const { container, rerender } = renderOut({
      legs: [{ ...EK355, expenseSummary: { count: 1, single } }, EK007],
    });
    const footer = container.querySelector('.logistics-journey-foot').textContent;
    expect(footer).toContain('DEMO01');
    expect(footer.match(/DEMO01/g)).toHaveLength(1);
    expect(footer).toMatch(/Cost · /);
    rerender(<JourneyCard journey={OUT_JOURNEY} legs={[{ ...EK355, expenseSummary: { count: 1, single } }, { ...EK007, expenseSummary: { count: 2 } }]} onOpen={() => {}} />);
    expect(container.querySelector('.logistics-journey-foot').textContent).toContain('3 costs logged');
    rerender(<JourneyCard journey={OUT_JOURNEY} legs={[EK355, EK007]} onOpen={() => {}} />);
    expect(container.querySelector('.logistics-journey-foot').textContent).toContain('Add cost');
  });

  it('shows a paperclip only when a leg holds a document', () => {
    const { container, rerender } = renderOut();
    expect(container.querySelector('.logistics-card-clip')).toBeNull();
    rerender(<JourneyCard journey={OUT_JOURNEY} legs={[EK355, { ...EK007, documents: [{ url: '/d' }] }]} onOpen={() => {}} />);
    expect(container.querySelector('.logistics-card-clip')).not.toBeNull();
  });

  it('draws conditions from all legs under the two-line cap', () => {
    const facts = (id) => ({
      [id]: [
        { id: `${id}-d`, kind: 'deadline', at: '2099-01-23T13:00', label: 'Change by', value: 'Before 23 Jan', tz: '', tzSource: 'none' },
        { id: `${id}-w`, kind: 'window', at: '2099-01-22T10:00', label: 'Check-in opens', value: '24 hours before' },
        { id: `${id}-i`, kind: 'instruction', at: null, label: 'Bring', value: 'Passport' },
      ],
    });
    const { container } = renderOut({ factsByBooking: { ...facts('ek355'), ...facts('ek007') } });
    const labels = [...container.querySelectorAll('.logistics-conditions-label')].map((n) => n.textContent);
    expect(labels).toHaveLength(2);
    expect(labels).not.toContain('Bring');
  });

  it('draws the return journey with the north terminal on the departure side only', () => {
    const { container } = render(<JourneyCard journey={BACK_JOURNEY} legs={[EK010, EK352]} onOpen={() => {}} />);
    const legs = container.querySelectorAll('button.logistics-leg');
    expect([...legs[0].querySelectorAll('.logistics-leg-meta span')].map((n) => n.textContent))
      .toEqual(['6h 55m', 'North Terminal →', '12K']);
    expect(container.querySelector('.logistics-layover').textContent).toBe('2h 45m in Dubai');
    expect(container.querySelector('.logistics-route-places').textContent).toContain('London');
  });
});

describe('JourneyCard — a sparse low-cost journey (D-40-5)', () => {
  it('shows only what is held: durations, no airline, terminal, cabin, seat or empty row', () => {
    const { container } = render(
      <JourneyCard journey={LOWCOST_JOURNEY} legs={[LOWCOST_A, LOWCOST_B]} onOpen={() => {}} />,
    );
    expect(container.querySelector('.logistics-eyebrow').textContent).toBe('Flight');
    const legs = container.querySelectorAll('button.logistics-leg');
    expect([...legs[0].querySelectorAll('.logistics-leg-meta span')].map((n) => n.textContent)).toEqual(['1h 05m']);
    expect([...legs[1].querySelectorAll('.logistics-leg-meta span')].map((n) => n.textContent)).toEqual(['1h 30m']);
    expect(container.querySelector('.logistics-layover').textContent).toBe('1h 35m in Kuala Lumpur');
    expect(container.querySelector('.logistics-journey-times .logistics-time-label-parts').children).toHaveLength(1);
    expect(container.textContent).not.toMatch(/not provided|—\s*—|undefined|null/);
    expect(container.querySelector('.logistics-conditions')).toBeNull();
  });
});

describe('JourneyCard — a held document (D-43-10, Plan 43)', () => {
  it('shows held over slow, and reading over held', () => {
    const { rerender } = render(
      <JourneyCard journey={OUT_JOURNEY} legs={[EK355, EK007]} onOpen={() => {}} readingStatus={{ [EK355.id]: 'slow', [EK007.id]: 'held' }} />,
    );
    expect(screen.getByText('Waiting')).toBeInTheDocument();
    rerender(<JourneyCard journey={OUT_JOURNEY} legs={[EK355, EK007]} onOpen={() => {}} readingStatus={{ [EK355.id]: 'reading', [EK007.id]: 'held' }} />);
    expect(screen.getByText('Reading')).toBeInTheDocument();
  });
});
