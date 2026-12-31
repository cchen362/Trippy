// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AddMenu from './AddMenu.jsx';

afterEach(cleanup);

const mount = (day = { id: 'd1', date: '2099-05-15' }) => {
  const props = { onAddPlace: vi.fn(), onImport: vi.fn() };
  render(<AddMenu day={day} {...props} />);
  const button = screen.getByRole('button', { name: 'ADD' });
  fireEvent.click(button);
  return { ...props, button };
};
const item = (name) => screen.getByRole('menuitem', { name });

describe('AddMenu (D-47-31, Plan 47)', () => {
  it('offers a place for the open day and an import for the trip', () => {
    const { button, onAddPlace, onImport } = mount();
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(item(/^A place/)).toHaveTextContent('Search for one and put it on Fri 15 May');
    expect(item(/^A place/)).toHaveFocus();
    fireEvent.click(item(/^A place/));
    expect(onAddPlace).toHaveBeenCalled();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    fireEvent.click(button);
    fireEvent.click(item(/^Import/));
    expect(onImport).toHaveBeenCalled();
    expect(button).toHaveFocus();
  });

  it('keeps Import while no day is open', () => {
    const { onImport } = mount(null);
    expect(item(/^A place/)).toBeDisabled();
    expect(item(/^A place/)).toHaveTextContent('Open a day first');
    expect(item(/^Import/)).toHaveFocus();
    fireEvent.click(item(/^Import/));
    expect(onImport).toHaveBeenCalled();
  });

  it('closes on Escape with the focus back, on a tap outside and on the button itself', () => {
    const { button } = mount();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(button).toHaveFocus();
    fireEvent.click(button);
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    fireEvent.click(button);
    fireEvent.mouseDown(button);
    fireEvent.click(button);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });
});
