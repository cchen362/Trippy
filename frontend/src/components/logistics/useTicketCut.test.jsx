// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import TicketStubCard from './TicketStubCard.jsx';

// jsdom lays nothing out, so the card and its tear line are given a place here.
function placeCard({ cardTop, lineTop }) {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect() {
    const isLine = this.classList.contains('logistics-footer-line');
    return { top: isLine ? lineTop : cardTop, height: isLine ? 1 : 300 };
  });
}

const CARD = { leftCode: 'SIN', rightCode: 'LHR', ariaLabel: 'Flight', onClick: () => {} };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('a ticket card\'s side cuts', () => {
  it('sit on the tear line, and follow it when the card gains content', () => {
    placeCard({ cardTop: 100, lineTop: 320 });
    const { container, rerender } = render(<TicketStubCard {...CARD} footerLeft="BOOKING REF" footerRight="DEMO01" />);
    const card = container.querySelector('.logistics-ticket');
    expect(card.style.getPropertyValue('--cut-y')).toBe('220.5px');

    vi.restoreAllMocks();
    placeCard({ cardTop: 100, lineTop: 360 });
    rerender(<TicketStubCard {...CARD} detailLine={['BUSINESS']} footerLeft="BOOKING REF" footerRight="DEMO01" />);
    expect(card.style.getPropertyValue('--cut-y')).toBe('260.5px');
  });

  it('are absent on a card with no tear line', () => {
    placeCard({ cardTop: 100, lineTop: 320 });
    const { container } = render(<TicketStubCard {...CARD} />);
    expect(container.querySelector('.logistics-ticket').style.getPropertyValue('--cut-y')).toBe('');
  });
});
