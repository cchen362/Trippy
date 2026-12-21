// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import ShareOutline from './ShareOutline.jsx';
import OpenAllButton from './ShareOpenAll.jsx';
import ShareFoot from './ShareFoot.jsx';
import ShareDayHead from './ShareDayHead.jsx';
import { buildShareDays } from './shareDay.js';
import { cityGroups } from './shareOutline.js';
import { LONDON_SHARE } from './shareFixtures.js';

afterEach(cleanup);

const groups = cityGroups(buildShareDays(LONDON_SHARE), LONDON_SHARE.trip.stays);
const photoDay = () => <img src="https://images.unsplash.com/photo-test" alt="" />;

const outline = (props = {}) => render(
  <ShareOutline groups={groups} openDates={new Set()} onToggleDay={() => {}} renderDay={photoDay} {...props} />,
);

describe('ShareOutline', () => {
  it('groups the days under their cities with nights and the stay', () => {
    outline();
    expect(screen.getByRole('heading', { name: /^London/ })).toHaveTextContent('London · 4 nights');
    expect(screen.getByRole('heading', { name: 'Singapore' })).toBeInTheDocument();
    expect(screen.getByText("Citadines Apart'hotel Barbican London")).toBeInTheDocument();
  });

  it('gives every day an anchor id, and sentences from the day rows', () => {
    const { container } = outline();
    expect(container.querySelector('li[data-date="2027-01-24"]')).not.toBeNull();
    expect(screen.getByText('Singapore to London · departs 21:00')).toBeInTheDocument();
    expect(screen.getByText('Arrive 07:10 · 12 places')).toBeInTheDocument();
  });

  it('a free day is a row with no control, and no chevron', () => {
    const { container } = outline();
    const free = container.querySelector('li[data-date="2027-01-25"]');
    expect(within(free).getByText('Free day')).toBeInTheDocument();
    expect(free.querySelector('button')).toBeNull();
    expect(free.querySelector('svg')).toBeNull();
  });

  it('a closed day renders no content, so no photo is asked for (D-42-1)', () => {
    const { container } = outline();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelectorAll('button[aria-expanded="false"]')).toHaveLength(4);
  });

  it('an open day renders its content in its own panel', () => {
    const { container } = outline({ openDates: new Set(['2027-01-24']) });
    const day = container.querySelector('li[data-date="2027-01-24"]');
    expect(day.querySelector('img')).not.toBeNull();
    expect(container.querySelectorAll('img')).toHaveLength(1);
    expect(day.querySelector('button')).toHaveAttribute('aria-expanded', 'true');
    expect(day.querySelector('button').getAttribute('aria-controls')).toBe(day.querySelector('.share-day-panel').id);
  });

  it('a tap on a row asks the page to toggle that date', () => {
    const onToggleDay = vi.fn();
    outline({ onToggleDay });
    fireEvent.click(screen.getByRole('button', { name: /SUN 24/ }));
    expect(onToggleDay).toHaveBeenCalledWith('2027-01-24');
  });

  it('marks Today only on the matching date', () => {
    const { container } = outline({ todayDate: '2027-01-24' });
    expect(screen.getAllByText('Today')).toHaveLength(1);
    expect(container.querySelector('li[data-date="2027-01-24"]')).toHaveTextContent('Today');
    expect(container.querySelector('li[data-date="2027-01-23"]')).not.toHaveTextContent('Today');
    cleanup();
    outline({ todayDate: '2030-01-01' });
    expect(screen.queryByText('Today')).toBeNull();
  });

  it('the desktop variant holds no panels and marks the chosen day', () => {
    const onToggleDay = vi.fn();
    const { container } = outline({ variant: 'desktop', chosenDate: '2027-01-24', onToggleDay, openDates: new Set(['2027-01-24']) });
    expect(container.querySelector('.share-day-panel')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    const chosen = container.querySelector('li[data-date="2027-01-24"]');
    expect(chosen).toHaveClass('is-chosen');
    expect(chosen.querySelector('button')).toHaveAttribute('aria-current', 'true');
    expect(chosen.querySelector('button')).not.toHaveAttribute('aria-expanded');
    expect(container.querySelector('li[data-date="2027-01-23"] button')).not.toHaveAttribute('aria-current');
    fireEvent.click(container.querySelector('li[data-date="2027-01-23"] button'));
    expect(onToggleDay).toHaveBeenCalledWith('2027-01-23');
  });

  it('closing a day unmounts its content once the panel has finished', async () => {
    vi.useFakeTimers();
    try {
      const props = { groups, onToggleDay: () => {}, renderDay: photoDay };
      const { container, rerender } = render(<ShareOutline {...props} openDates={new Set(['2027-01-24'])} />);
      expect(container.querySelector('img')).not.toBeNull();
      rerender(<ShareOutline {...props} openDates={new Set()} />);
      await vi.advanceTimersByTimeAsync(400);
      expect(container.querySelector('img')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the page furniture', () => {
  it('the open-all button words itself by state', () => {
    const onClick = vi.fn();
    const { rerender } = render(<OpenAllButton allOpen={false} onClick={onClick} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open all days' }));
    expect(onClick).toHaveBeenCalled();
    rerender(<OpenAllButton allOpen onClick={onClick} />);
    expect(screen.getByRole('button', { name: 'Close all days' })).toBeInTheDocument();
  });

  it('the foot says the page is read-only', () => {
    render(<ShareFoot />);
    expect(screen.getByText('Read-only. Shared from Trippy.')).toBeInTheDocument();
  });

  it('the desktop day head names the date and the city', () => {
    render(<ShareDayHead day={LONDON_SHARE.days[1]} />);
    expect(screen.getByText('Sunday 24 January')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'London' })).toBeInTheDocument();
  });
});
