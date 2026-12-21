// @vitest-environment jsdom
import { describe, expect, it, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import FlightBookingCard from './FlightBookingCard.jsx';
import TrainBookingCard from './TrainBookingCard.jsx';
import { EK355, EK007, EK010, LOWCOST_A } from './londonFixtures.js';

afterEach(cleanup);
const noop = () => {};

describe('FlightBookingCard — the new details (Plan 40 W3)', () => {
  it('names the airline from the resolved name when nothing is stored on the booking (F-40-19)', () => {
    const { container } = render(<FlightBookingCard booking={EK007} onOpen={noop} />);
    expect(container.querySelector('.logistics-eyebrow').textContent).toBe('EMIRATES');
    expect(container.querySelector('.logistics-route-center').textContent).toBe('EK 007');
  });

  it('at its fullest: place names, flight time, terminals, day offset, cabin and seat', () => {
    const { container } = render(<FlightBookingCard booking={EK355} minutes={480} onOpen={noop} />);
    expect(container.querySelector('.logistics-route-places').textContent).toBe('Singapore Changi8h 00mDubai');
    const labels = [...container.querySelectorAll('.logistics-time-label')].map((n) => n.textContent);
    expect(labels).toEqual(['DEPART · SINT1', 'ARRIVE · DXBT3']);
    expect(container.querySelector('.logistics-day-offset').textContent).toBe('+1');
    expect([...container.querySelectorAll('.logistics-detail-line span')].map((n) => n.textContent))
      .toEqual(['Business', 'Seat 23K']);
  });

  it('shows only the departure terminal when only it is held', () => {
    const { container } = render(<FlightBookingCard booking={EK010} onOpen={noop} />);
    const labels = [...container.querySelectorAll('.logistics-time-label')].map((n) => n.textContent);
    expect(labels).toEqual(['DEPART · LGWNorth Terminal', 'ARRIVE · DXB']);
    expect([...container.querySelectorAll('.logistics-detail-line span')].map((n) => n.textContent)).toEqual(['Seat 12K']);
  });

  it('a sparse flight shows no detail line, place-only-when-known, terminal, offset or placeholder (D-40-5)', () => {
    const sparse = { ...LOWCOST_A, origin: 'ZZZ', destination: 'YYY', detailsJson: {} };
    const { container } = render(<FlightBookingCard booking={sparse} onOpen={noop} />);
    expect(container.querySelector('.logistics-detail-line')).toBeNull();
    expect(container.querySelector('.logistics-route-places')).toBeNull();
    expect(container.querySelector('.logistics-day-offset')).toBeNull();
    expect(container.textContent).not.toMatch(/not provided|undefined|null/);
    const labels = [...container.querySelectorAll('.logistics-time-label')].map((n) => n.textContent);
    expect(labels).toEqual(['DEPART · ZZZ', 'ARRIVE · YYY']);
  });

  it('is still one button', () => {
    const { container } = render(<FlightBookingCard booking={EK355} onOpen={noop} />);
    expect(container.children).toHaveLength(1);
    expect(container.firstElementChild.tagName).toBe('BUTTON');
  });
});

describe('TrainBookingCard — class and seat only (D-40-22)', () => {
  const train = {
    id: 't', type: 'train', title: 'G8501', confirmationRef: 'E38', origin: 'Chengdu East', destination: 'Chongqing North',
    startDatetime: '2027-06-10T09:02', endDatetime: '2027-06-10T10:30', originTz: 'Asia/Shanghai', destinationTz: 'Asia/Shanghai',
    documents: [], expenseSummary: { count: 0 },
    detailsJson: { trainNumber: 'G8501', seatClass: '二等座', coach: '06', seat: '11C', ticketNumber: 'T40 2217' },
  };
  it('shows the class and the seat, and the flight time', () => {
    const { container } = render(<TrainBookingCard booking={train} minutes={88} onOpen={noop} />);
    expect([...container.querySelectorAll('.logistics-detail-line span')].map((n) => n.textContent)).toEqual(['二等座', 'Seat 11C']);
    expect(container.querySelector('.logistics-duration').textContent).toBe('1h 28m');
    expect(container.textContent).not.toContain('T40 2217');
    expect(container.textContent).not.toContain('06');
  });
  it('a bare train shows no detail line and no duration', () => {
    const { container } = render(<TrainBookingCard booking={{ ...train, detailsJson: {} }} onOpen={noop} />);
    expect(container.querySelector('.logistics-detail-line')).toBeNull();
    expect(container.querySelector('.logistics-route-places')).toBeNull();
  });
});
