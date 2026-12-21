// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import NextFixedLine from './NextFixedLine.jsx';
import DueLine from './DueLine.jsx';
import TodayRail from './TodayRail.jsx';
import TodayLines from './TodayLines.jsx';
import { computeToday } from '../../utils/todayModel.js';
import {
  BACK_JOURNEY, CITADINES, EK007, EK010, EK352, EK355, LONDON_FACTS, OUT_JOURNEY, londonDays,
} from '../logistics/londonFixtures.js';

afterEach(cleanup);

function model(iso, tick = {}) {
  const days = londonDays();
  for (const day of days) for (const stop of day.stops) if (tick[stop.id]) stop.doneAt = tick[stop.id];
  return computeToday({
    days, bookings: [EK355, EK007, EK010, EK352, CITADINES], journeys: [OUT_JOURNEY, BACK_JOURNEY],
    factsByBooking: LONDON_FACTS, now: new Date(iso), deviceTz: 'Asia/Singapore',
  });
}

function renderAll(m, props = {}) {
  const onOpenBooking = vi.fn();
  const onTick = vi.fn();
  render(
    <div>
      <NextFixedLine nextFixed={m.nextFixed} />
      <DueLine due={m.due} dayDate={m.day?.date} />
      <TodayRail
        earlier={m.earlier} rest={m.rest} restZoneLabel={m.restZoneLabel} calm={m.calm} here={m.here}
        dayDate={m.day?.date} onOpenBooking={onOpenBooking} onTick={onTick} {...props}
      />
      <TodayLines tonight={m.tonight} tomorrow={m.tomorrow} onOpenBooking={onOpenBooking} />
    </div>,
  );
  return { onOpenBooking, onTick };
}

describe('Today below the Now block', () => {
  it('next fixed time: plain at 5h, gold under an hour', () => {
    renderAll(model('2027-01-26T14:00:00+00:00'));
    expect(document.querySelector('.td-next-time')).toHaveTextContent('19:00');
    expect(screen.getAllByText(/Dishoom/).length).toBeGreaterThan(0);
    const count = screen.getByText('in 5h');
    expect(count).not.toHaveClass('is-soon');
    cleanup();
    renderAll(model('2027-01-26T18:20:00+00:00'));
    expect(screen.getByText('in 40m')).toHaveClass('is-soon');
  });

  it('before the flight: due line, journey row without a tick, tomorrow lands', () => {
    const { onOpenBooking } = renderAll(model('2027-01-23T16:00:00+08:00'));
    expect(screen.getByText(/Free cancellation until \u00b7 Citadines/)).toBeInTheDocument();
    expect(screen.getByText('in 16h')).toBeInTheDocument();
    expect(screen.getByText('Singapore to London')).toBeInTheDocument();
    expect(screen.getByText(/Lands 07:10 on Sunday/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Done with/ })).not.toBeInTheDocument();
    expect(screen.getByText('Lands 07:10 in London.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Singapore to London/ }));
    expect(onOpenBooking).toHaveBeenCalledWith(expect.objectContaining({ id: EK355.id }));
  });

  it('earlier fold with a tick, undo, and tick buttons only on places', () => {
    const m = model('2027-01-26T15:30:00+00:00', { british: '2027-01-26T15:30:00.000Z' });
    const { onTick } = renderAll(m);
    expect(screen.getByText('2 earlier')).toBeInTheDocument();
    expect(screen.queryByText('Undo')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /2 earlier/ }));
    expect(screen.getAllByText(/done 15:30/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(onTick).toHaveBeenCalledWith(expect.objectContaining({ id: 'british' }), false);
    fireEvent.click(screen.getByRole('button', { name: "Done with Dishoom King's Cross" }));
    expect(onTick).toHaveBeenCalledWith(expect.objectContaining({ id: 'dishoom' }), true);
  });

  it('a place still ahead has a tick button; a booking or journey row has none', () => {
    const { onTick } = renderAll(model('2027-01-26T11:00:00+00:00'));
    fireEvent.click(screen.getByRole('button', { name: 'Done with Daunt Books Marylebone' }));
    expect(onTick).toHaveBeenCalledWith(expect.objectContaining({ id: 'daunt' }), true);
  });

  it('in Dubai: rail in London time, tonight shows check-in, hotel is not a row', () => {
    renderAll(model('2027-01-24T01:25:00+04:00'));
    expect(screen.getByText(/London time/)).toBeInTheDocument();
    for (const name of ['Borough Market', 'Tate Modern', 'St. JOHN Smithfield']) {
      expect(screen.getByText(name)).toBeInTheDocument();
    }
    expect(screen.getByText('Check-in from 09:30')).toBeInTheDocument();
    const rail = screen.getByRole('region', { name: 'The rest of today' });
    expect(within(rail).queryByText(/Citadines/)).not.toBeInTheDocument();
  });

  it('tomorrow\'s check-out reads as a deadline, naming what follows it when there is something (F-41-50)', () => {
    const checkout = { kind: 'checkout', time: '11:00', title: 'Test Hotel', zoneLabel: null, then: null };
    const { rerender } = render(<TodayLines tomorrow={checkout} />);
    expect(screen.getByText('Check out by 11:00 from Test Hotel.')).toBeInTheDocument();
    rerender(<TodayLines tomorrow={{ ...checkout, then: { time: '14:00', title: 'Museum', zoneLabel: 'London time' } }} />);
    expect(screen.getByText('Check out by 11:00 from Test Hotel. Then Museum at 14:00 (London time).')).toBeInTheDocument();
  });

  it('after landing: the arrival line sits on the rail, no tick', () => {
    renderAll(model('2027-01-24T07:40:00+00:00'));
    expect(screen.getByText('London')).toBeInTheDocument();
    expect(screen.getByText('From Singapore, by way of Dubai.')).toBeInTheDocument();
    expect(screen.getByTestId('plan-arrival-line').querySelector('button')).toBeNull();
  });

  it('nothing else on the clock: calm line and no rail', () => {
    renderAll(model('2027-01-23T22:30:00+08:00'));
    expect(screen.getByText('Nothing else on the clock today.')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'The rest of today' })).not.toBeInTheDocument();
  });

  it('a place with a note expands to the full note and carries no photo', () => {
    renderAll(model('2027-01-24T07:40:00+00:00'));
    const row = screen.getByRole('button', { name: /^Borough Market/ });
    expect(row).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getAllByText('Lunch, then walk the river.')).toHaveLength(1);
    fireEvent.click(row);
    expect(screen.getAllByText('Lunch, then walk the river.')).toHaveLength(2);
    expect(document.querySelector('img')).toBeNull();
  });
});
