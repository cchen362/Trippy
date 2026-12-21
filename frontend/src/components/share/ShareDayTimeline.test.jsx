// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import JourneyRow from '../timeline/JourneyRow.jsx';
import PlanArrivalLine from '../timeline/PlanArrivalLine.jsx';
import { arrivalLineText, journeyRowText } from '../timeline/planJourneys.js';
import ShareDayTimeline from './ShareDayTimeline.jsx';
import ShareJourneyRow from './ShareJourneyRow.jsx';
import SharePlaceCard from './SharePlaceCard.jsx';
import { buildShareDays } from './shareDay.js';
import { CHENGDU_SHARE, LONDON_SHARE } from './shareFixtures.js';

afterEach(cleanup);

const london = buildShareDays(LONDON_SHARE);
const chengdu = buildShareDays(CHENGDU_SHARE);
const MAP = { deepLinkProvider: 'google' };

function openEverything(container) {
  container.querySelectorAll('button[aria-expanded="false"]').forEach((button) => fireEvent.click(button));
}

describe('wording parity with Plan', () => {
  const outbound = london[0].entries.find((entry) => entry.kind === 'journey');

  it('a multi-leg journey row reads the same as Plan\'s JourneyRow', () => {
    const text = journeyRowText(outbound.journey, outbound.legs);
    const shared = render(<ShareJourneyRow journey={outbound.journey} legs={outbound.legs} />);
    expect(screen.getByText(text.title)).toBeInTheDocument();
    expect(screen.getByText(text.body)).toBeInTheDocument();
    expect(screen.getByText(text.eyebrow[1])).toBeInTheDocument();
    const sharedText = shared.container.textContent;
    shared.unmount();

    const plan = render(
      <JourneyRow stop={outbound.stop} journey={outbound.journey} legs={outbound.legs} landingStop={outbound.landingStop} expanded={false} onExpand={() => {}} onDelete={() => {}} dragHandleProps={{}} mapConfig={MAP} />,
    );
    expect(plan.container.querySelector('.plan-line-title').textContent).toBe(text.title);
    expect(plan.container.querySelector('.plan-line-body').textContent).toBe(text.body);
    expect(sharedText).toContain(text.title + text.body);
  });

  it('an arrival line is Plan\'s own component with arrivalLineText', () => {
    const arrival = london[1].entries[0];
    expect(arrival.kind).toBe('line');
    const text = arrivalLineText(arrival.line.journey, arrival.line.legs);
    render(<ShareDayTimeline entries={[arrival]} mapConfig={MAP} />);
    expect(screen.getByText(text.title)).toBeInTheDocument();
    expect(screen.getByText(text.body)).toBeInTheDocument();
    cleanup();
    const plan = render(<PlanArrivalLine line={arrival.line} />);
    expect(plan.container.querySelector('.plan-line-title').textContent).toBe(text.title);
  });

  it('a single-leg train row reads the same as Plan', () => {
    const entry = chengdu[1].entries.find((e) => e.kind === 'journey');
    const text = journeyRowText(entry.journey, entry.legs);
    render(<ShareJourneyRow journey={entry.journey} legs={entry.legs} />);
    expect(screen.getByText(text.title)).toBeInTheDocument();
    expect(screen.getByText(text.body)).toBeInTheDocument();
  });
});

