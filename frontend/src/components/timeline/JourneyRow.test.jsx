// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import JourneyRow from './JourneyRow.jsx';
import PlanArrivalLine from './PlanArrivalLine.jsx';
import { EK355, EK007, OUT_JOURNEY } from '../logistics/londonFixtures.js';

afterEach(cleanup);

const HOST = { id: 'host', bookingId: 'ek355', type: 'flight', title: 'EK 355', time: '21:00', note: 'SIN \u2022 DXB \u2022 DEMO01' };

function renderRow(props = {}) {
  return render(
    <JourneyRow
      stop={HOST}
      journey={OUT_JOURNEY}
      legs={[EK355, EK007]}
      landingStop={{ id: 'land', lat: 51.47, lng: -0.45, countryCode: 'GB' }}
      expanded={false}
      onExpand={() => {}}
      onDelete={() => {}}
      dragHandleProps={{}}
      {...props}
    />,
  );
}

describe('JourneyRow', () => {
  it('collapsed: reads as text, with no stored note', () => {
    renderRow();
    expect(screen.getByText('21:00')).toBeInTheDocument();
    expect(screen.getByText('EK 355 + EK 007')).toBeInTheDocument();
    expect(screen.getByText('Singapore to London')).toBeInTheDocument();
    expect(screen.getByText('Lands 07:10 on Sunday. One stop in Dubai, 2h 10m.')).toBeInTheDocument();
    expect(['T1', 'Business', 'Seat 23K'].map((t) => screen.getByText(t))).toHaveLength(3);
    expect(screen.queryByText(/DEMO01/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Singapore to London/ })).toHaveAttribute('aria-expanded', 'false');
  });

  it('tapping the text asks to expand with the host id; Navigate names the landing city', () => {
    const onExpand = vi.fn();
    renderRow({ onExpand });
    fireEvent.click(screen.getByText('Singapore to London'));
    expect(onExpand).toHaveBeenCalledWith('host');
    expect(screen.getByRole('link', { name: 'Navigate to London' })).toBeInTheDocument();
  });

  it('expanded: shows each leg and the layover, but no note, time or Move controls', () => {
    renderRow({ expanded: true });
    expect(screen.getByText('EK 355').closest('p')).toHaveTextContent('EK 355 SIN 21:00 \u2192 DXB 01:00+1');
    expect(screen.getByText('EK 007').closest('p')).toHaveTextContent('EK 007 DXB 03:10 \u2192 LHR 07:10');
    expect(screen.getByText('2h 10m in Dubai')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /edit note|move to|change time/i })).not.toBeInTheDocument();
  });

  it('Remove asks first, names both flights, then deletes once with the host stop id', () => {
    const onDelete = vi.fn();
    renderRow({ expanded: true, onDelete });
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(screen.getByText('Hides both flights, EK 355 and EK 007, from the plan. The bookings stay in Logistics.')).toBeInTheDocument();
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove?' }));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledWith('host');
  });

  it('Cancel backs out of the confirmation', () => {
    renderRow({ expanded: true });
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument();
  });

  it('draws no box and no gold', () => {
    const { container } = renderRow();
    expect(container.querySelector('.timeline-card')).toBeNull();
    expect(container.innerHTML).not.toMatch(/gold|rgba\(201/);
  });
});

describe('PlanArrivalLine', () => {
  it('reads the London arrival and is not interactive', () => {
    render(<PlanArrivalLine line={{ kind: 'arrival', journey: OUT_JOURNEY, legs: [EK355, EK007], time: '07:10' }} />);
    expect(screen.getByText('Arrive')).toBeInTheDocument();
    expect(screen.getByText('EK 007')).toBeInTheDocument();
    expect(screen.getByText('London')).toBeInTheDocument();
    expect(screen.getByText('From Singapore, by way of Dubai.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('reads a transit line', () => {
    const journey = { ...OUT_JOURNEY, arrivesAt: '2027-01-26T05:10' };
    render(<PlanArrivalLine line={{ kind: 'transit', journey, legs: [EK355, EK007], date: '2027-01-25' }} />);
    expect(screen.getByText('All day')).toBeInTheDocument();
    expect(screen.getByText('On the way to London')).toBeInTheDocument();
    expect(screen.getByText('Lands 05:10 tomorrow.')).toBeInTheDocument();
  });
});
