// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import ShareMasthead from './ShareMasthead.jsx';
import { CHENGDU_SHARE, LONDON_SHARE } from './shareFixtures.js';

afterEach(cleanup);

describe('ShareMasthead', () => {
  it('draws no route for a trip with one located place (D-42-6)', () => {
    const { container } = render(<ShareMasthead trip={LONDON_SHARE.trip} dayCount={7} />);
    expect(container.querySelector('svg')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'London Business Trip' })).toBeInTheDocument();
    expect(screen.getByText('23 – 29 January 2027 · 7 days · London')).toBeInTheDocument();
  });

  it('draws the route band at two or more located places', () => {
    const { container } = render(<ShareMasthead trip={CHENGDU_SHARE.trip} dayCount={4} />);
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg).toHaveAttribute('role', 'img');
    expect(screen.getByText('CHENGDU')).toBeInTheDocument();
    expect(screen.getByText('CHONGQING')).toBeInTheDocument();
  });

  it('draws no route when the places have no coordinates', () => {
    const trip = { ...CHENGDU_SHARE.trip, destinationsGeo: CHENGDU_SHARE.trip.destinationsGeo.map((g) => ({ ...g, lat: null, lng: null })) };
    const { container } = render(<ShareMasthead trip={trip} dayCount={4} />);
    expect(container.querySelector('svg')).toBeNull();
  });

  it('the eyebrow is gold unless the page spends its gold on Today', () => {
    const { rerender } = render(<ShareMasthead trip={LONDON_SHARE.trip} dayCount={7} />);
    expect(screen.getByText('Shared itinerary')).toHaveClass('is-gold');
    rerender(<ShareMasthead trip={LONDON_SHARE.trip} dayCount={7} eyebrowGold={false} />);
    expect(screen.getByText('Shared itinerary')).toHaveClass('is-mute');
    expect(screen.getByText('Shared itinerary')).not.toHaveClass('is-gold');
  });
});
