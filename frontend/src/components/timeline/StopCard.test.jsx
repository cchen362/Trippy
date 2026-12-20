// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import '@testing-library/jest-dom/vitest';
import StopCard from './StopCard.jsx';
import { unsplashService } from '../../services/unsplashService';

vi.mock('../../services/unsplashService', () => ({
  unsplashService: { search: vi.fn() },
}));

afterEach(cleanup);

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const STOP = { id: 'stop-1', dayId: 'day-1', type: 'experience', title: 'Fushimi Inari', note: '' };
const DAYS = [
  { id: 'day-1' },
  { id: 'day-2', city: 'Osaka' },
];

function renderCard(props = {}) {
  return render(
    <MemoryRouter>
      <StopCard
        stop={STOP}
        expanded
        onToggle={() => {}}
        onDelete={() => {}}
        onUpdate={() => {}}
        days={DAYS}
        onMove={() => Promise.resolve()}
        {...props}
      />
    </MemoryRouter>,
  );
}

describe('StopCard co-pilot entry point', () => {
  it('renders only while expanded and forwards exact stop context', () => {
    const onOpenCopilot = vi.fn();
    renderCard({ onOpenCopilot });

    fireEvent.click(screen.getByRole('button', { name: /ask co-pilot/i }));
    expect(onOpenCopilot).toHaveBeenCalledWith({
      tab: 'plan',
      dayId: 'day-1',
      stopId: 'stop-1',
    });

    cleanup();
    renderCard({ expanded: false, onOpenCopilot });
    expect(screen.queryByRole('button', { name: /ask co-pilot/i })).not.toBeInTheDocument();
  });
});

describe('StopCard — per-stop move pending state (Wave 4 §4.2)', () => {
  it('disables move controls while its own move request is in flight, then re-enables on settle', async () => {
    const pending = deferred();
    const onMove = vi.fn(() => pending.promise);
    renderCard({ onMove });

    fireEvent.click(screen.getByRole('button', { name: /move to →/i }));
    const targetButton = screen.getByRole('button', { name: /day 2 · osaka/i });
    fireEvent.click(targetButton);

    expect(onMove).toHaveBeenCalledWith('stop-1', 'day-2');
    await waitFor(() => expect(targetButton).toBeDisabled());
    expect(screen.getByRole('button', { name: /cancel/i })).toBeDisabled();
    expect(screen.getByText(/moving…/i)).toBeInTheDocument();

    pending.resolve();
    await waitFor(() => expect(targetButton).not.toBeDisabled());
    expect(screen.getByText(/move to/i)).toBeInTheDocument();
  });

  it('re-enables controls after a failed move (rejection does not leave the card stuck pending)', async () => {
    const pending = deferred();
    const onMove = vi.fn(() => pending.promise);
    renderCard({ onMove });

    fireEvent.click(screen.getByRole('button', { name: /move to →/i }));
    const targetButton = screen.getByRole('button', { name: /day 2 · osaka/i });
    fireEvent.click(targetButton);
    await waitFor(() => expect(targetButton).toBeDisabled());

    pending.reject(new Error('network drop'));
    await waitFor(() => expect(targetButton).not.toBeDisabled());
  });

  it('ignores a second click on the same target while a move is already in flight', async () => {
    const pending = deferred();
    const onMove = vi.fn(() => pending.promise);
    renderCard({ onMove });

    fireEvent.click(screen.getByRole('button', { name: /move to →/i }));
    const targetButton = screen.getByRole('button', { name: /day 2 · osaka/i });
    fireEvent.click(targetButton);
    await waitFor(() => expect(targetButton).toBeDisabled());

    fireEvent.click(targetButton);
    expect(onMove).toHaveBeenCalledTimes(1);

    pending.resolve();
  });
});

describe('StopCard — move chip city label (bug b: resolved city)', () => {
  it('shows the resolved city, not the raw seed city, on a move chip', () => {
    const days = [
      { id: 'day-1' },
      { id: 'day-2', city: 'Shanghai', resolvedCity: 'Hangzhou' },
    ];
    renderCard({ days });

    fireEvent.click(screen.getByRole('button', { name: /move to →/i }));
    expect(screen.getByRole('button', { name: /day 2 · hangzhou/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /day 2 · shanghai/i })).not.toBeInTheDocument();
  });
});

