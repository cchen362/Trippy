// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import RouteScroll from './RouteScroll.jsx';

let navigate;
function Navigator() {
  navigate = useNavigate();
  return null;
}

function scrollWindowTo(y) {
  window.scrollY = y;
  window.dispatchEvent(new Event('scroll'));
}

function go(to) {
  act(() => { navigate(to); });
}

describe('RouteScroll', () => {
  beforeEach(() => {
    window.scrollTo = vi.fn();
    render(
      <MemoryRouter initialEntries={['/trips/t1/logistics']}>
        <RouteScroll />
        <Navigator />
      </MemoryRouter>,
    );
  });

  afterEach(() => {
    cleanup();
    window.scrollY = 0;
  });

  it('opens a tab you switch to at its top, however far the last tab was scrolled', () => {
    scrollWindowTo(900);
    go('/trips/t1/plan');
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 0);
  });

  it('returns a screen to where it was left on Back', () => {
    scrollWindowTo(900);
    go('/trips/t1/plan');
    scrollWindowTo(120);
    go(-1);
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 900);
  });

  it('leaves the scroll alone when only the state of the same screen changes', () => {
    scrollWindowTo(400);
    go('/trips/t1/logistics');
    expect(window.scrollTo).not.toHaveBeenCalled();
  });
});