describe('ShareJourneyRow', () => {
  it('a single leg is plain text: no button, no chevron', () => {
    const entry = chengdu[1].entries.find((e) => e.kind === 'journey');
    const { container } = render(<ShareJourneyRow journey={entry.journey} legs={entry.legs} />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(container.querySelector('.share-chev')).toBeNull();
  });

  it('a multi-leg journey opens its leg list with the legs and layover', () => {
    const entry = london[0].entries.find((e) => e.kind === 'journey');
    render(<ShareJourneyRow journey={entry.journey} legs={entry.legs} />);
    const toggle = screen.getByRole('button', { name: /Singapore to London/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('EK 007')).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('EK 007')).toBeInTheDocument();
    expect(screen.getByText('2h 10m in Dubai')).toBeInTheDocument();
  });
});

describe('SharePlaceCard', () => {
  const placed = london[1].entries.filter((e) => e.kind === 'place');

  it('an untimed place shows no time and never "Flexible"', () => {
    const hotel = placed[0];
    expect(hotel.isStay).toBe(true);
    const { container } = render(<SharePlaceCard stop={hotel.stop} mapConfig={MAP} />);
    expect(container.querySelector('.share-card-time')).toBeNull();
    expect(screen.queryByText(/flexible/i)).not.toBeInTheDocument();
  });

  it('a timed place shows its time; opening shows pills and a quiet Navigate link', () => {
    const palace = placed[1].stop;
    render(<SharePlaceCard stop={palace} mapConfig={MAP} />);
    expect(screen.getByText('10:00')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Navigate/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Buckingham Palace/ }));
    expect(screen.getByText('25 min')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Navigate to Buckingham Palace/ })).toBeInTheDocument();
  });

  it('keeps the photographer credit with both links', () => {
    const palace = placed[1].stop;
    render(<SharePlaceCard stop={palace} mapConfig={MAP} />);
    const credit = screen.getByRole('link', { name: palace.photoAttribution.photographer });
    expect(credit).toHaveAttribute('href', palace.photoAttribution.photographerUrl);
    expect(credit).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByRole('link', { name: 'Unsplash' })).toHaveAttribute('href', palace.photoAttribution.unsplashUrl);
  });

  it('draws no credit for a place with no photo', () => {
    const bare = { ...placed[1].stop, unsplashPhotoUrl: null, photoAttribution: null };
    const { container } = render(<SharePlaceCard stop={bare} mapConfig={MAP} />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.share-card-credit')).toBeNull();
  });
});

describe('ShareDayTimeline: London Sunday', () => {
  it('draws the arrival line, then the hotel, then twelve places, with EK007 not a row of its own', () => {
    const { entries } = london[1];
    const { container } = render(<ShareDayTimeline entries={entries} mapConfig={MAP} />);
    expect(entries[0].kind).toBe('line');
    expect(entries[1].kind).toBe('place');
    expect(entries.filter((e) => e.kind === 'place' && !e.isStay)).toHaveLength(12);
    expect(container.querySelectorAll('.share-card')).toHaveLength(13);
    const rows = [...container.querySelectorAll('.plan-line-title, .share-card-title')].map((el) => el.textContent);
    expect(rows[0]).toBe('London');
    expect(rows[1]).toBe("Citadines Apart'hotel Barbican London");
    expect(rows).not.toContain('EK007');
    expect(rows).not.toContain('EK 007');
    expect(screen.queryByText(/flexible/i)).not.toBeInTheDocument();
  });

  it('every photo is a lazy img at the 750 rendition', () => {
    const { container } = render(<ShareDayTimeline entries={london[1].entries} mapConfig={MAP} />);
    const images = [...container.querySelectorAll('img')];
    expect(images.length).toBeGreaterThan(0);
    for (const image of images) {
      expect(image).toHaveAttribute('loading', 'lazy');
      expect(image.getAttribute('src')).toMatch(/&w=750$/);
      expect(image.getAttribute('src')).toContain('ixid=');
    }
  });
});

describe('no edit control anywhere', () => {
  const FORBIDDEN = /^(remove|move|photo|edit note|ask co-pilot|reorder.*|change time.*)$/i;

  for (const [name, days] of [['London', london], ['Chengdu', chengdu]]) {
    it(`${name}: no edit control in any open day`, () => {
      for (const { entries } of days) {
        const { container, unmount } = render(<ShareDayTimeline entries={entries} mapConfig={MAP} />);
        openEverything(container);
        openEverything(container);
        const names = [...container.querySelectorAll('button, a, [role="button"]')].map((el) => (el.getAttribute('aria-label') || el.textContent || '').trim());
        for (const label of names) expect(label).not.toMatch(FORBIDDEN);
        expect(container.querySelector('textarea, input, select')).toBeNull();
        expect(container.querySelector('.timeline-drag-handle, [draggable="true"]')).toBeNull();
        unmount();
      }
    });
  }

  it('Chengdu: a non-booking transit stop is subordinate text with its own note and a hotel shows no time', () => {
    const day = chengdu[0];
    const { container } = render(<ShareDayTimeline entries={day.entries} mapConfig={MAP} />);
    const car = screen.getByText('Car to the hotel');
    expect(within(car.closest('.plan-line')).getByText('Didi from the airport.')).toBeInTheDocument();
    expect(car.closest('.share-card')).toBeNull();
    expect(container.querySelectorAll('.share-card').length).toBeGreaterThan(0);
  });
});
