// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import NoteText from './NoteText.jsx';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function simulateOverflow() {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(200);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(50);
}

describe('NoteText', () => {
  it('renders nothing for empty or whitespace text', () => {
    const { container, rerender } = render(<NoteText text="" />);
    expect(container).toBeEmptyDOMElement();
    rerender(<NoteText text={'  \n '} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<NoteText text={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('preserves line breaks with pre-wrap', () => {
    render(<NoteText text={'line one\nline two'} />);
    const body = screen.getByTestId('note-text');
    expect(body.textContent).toBe('line one\nline two');
    expect(body.style.whiteSpace).toBe('pre-wrap');
  });

  it('renders links as safe anchors', () => {
    render(<NoteText text={'Map https://a.com/x and https://b.org/y.'} />);
    const anchors = screen.getAllByRole('link');
    expect(anchors).toHaveLength(2);
    expect(anchors[0]).toHaveAttribute('href', 'https://a.com/x');
    expect(anchors[1]).toHaveAttribute('href', 'https://b.org/y');
    anchors.forEach((a) => {
      expect(a).toHaveAttribute('target', '_blank');
      expect(a).toHaveAttribute('rel', 'noopener noreferrer');
    });
  });

  it('renders javascript: text as text with no anchor', () => {
    render(<NoteText text="javascript:alert(1)" />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByText('javascript:alert(1)')).toBeInTheDocument();
  });

  it('renders script markup literally', () => {
    const { container } = render(<NoteText text="<script>alert(1)</script>" />);
    expect(container.querySelector('script')).toBeNull();
    expect(screen.getByTestId('note-text').textContent).toBe('<script>alert(1)</script>');
  });

  it('is clamped by default', () => {
    render(<NoteText text="hello" clampLines={2} />);
    const body = screen.getByTestId('note-text');
    expect(body).toHaveClass('note-text-clamped');
    expect(body.style.webkitLineClamp).toBe('2');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  describe('when the text overflows', () => {
    beforeEach(simulateOverflow);

    it('toggles More and Less', () => {
      render(<NoteText text="long text" />);
      const more = screen.getByRole('button', { name: 'More' });
      expect(more).toHaveAttribute('aria-expanded', 'false');
      fireEvent.click(more);

      const body = screen.getByTestId('note-text');
      expect(body).not.toHaveClass('note-text-clamped');
      const less = screen.getByRole('button', { name: 'Less' });
      expect(less).toHaveAttribute('aria-expanded', 'true');

      fireEvent.click(less);
      expect(screen.getByTestId('note-text')).toHaveClass('note-text-clamped');
      expect(screen.getByRole('button', { name: 'More' })).toBeInTheDocument();
    });

    it('expands when the text body is tapped', () => {
      render(<NoteText text="long text" />);
      fireEvent.click(screen.getByTestId('note-text'));
      expect(screen.getByRole('button', { name: 'Less' })).toBeInTheDocument();
    });

    it('does not expand when a link is tapped, nor reach a parent handler', () => {
      const onParent = vi.fn();
      render(
        <div onClick={onParent}>
          <NoteText text="see https://a.com/x" />
        </div>,
      );
      fireEvent.click(screen.getByRole('link'));
      expect(screen.getByRole('button', { name: 'More' })).toBeInTheDocument();
      expect(onParent).not.toHaveBeenCalled();
    });

    it('does not expand when text is selected', () => {
      vi.spyOn(window, 'getSelection').mockReturnValue({ toString: () => 'sel' });
      render(<NoteText text="long text" />);
      fireEvent.click(screen.getByTestId('note-text'));
      expect(screen.getByRole('button', { name: 'More' })).toBeInTheDocument();
    });

    it('does not propagate a toggle click to a parent', () => {
      const onParent = vi.fn();
      render(
        <div onClick={onParent}>
          <NoteText text="long text" />
        </div>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'More' }));
      expect(onParent).not.toHaveBeenCalled();
    });
  });
});
