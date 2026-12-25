// @vitest-environment jsdom
import { useRef } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DayPicker from './DayPicker.jsx';

const dayList = (cities) => cities.map((city, index) => ({
  id: `day-${index + 1}`,
  dayIndex: index,
  date: `2027-01-${23 + index}`,
  resolvedCity: city,
}));

function Harness({ days, onAddToDay = vi.fn(), onClose = vi.fn() }) {
  const anchorRef = useRef(null);
  return (
    <div data-testid="card">
      <button ref={anchorRef} type="button">Open</button>
      <DayPicker days={days} suggestion={{ name: 'Tate Modern' }} onAddToDay={onAddToDay} onClose={onClose} anchorRef={anchorRef} />
    </div>
  );
}

afterEach(cleanup);

describe('DayPicker', () => {
  it('names each day by its number, weekday and date', () => {
    render(<Harness days={dayList(['London', 'London'])} />);
    const row = screen.getByText('Day 1').closest('button');
    expect(within(row).getByText(/Sat.*23 Jan/)).toBeInTheDocument();
  });

  it('names the city only when the trip has more than one', () => {
    const { unmount } = render(<Harness days={dayList(['London', 'London'])} />);
    expect(screen.queryByText('London')).not.toBeInTheDocument();
    unmount();
    render(<Harness days={dayList(['London', 'Edinburgh'])} />);
    expect(screen.getByText('London')).toBeInTheDocument();
    expect(screen.getByText('Edinburgh')).toBeInTheDocument();
  });

  it('sits outside the card, so the card\'s button styles cannot reach it', () => {
    render(<Harness days={dayList(['London'])} />);
    expect(screen.getByTestId('card')).not.toContainElement(screen.getByRole('dialog', { name: 'Add to day' }));
  });

  it('takes focus on the first day, adds the chosen one and closes', () => {
    const onAddToDay = vi.fn();
    const onClose = vi.fn();
    render(<Harness days={dayList(['London', 'London'])} onAddToDay={onAddToDay} onClose={onClose} />);
    expect(screen.getByText('Day 1').closest('button')).toHaveFocus();
    fireEvent.click(screen.getByText('Day 2'));
    expect(onAddToDay).toHaveBeenCalledWith('day-2', { name: 'Tate Modern' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('gives focus back to the button on Escape', () => {
    const onClose = vi.fn();
    render(<Harness days={dayList(['London'])} onClose={onClose} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
  });
});
