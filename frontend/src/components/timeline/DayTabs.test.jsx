// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DayTabs from './DayTabs.jsx';

const DAYS = [{ id: 'd1', date: '2099-05-12' }, { id: 'd2', date: '2099-05-13' }, { id: 'd3', date: '2099-05-19' }];

describe('DayTabs', () => {
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  // A strip 300 wide with tabs of 100 at 0, 150 and 600.
  const lefts = [0, 150, 600];
  const mount = (activeDayId) => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect() {
      if (this.tagName !== 'BUTTON') return { left: 0, right: 300, width: 300 };
      const left = lefts[[...this.parentElement.children].indexOf(this)];
      return { left, right: left + 100, width: 100 };
    });
    render(<DayTabs days={DAYS} activeDayId={activeDayId} onSelect={() => {}} />);
    return screen.getAllByRole('button')[0].parentElement;
  };

  it('brings a day past the edge into view, as after an import (Plan 47 W5)', () => {
    expect(mount('d3').scrollLeft).toBe(500);
  });

  it('leaves the strip where it is for a day that is in view', () => {
    expect(mount('d2').scrollLeft).toBe(0);
  });
});
