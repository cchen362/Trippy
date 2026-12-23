// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import NewTripModal from './NewTripModal.jsx';
import { aiApi } from '../../services/aiApi.js';
import { bookingsApi } from '../../services/bookingsApi.js';
import { importApi } from '../../services/importApi.js';

vi.mock('../../context/AiStatusContext.jsx', () => ({ useAiStatus: () => ({ off: false, reportRefusal: () => false }) }));
vi.mock('../../services/aiApi.js', () => ({ aiApi: { preview: vi.fn() } }));
vi.mock('../../services/importApi.js', async (importOriginal) => ({
  ...(await importOriginal()),
  importApi: { createArtifact: vi.fn() },
}));

const CHINA = { startDate: '2026-12-24', endDate: '2026-12-26', place: 'China' };
const LINE = 'AI pauses 24 – 26 Dec for your days in China.';
const lookupCities = async () => ({ suggestions: [{ label: 'Shanghai', countryCode: 'CN', kind: 'city', placeId: 'p' }] });
const settle = (ms) => act(() => vi.advanceTimersByTimeAsync(ms));
const dates = () => document.querySelectorAll('input[type="date"]');
const setDate = (index, value) => fireEvent.change(dates()[index], { target: { value } });

const modal = (props = {}) => <NewTripModal open onClose={vi.fn()} onSubmit={vi.fn()} lookupCities={lookupCities} {...props} />;

async function addShanghai() {
  fireEvent.change(screen.getByLabelText('Destinations'), { target: { value: 'Shanghai' } });
  await settle(1000);
  fireEvent.click(screen.getByText('Shanghai').closest('button'));
}

beforeEach(() => {
  vi.useFakeTimers();
  aiApi.preview.mockReset().mockResolvedValue({ windows: [CHINA] });
  vi.spyOn(bookingsApi, 'lookupDestinationBounds').mockResolvedValue({ bounds: { low: { lat: 1, lng: 2 }, high: { lat: 3, lng: 4 } } });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('NewTripModal — when AI pauses for the trip being made (D-43-15, Plan 43)', () => {
  it('says so once a destination and both dates are in, and asks the server once', async () => {
    render(modal());
    fireEvent.click(screen.getByRole('button', { name: /start from scratch/ }));
    await addShanghai();
    setDate(0, '2026-12-24');
    await settle(1000);
    expect(aiApi.preview).not.toHaveBeenCalled();
    setDate(1, '2026-12-26');
    await settle(1000);
    expect(screen.getByText(LINE)).toBeInTheDocument();
    expect(aiApi.preview).toHaveBeenCalledTimes(1);
    expect(aiApi.preview).toHaveBeenCalledWith({
      tripId: null, startDate: '2026-12-24', endDate: '2026-12-26', destinations: [{ city: 'Shanghai', countryCode: 'CN', kind: 'city' }],
    });
  });

  it('never asks about a half-typed year or dates out of order, and drops a line that no longer applies', async () => {
    render(modal());
    fireEvent.click(screen.getByRole('button', { name: /start from scratch/ }));
    await addShanghai();
    setDate(0, '2026-12-24');
    setDate(1, '2026-12-26');
    await settle(1000);
    expect(screen.getByText(LINE)).toBeInTheDocument();
    setDate(0, '0002-12-24');
    await settle(1000);
    expect(screen.queryByText(LINE)).not.toBeInTheDocument();
    setDate(0, '2026-12-27');
    await settle(1000);
    expect(aiApi.preview).toHaveBeenCalledTimes(1);
  });

  it('shows the newest answer when an older one arrives late', async () => {
    let answerFirst;
    aiApi.preview.mockReset()
      .mockImplementationOnce(() => new Promise((resolve) => { answerFirst = resolve; }))
      .mockResolvedValueOnce({ windows: [] });
    render(modal());
    fireEvent.click(screen.getByRole('button', { name: /start from scratch/ }));
    await addShanghai();
    setDate(0, '2026-12-24');
    setDate(1, '2026-12-26');
    await settle(400);
    setDate(1, '2026-12-28');
    await settle(400);
    answerFirst({ windows: [CHINA] });
    await settle(400);
    expect(aiApi.preview).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/AI pauses/)).not.toBeInTheDocument();
  });

  it('sends the bookings read from documents with the dates they gave', async () => {
    const hotel = {
      type: 'hotel', title: 'Shanghai Hotel', startDatetime: '2026-12-24T15:00', endDatetime: '2026-12-26T11:00',
      detailsJson: { city: 'Shanghai', countryCode: 'CN' },
    };
    importApi.createArtifact.mockResolvedValue({ artifact: { id: 'a1' }, extraction: { isTravelRelated: true, bookings: [hotel] } });
    render(modal());
    fireEvent.change(document.querySelector('textarea'), { target: { value: 'a hotel confirmation' } });
    fireEvent.click(screen.getByRole('button', { name: 'Extract' }));
    await settle(0); // the reading ends and fills the form in
    await settle(1000);
    expect(screen.getByText(LINE)).toBeInTheDocument();
    expect(aiApi.preview).toHaveBeenCalledWith(expect.objectContaining({
      startDate: '2026-12-24', endDate: '2026-12-26', bookings: [expect.objectContaining({ type: 'hotel', detailsJson: hotel.detailsJson })],
    }));
  });
});
