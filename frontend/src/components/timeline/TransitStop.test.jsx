// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import TransitStop from './TransitStop.jsx';

afterEach(cleanup);

const STOP = { id: 'stop-1', dayId: 'day-1', type: 'transit', title: 'Bullet Train', note: '' };

function renderTransitStop(props = {}) {
  return render(
    <TransitStop
      stop={STOP}
      index={0}
      expanded
      onExpand={() => {}}
      onDelete={() => {}}
      onUpdate={() => {}}
      days={[]}
      onMove={() => {}}
      {...props}
    />,
  );
}

describe('TransitStop — move chip city label (bug b: resolved city)', () => {
  it('shows the resolved city, not the raw seed city, on a move chip', () => {
    const days = [
      { id: 'day-1' },
      { id: 'day-2', city: 'Shanghai', resolvedCity: 'Hangzhou' },
    ];
    renderTransitStop({ days });

    fireEvent.click(screen.getByRole('button', { name: /move to →/i }));
    expect(screen.getByRole('button', { name: /day 2 · hangzhou/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /day 2 · shanghai/i })).not.toBeInTheDocument();
  });

  it('calls onMove directly with the stop id and target day id when a chip is clicked', () => {
    const days = [
      { id: 'day-1' },
      { id: 'day-2', city: 'Shanghai', resolvedCity: 'Hangzhou' },
    ];
    const onMove = vi.fn();
    renderTransitStop({ days, onMove });

    fireEvent.click(screen.getByRole('button', { name: /move to →/i }));
    fireEvent.click(screen.getByRole('button', { name: /day 2 · hangzhou/i }));

    expect(onMove).toHaveBeenCalledWith('stop-1', 'day-2');
  });
});

describe('TransitStop — notes and Navigate (Plan 39 W3)', () => {
  const NOTE = 'Platform 9\nhttps://rail.example/times today';

  it('collapsed with a note shows it with a safe link; without, nothing', () => {
    renderTransitStop({ expanded: false, stop: { ...STOP, note: NOTE } });
    expect(screen.getByTestId('note-text')).toHaveTextContent('Platform 9');
    expect(screen.getByRole('link', { name: 'https://rail.example/times' })).toHaveAttribute('target', '_blank');
    cleanup();
    renderTransitStop({ expanded: false });
    expect(screen.queryByTestId('note-text')).not.toBeInTheDocument();
  });

  it('clicking a note link does not expand the card', () => {
    const onExpand = vi.fn();
    renderTransitStop({ expanded: false, onExpand, stop: { ...STOP, note: NOTE } });
    fireEvent.click(screen.getByRole('link'));
    expect(onExpand).not.toHaveBeenCalled();
  });

  it('expanded with a note shows read view and Edit note, no textarea', () => {
    renderTransitStop({ stop: { ...STOP, note: NOTE } });
    expect(screen.getAllByTestId('note-text')).toHaveLength(1);
    expect(screen.getByRole('button', { name: /edit note/i })).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('Edit note opens a focused textarea; blur saves and returns to the read view', async () => {
    const onUpdate = vi.fn(() => Promise.resolve());
    renderTransitStop({ stop: { ...STOP, note: 'old' }, onUpdate });
    fireEvent.click(screen.getByRole('button', { name: /edit note/i }));
    const box = screen.getByRole('textbox');
    expect(box).toHaveFocus();
    fireEvent.change(box, { target: { value: 'new note' } });
    fireEvent.blur(box);
    expect(onUpdate).toHaveBeenCalledWith('stop-1', { note: 'new note' });
    await waitFor(() => expect(screen.queryByRole('textbox')).not.toBeInTheDocument());
    expect(screen.getByTestId('note-text')).toHaveTextContent('new note');
  });

  it('expanded with an empty note shows the textarea directly', () => {
    renderTransitStop();
    expect(screen.getByRole('textbox')).toBeInTheDocument();
  });

  it('shows Navigate only for a located stop', () => {
    renderTransitStop({ expanded: false, stop: { ...STOP, lat: 35.68, lng: 139.76, countryCode: 'JP' } });
    expect(screen.getByRole('link', { name: /navigate to bullet train/i }).getAttribute('href'))
      .toMatch(/^https:\/\/www\.google\.com\/maps/);
    cleanup();
    renderTransitStop({ expanded: false, stop: { ...STOP, lat: null, lng: null, countryCode: 'JP' } });
    expect(screen.queryByRole('link', { name: /navigate to/i })).not.toBeInTheDocument();
  });
});