describe('StopCard — photo attribution (Plan 10 Wave 1 §1.4)', () => {
  const PHOTO_ATTRIBUTION = {
    photographer: 'Jane Doe',
    photographerUrl: 'https://unsplash.com/@janedoe?utm_source=trippy&utm_medium=referral',
    unsplashUrl: 'https://unsplash.com/photos/photo-123?utm_source=trippy&utm_medium=referral',
  };

  it('renders the credit line in the expanded state when a photo and attribution are present', () => {
    renderCard({
      stop: { ...STOP, unsplashPhotoUrl: 'https://images.unsplash.com/photo-123', photoAttribution: PHOTO_ATTRIBUTION },
    });

    expect(screen.getByText(/photo —/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Jane Doe' })).toHaveAttribute('href', PHOTO_ATTRIBUTION.photographerUrl);
    expect(screen.getByRole('link', { name: 'Unsplash' })).toHaveAttribute('href', PHOTO_ATTRIBUTION.unsplashUrl);
  });

  it('omits the credit line when there is no photo', () => {
    renderCard({ stop: { ...STOP, unsplashPhotoUrl: null, photoAttribution: null } });
    expect(screen.queryByText(/photo —/i)).not.toBeInTheDocument();
  });

  it('omits the credit line when a photo is present but has no attribution', () => {
    renderCard({
      stop: { ...STOP, unsplashPhotoUrl: 'https://images.unsplash.com/photo-123', photoAttribution: null },
    });
    expect(screen.queryByText(/photo —/i)).not.toBeInTheDocument();
  });

  it('never renders the credit line (or the image) on the collapsed card — collapsed DOM stays unchanged', () => {
    renderCard({
      expanded: false,
      stop: { ...STOP, unsplashPhotoUrl: 'https://images.unsplash.com/photo-123', photoAttribution: PHOTO_ATTRIBUTION },
    });
    expect(screen.queryByText(/photo —/i)).not.toBeInTheDocument();
  });
});

describe('StopCard — photo swap (Plan 10 Wave 4 §4.1)', () => {
  afterEach(() => {
    unsplashService.search.mockReset();
  });

  it('shows a Photo → trigger for a non-transit stop, and hides it for a transit stop', () => {
    renderCard();
    expect(screen.getByRole('button', { name: /photo →/i })).toBeInTheDocument();

    cleanup();
    renderCard({ stop: { ...STOP, type: 'transit' } });
    expect(screen.queryByRole('button', { name: /photo →/i })).not.toBeInTheDocument();
  });

  it('fetches candidates by photoQuery (falling back to title), excludes the current photo, and renders thumbnails', async () => {
    unsplashService.search.mockResolvedValue({
      photos: [
        { id: 'p1', url: 'https://images.unsplash.com/p1', alt: 'one', photographer: 'A', photographerUrl: 'https://unsplash.com/@a', unsplashUrl: 'https://unsplash.com/photos/p1', downloadLocation: 'https://api.unsplash.com/dl/p1' },
        { id: 'current', url: 'https://images.unsplash.com/current', alt: 'current', photographer: 'B', photographerUrl: 'https://unsplash.com/@b', unsplashUrl: 'https://unsplash.com/photos/current', downloadLocation: 'https://api.unsplash.com/dl/current' },
        { id: 'p2', url: 'https://images.unsplash.com/p2', alt: 'two', photographer: 'C', photographerUrl: 'https://unsplash.com/@c', unsplashUrl: 'https://unsplash.com/photos/p2', downloadLocation: 'https://api.unsplash.com/dl/p2' },
      ],
    });

    renderCard({
      stop: { ...STOP, photoQuery: 'fushimi inari shrine', unsplashPhotoId: 'current' },
    });

    fireEvent.click(screen.getByRole('button', { name: /photo →/i }));

    expect(unsplashService.search).toHaveBeenCalledWith('fushimi inari shrine');

    await waitFor(() => expect(screen.getByAltText('one')).toBeInTheDocument());
    expect(screen.getByAltText('two')).toBeInTheDocument();
    expect(screen.queryByAltText('current')).not.toBeInTheDocument();
  });

  it('falls back to the stop title when photoQuery is absent', () => {
    unsplashService.search.mockResolvedValue({ photos: [] });
    renderCard({ stop: { ...STOP, photoQuery: undefined } });

    fireEvent.click(screen.getByRole('button', { name: /photo →/i }));

    expect(unsplashService.search).toHaveBeenCalledWith(STOP.title);
  });

  it('applies the exact wire contract when a thumbnail is clicked', async () => {
    const photo = {
      id: 'p1',
      url: 'https://images.unsplash.com/p1',
      alt: 'one',
      photographer: 'A',
      photographerUrl: 'https://unsplash.com/@a',
      unsplashUrl: 'https://unsplash.com/photos/p1',
      downloadLocation: 'https://api.unsplash.com/dl/p1',
    };
    unsplashService.search.mockResolvedValue({ photos: [photo] });
    const onUpdate = vi.fn().mockResolvedValue();

    renderCard({
      stop: { ...STOP, photoQuery: 'fushimi inari shrine' },
      onUpdate,
    });

    fireEvent.click(screen.getByRole('button', { name: /photo →/i }));
    const thumb = await screen.findByAltText('one');
    fireEvent.click(thumb.closest('button'));

    await waitFor(() => expect(onUpdate).toHaveBeenCalledWith('stop-1', {
      unsplashPhotoUrl: 'https://images.unsplash.com/p1',
      unsplashPhotoId: 'p1',
      photoAttribution: {
        photographer: 'A',
        photographerUrl: 'https://unsplash.com/@a',
        unsplashUrl: 'https://unsplash.com/photos/p1',
      },
      photoQuery: 'fushimi inari shrine',
      photoDownloadLocation: 'https://api.unsplash.com/dl/p1',
    }));
  });
});

describe('StopCard — photo picker search field', () => {
  const photo = (id) => ({
    id,
    url: `https://images.unsplash.com/${id}`,
    alt: id,
    photographer: 'A',
    photographerUrl: 'https://unsplash.com/@a',
    unsplashUrl: `https://unsplash.com/photos/${id}`,
    downloadLocation: `https://api.unsplash.com/dl/${id}`,
  });
  const openPicker = (props = {}) => {
    renderCard({ stop: { ...STOP, photoQuery: 'London artisan bakery sourdough loaves' }, ...props });
    fireEvent.click(screen.getByRole('button', { name: /photo →/i }));
    return screen.getByRole('textbox', { name: 'Photo search' });
  };

  afterEach(() => {
    unsplashService.search.mockReset();
  });

  it('prefills the field with the query it is showing and searches it once', async () => {
    unsplashService.search.mockResolvedValue({ photos: [photo('p1')] });
    const field = openPicker();
    expect(field).toHaveValue('London artisan bakery sourdough loaves');
    await screen.findByAltText('p1');
    expect(unsplashService.search).toHaveBeenCalledTimes(1);
  });

  it('does not search while typing, and searches the typed words on submit', async () => {
    unsplashService.search.mockResolvedValue({ photos: [photo('p1')] });
    const field = openPicker();
    await screen.findByAltText('p1');
    unsplashService.search.mockClear();
    unsplashService.search.mockResolvedValue({ photos: [photo('p2')] });

    fireEvent.change(field, { target: { value: 'Citadines Barbican London' } });
    expect(unsplashService.search).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(unsplashService.search).toHaveBeenCalledTimes(1);
    expect(unsplashService.search).toHaveBeenCalledWith('Citadines Barbican London');
    await screen.findByAltText('p2');
    expect(screen.queryByAltText('p1')).not.toBeInTheDocument();
  });

  it('submits with the Enter key', async () => {
    unsplashService.search.mockResolvedValue({ photos: [] });
    const field = openPicker();
    await screen.findByText('No photos found');
    unsplashService.search.mockClear();
    fireEvent.change(field, { target: { value: 'hotel lobby' } });
    fireEvent.submit(field.closest('form'));
    expect(unsplashService.search).toHaveBeenCalledWith('hotel lobby');
  });

  it('does not send a query under 2 characters', async () => {
    unsplashService.search.mockResolvedValue({ photos: [] });
    const field = openPicker();
    await screen.findByText('No photos found');
    unsplashService.search.mockClear();
    fireEvent.change(field, { target: { value: ' a ' } });
    expect(screen.getByRole('button', { name: 'Search' })).toBeDisabled();
    fireEvent.submit(field.closest('form'));
    expect(unsplashService.search).not.toHaveBeenCalled();
  });

  it('stores the query that produced the chosen photo as photoQuery', async () => {
    unsplashService.search.mockResolvedValue({ photos: [] });
    const onUpdate = vi.fn().mockResolvedValue();
    const field = openPicker({ onUpdate });
    await screen.findByText('No photos found');
    unsplashService.search.mockResolvedValue({ photos: [photo('p9')] });
    fireEvent.change(field, { target: { value: 'Citadines Barbican London' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    fireEvent.click((await screen.findByAltText('p9')).closest('button'));

    await waitFor(() => expect(onUpdate).toHaveBeenCalledWith('stop-1', expect.objectContaining({
      unsplashPhotoId: 'p9',
      photoQuery: 'Citadines Barbican London',
      photoDownloadLocation: 'https://api.unsplash.com/dl/p9',
    })));
  });

  it('shows the loading state, the no-results state and the error state', async () => {
    const pending = deferred();
    unsplashService.search.mockReturnValue(pending.promise);
    const field = openPicker();
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    pending.resolve({ photos: [] });
    await screen.findByText('No photos found');

    unsplashService.search.mockRejectedValue(new Error('boom'));
    fireEvent.change(field, { target: { value: 'anything else' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await screen.findByText('Photos unavailable');
  });

  it('keeps typing and submitting from collapsing the card', async () => {
    unsplashService.search.mockResolvedValue({ photos: [] });
    const onToggle = vi.fn();
    const field = openPicker({ onToggle });
    await screen.findByText('No photos found');
    fireEvent.click(field);
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(onToggle).not.toHaveBeenCalled();
  });
});

describe('StopCard — notes (Plan 39 W3)', () => {
  const NOTE = 'Shoot from the bridge.\nhttps://a.com/tips today';

  it('collapsed card with a note shows it with a safe link', () => {
    renderCard({ expanded: false, stop: { ...STOP, note: NOTE } });
    expect(screen.getByTestId('note-text')).toHaveTextContent('Shoot from the bridge.');
    const link = screen.getByRole('link', { name: 'https://a.com/tips' });
    expect(link).toHaveAttribute('target', '_blank');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('collapsed card with no note renders no note element', () => {
    renderCard({ expanded: false });
    expect(screen.queryByTestId('note-text')).not.toBeInTheDocument();
  });

  it('expanded card with a note shows the read view and Edit note, no textarea', () => {
    renderCard({ stop: { ...STOP, note: NOTE } });
    expect(screen.getAllByTestId('note-text')).toHaveLength(1);
    expect(screen.getByRole('button', { name: /edit note/i })).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('Edit note opens a focused textarea; blur saves and returns to the read view', async () => {
    const onUpdate = vi.fn(() => Promise.resolve());
    renderCard({ stop: { ...STOP, note: 'old' }, onUpdate });
    fireEvent.click(screen.getByRole('button', { name: /edit note/i }));
    const box = screen.getByRole('textbox');
    expect(box).toHaveValue('old');
    expect(box).toHaveFocus();

    fireEvent.change(box, { target: { value: 'new note' } });
    fireEvent.blur(box);
    expect(onUpdate).toHaveBeenCalledWith('stop-1', { note: 'new note' });
    await waitFor(() => expect(screen.queryByRole('textbox')).not.toBeInTheDocument());
    expect(screen.getByTestId('note-text')).toHaveTextContent('new note');
  });

  it('stays in edit mode when the save fails', async () => {
    const onUpdate = vi.fn(() => Promise.reject(new Error('nope')));
    renderCard({ stop: { ...STOP, note: 'old' }, onUpdate });
    fireEvent.click(screen.getByRole('button', { name: /edit note/i }));
    const box = screen.getByRole('textbox');
    fireEvent.change(box, { target: { value: 'changed' } });
    fireEvent.blur(box);
    await waitFor(() => expect(onUpdate).toHaveBeenCalled());
    expect(screen.getByRole('textbox')).toHaveValue('changed');
  });

  it('expanded card with an empty note shows the textarea directly', () => {
    renderCard();
    expect(screen.getByRole('textbox')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /edit note/i })).not.toBeInTheDocument();
  });

  it('clicking a link in the note does not toggle the card', () => {
    const onToggle = vi.fn();
    renderCard({ expanded: false, onToggle, stop: { ...STOP, note: NOTE } });
    fireEvent.click(screen.getByRole('link'));
    expect(onToggle).not.toHaveBeenCalled();
  });
});

describe('StopCard — Navigate (Plan 39 W3)', () => {
  it('shows a Navigate link for a located stop', () => {
    renderCard({ expanded: false, stop: { ...STOP, lat: 51.5, lng: -0.12, countryCode: 'GB' } });
    const link = screen.getByRole('link', { name: /navigate to fushimi inari/i });
    expect(link.getAttribute('href')).toMatch(/^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=51\.5,-0\.12/);
  });

  it('shows no Navigate link without coordinates', () => {
    renderCard({ expanded: false, stop: { ...STOP, lat: null, lng: null, countryCode: 'GB' } });
    expect(screen.queryByRole('link', { name: /navigate to/i })).not.toBeInTheDocument();
  });
});

describe('StopCard — editing the time (Plan 39 W3b, D-39-18)', () => {
  const TIMED = { ...STOP, time: '14:00' };

  it('an expanded unlinked stop shows a time button that opens the editor', () => {
    renderCard({ stop: TIMED });
    const trigger = screen.getByRole('button', { name: 'Change time, now 14:00' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText('Time')).toHaveValue('14:00');
  });

  it('Flexible sends exactly { time: null } and closes the editor', async () => {
    const onUpdate = vi.fn(() => Promise.resolve());
    renderCard({ stop: TIMED, onUpdate });
    fireEvent.click(screen.getByRole('button', { name: /change time/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Flexible' }));
    expect(onUpdate).toHaveBeenCalledWith('stop-1', { time: null });
    await waitFor(() => expect(screen.queryByLabelText('Time')).not.toBeInTheDocument());
  });

  it('a flexible stop can be given a time', () => {
    const onUpdate = vi.fn(() => Promise.resolve());
    renderCard({ onUpdate });
    fireEvent.click(screen.getByRole('button', { name: 'Set a time, now flexible' }));
    expect(screen.queryByRole('button', { name: 'Flexible' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '10:15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set' }));
    expect(onUpdate).toHaveBeenCalledWith('stop-1', { time: '10:15' });
  });

  it('a booking-linked stop shows its time as plain text with no button', () => {
    renderCard({ stop: { ...TIMED, bookingId: 'b-1' } });
    expect(screen.getByText('14:00')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /change time|set a time/i })).not.toBeInTheDocument();
  });

  it('a collapsed card shows no time button', () => {
    renderCard({ expanded: false, stop: TIMED });
    expect(screen.queryByRole('button', { name: /change time|set a time/i })).not.toBeInTheDocument();
  });

  it('collapsing the card closes the editor', () => {
    const { rerender } = renderCard({ stop: TIMED });
    fireEvent.click(screen.getByRole('button', { name: /change time/i }));
    expect(screen.getByLabelText('Time')).toBeInTheDocument();
    rerender(
      <MemoryRouter>
        <StopCard stop={TIMED} expanded={false} onToggle={() => {}} onDelete={() => {}} onUpdate={() => {}} days={DAYS} onMove={() => Promise.resolve()} />
      </MemoryRouter>,
    );
    expect(screen.queryByLabelText('Time')).not.toBeInTheDocument();
  });

  it('the note save still sends exactly { note } with no time key', async () => {
    const onUpdate = vi.fn(() => Promise.resolve());
    renderCard({ stop: { ...TIMED, note: 'old' }, onUpdate });
    fireEvent.click(screen.getByRole('button', { name: /edit note/i }));
    const box = screen.getByRole('textbox');
    fireEvent.change(box, { target: { value: 'new' } });
    fireEvent.blur(box);
    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1));
    expect(onUpdate).toHaveBeenCalledWith('stop-1', { note: 'new' });
  });
});

describe('StopCard — a booking\'s own stop (D-39-20)', () => {
  const LINKED = { ...STOP, bookingId: 'b-1', note: 'Hotel Gion • ABC' };

  it('keeps Remove, confirms that the booking stays in Logistics, and removes on confirm', () => {
    const onDelete = vi.fn();
    renderCard({ stop: LINKED, onDelete });
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(screen.getByText(/booking stays in Logistics/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove?' }));
    expect(onDelete).toHaveBeenCalledWith('stop-1');
  });

  it('a native stop gets the plain confirmation, with no Logistics line', () => {
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(screen.queryByText(/booking stays in Logistics/i)).not.toBeInTheDocument();
  });

  it('shows the note read-only, with no Edit note button or text area, and keeps Photo and Ask co-pilot', () => {
    renderCard({ stop: LINKED, onOpenCopilot: () => {} });
    expect(screen.getByText('Hotel Gion • ABC')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit note' })).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/add notes/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Photo/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Ask co-pilot/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Move to/ })).not.toBeInTheDocument();
  });
});
