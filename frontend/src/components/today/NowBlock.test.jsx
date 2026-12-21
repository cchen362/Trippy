// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import NowBlock from './NowBlock.jsx';
import { bookingsApi } from '../../services/bookingsApi.js';
import { computeToday } from '../../utils/todayModel.js';
import {
  BACK_JOURNEY, CITADINES, EK007, EK010, EK352, EK355, LONDON_FACTS, OUT_JOURNEY, londonDays,
} from '../logistics/londonFixtures.js';

vi.mock('../../services/bookingsApi.js', () => ({ bookingsApi: { lookupFlight: vi.fn() } }));

const MAP = { deepLinkProvider: 'google' };
const BOOKINGS = [EK355, EK007, EK010, EK352, CITADINES];

function today(when, { days = londonDays(), bookings = BOOKINGS } = {}) {
  return computeToday({
    days, bookings, journeys: [OUT_JOURNEY, BACK_JOURNEY], factsByBooking: LONDON_FACTS, now: new Date(when), deviceTz: 'Asia/Singapore',
  });
}

function draw(when, props = {}, options) {
  const model = today(when, options);
  const handlers = { onOpenBooking: vi.fn(), onTick: vi.fn() };
  const view = render(
    <NowBlock item={model.now} now={new Date(when)} here={model.here} mapConfig={MAP} {...handlers} {...props} />,
  );
  return { model, ...handlers, ...view };
}

const gold = (container) => [...container.querySelectorAll('.td-count, .td-gold')];

beforeEach(() => {
  window.sessionStorage.clear();
  bookingsApi.lookupFlight.mockReset();
  bookingsApi.lookupFlight.mockResolvedValue({ flight: { lookupStatus: 'unavailable' } });
});
afterEach(cleanup);

describe('NowBlock, a journey by phase', () => {
  it('before: terminal, cabin, seat and reference; counts down; Navigate to Changi; Status; one gold element', async () => {
    const { container } = draw('2027-01-23T19:30+08:00');
    expect(screen.getByText('Emirates')).toBeInTheDocument();
    expect(screen.getByText('EK 355 + EK 007')).toBeInTheDocument();
    expect(screen.getByText('21:00')).toBeInTheDocument();
    expect(screen.getByText('in 1h 30m')).toBeInTheDocument();
    expect(screen.getByText('Singapore to London')).toBeInTheDocument();
    for (const text of ['T1', 'Business', 'Seat 23K', 'Ref DEMO01']) expect(screen.getByText(text)).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /Navigate to SIN/ });
    expect(link.getAttribute('href')).toContain('1.3592');
    expect(link.getAttribute('href')).toContain('103.9894');
    expect(await screen.findByRole('button', { name: /status/i })).toBeInTheDocument();
    expect(gold(container)).toHaveLength(1);
    expect(gold(container)[0]).toHaveClass('td-count');
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.td-chevron')).not.toBeNull();
  });

  it('on the way: counts what is left, and has neither Navigate nor Status', () => {
    draw('2027-01-23T22:30+08:00');
    expect(screen.getByText('On the way to Dubai')).toBeInTheDocument();
    expect(screen.getByText(/to go$/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Navigate/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /status/i })).toBeNull();
  });

  it('on the way on a later leg: a countdown has no clock time, so it carries no zone label', () => {
    const { model, container } = draw('2027-01-24T05:00+00:00');
    expect(model.now.zoneLabel).toBeTruthy();
    expect(screen.getByText('On the way to London')).toBeInTheDocument();
    expect(container.querySelector('.td-zone')).toBeNull();
  });

  it('between legs: the next leg with its departure time and Status, no Navigate', async () => {
    draw('2027-01-24T01:25+04:00');
    expect(screen.getByText('EK 007 to London')).toBeInTheDocument();
    expect(screen.getByText('03:10')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /status/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Navigate/ })).toBeNull();
  });

  it('tapping or pressing Enter opens the focus leg in the sheet', () => {
    const { onOpenBooking } = draw('2027-01-23T19:30+08:00');
    const block = screen.getByRole('button', { name: /Singapore to London\. Opens details\./ });
    fireEvent.click(block);
    fireEvent.keyDown(block, { key: 'Enter' });
    expect(onOpenBooking).toHaveBeenCalledTimes(2);
    expect(onOpenBooking.mock.calls[0][0].id).toBe('ek355');
  });
});

describe('NowBlock, a place', () => {
  it('Up next: Done ticks, no sheet, no chevron; the eyebrow is gold, or nothing is when muted', () => {
    const { container, onTick, model, onOpenBooking } = draw('2027-01-26T14:00+00:00');
    expect(screen.getByText('Up next')).toBeInTheDocument();
    expect(screen.getByText('British Museum')).toBeInTheDocument();
    expect(container.querySelector('.td-chevron')).toBeNull();
    expect(gold(container)).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /Done/ }));
    expect(onTick).toHaveBeenCalledWith(model.now);
    fireEvent.click(container.querySelector('section'));
    expect(onOpenBooking).not.toHaveBeenCalled();
    cleanup();
    const muted = draw('2027-01-26T14:00+00:00', { muteEyebrow: true });
    expect(gold(muted.container)).toHaveLength(0);
    expect(muted.container.querySelector('.td-now-eyebrow')).toHaveClass('is-mute');
  });

  it('a timed place: note, duration, countdown, no tick of its own colour', () => {
    const { container } = draw('2027-01-26T08:00+00:00');
    expect(screen.getByText('Client workshop')).toBeInTheDocument();
    expect(screen.getByText('Level 31, ask for reception pass.')).toBeInTheDocument();
    expect(screen.getByText('2 hours')).toBeInTheDocument();
    expect(screen.getByText('in 1h 30m')).toBeInTheDocument();
    expect(screen.getByText('booked')).toBeInTheDocument();
    expect(gold(container)).toHaveLength(1);
  });

  it('a stored photo is drawn with its credit; a journey never draws one', () => {
    const days = londonDays();
    const workshop = days[3].stops.find((s) => s.id === 'workshop');
    workshop.unsplashPhotoUrl = 'https://images.unsplash.com/photo-1';
    workshop.photoAttribution = { photographer: 'Ada', photographerUrl: 'https://u.test/ada', unsplashUrl: 'https://u.test' };
    const { container } = draw('2027-01-26T08:00+00:00', {}, { days });
    expect(container.querySelector('img.td-photo')).toHaveAttribute('src', 'https://images.unsplash.com/photo-1');
    expect(screen.getByRole('link', { name: 'Ada' })).toHaveAttribute('target', '_blank');
    expect(screen.getByRole('link', { name: 'Unsplash' })).toBeInTheDocument();
    cleanup();
    const journey = draw('2027-01-23T19:30+08:00');
    expect(journey.container.querySelector('img')).toBeNull();
  });
});

describe('NowBlock, a hotel', () => {
  it('check-in: the time it opens, a tap opens the sheet, the cancellation condition shows', () => {
    const { container, onOpenBooking } = draw('2027-01-24T07:40+00:00');
    expect(screen.getByText('Check-in from 09:30.')).toBeInTheDocument();
    expect(screen.getByText('Ref 00000SH000000')).toBeInTheDocument();
    expect(container.querySelector('img')).toBeNull();
    fireEvent.click(container.querySelector('section'));
    expect(onOpenBooking).toHaveBeenCalledWith(CITADINES);
  });

  it('check-out: names the hour', () => {
    draw('2027-01-28T08:30+00:00');
    expect(screen.getByText('Check out by')).toBeInTheDocument();
    expect(screen.getByText('11:00')).toBeInTheDocument();
  });

  it('tonight: check-out day and hour, with a gold eyebrow', () => {
    const { container } = draw('2027-01-26T21:30+00:00');
    expect(screen.getByText('Check out by 11:00 on Thursday.')).toBeInTheDocument();
    expect(screen.getByText('Tonight')).toHaveClass('td-gold');
    expect(gold(container)).toHaveLength(1);
  });
});

describe('NowBlock, Ticket', () => {
  const withDocs = (documents) => ({ ...CITADINES, documents });
  const doc = (n, extra = {}) => ({ url: `/files/${n}.pdf`, filename: null, mediaType: 'application/pdf', source: 'attachment', ...extra });

  it('no document: no Ticket button', () => {
    draw('2027-01-24T07:40+00:00');
    expect(screen.queryByRole('button', { name: /Ticket/ })).toBeNull();
  });

  it('one document: Ticket opens the viewer without opening the sheet', () => {
    const { onOpenBooking } = draw('2027-01-24T07:40+00:00', {}, { bookings: [EK355, EK007, EK010, EK352, withDocs([doc(1)])] });
    fireEvent.click(screen.getByRole('button', { name: /Ticket/ }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(onOpenBooking).not.toHaveBeenCalled();
  });

  it('two documents: Ticket lists both, each opens the viewer', () => {
    draw('2027-01-24T07:40+00:00', {}, { bookings: [EK355, EK007, EK010, EK352, withDocs([doc(1), doc(2, { filename: 'Voucher.pdf' })])] });
    fireEvent.click(screen.getByRole('button', { name: /Ticket/ }));
    expect(screen.getByRole('button', { name: 'Document 1' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Voucher.pdf' }));
    expect(screen.getByRole('dialog', { name: 'Voucher.pdf' })).toBeInTheDocument();
  });
});

describe('NowBlock, nothing', () => {
  it('renders nothing without an item', () => {
    const { container } = render(<NowBlock item={null} now={new Date()} />);
    expect(container).toBeEmptyDOMElement();
  });
});
