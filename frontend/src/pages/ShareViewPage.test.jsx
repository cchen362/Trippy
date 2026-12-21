// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { CHENGDU_SHARE, LONDON_SHARE } from '../components/share/shareFixtures.js';

const sharedDetail = vi.fn();
vi.mock('../services/tripsApi.js', () => ({ tripsApi: { sharedDetail: (token) => sharedDetail(token) } }));

const { default: ShareViewPage } = await import('./ShareViewPage.jsx');

// jsdom has no matchMedia: answer "no" to everything except the queries a test turns on.
let matching = new Set();
beforeEach(() => {
  matching = new Set(['(prefers-reduced-motion: reduce)']);
  window.matchMedia = (query) => ({
    matches: matching.has(query), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  });
  Element.prototype.scrollIntoView = vi.fn();
  sharedDetail.mockReset();
});
afterEach(cleanup);

function open(path, response = LONDON_SHARE) {
  sharedDetail.mockResolvedValue(response);
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes><Route path="/share/:token" element={<ShareViewPage />} /></Routes>
    </MemoryRouter>,
  );
}

const row = (label) => (typeof label === 'string' ? screen.getByText(label) : label).closest('li');

describe('ShareViewPage', () => {
  it('opens as an outline: title, dates in words, one row a day, no photo requested', async () => {
    open('/share/tok');
    expect(await screen.findByRole('heading', { level: 1, name: 'London Business Trip' })).toBeInTheDocument();
    expect(screen.getByText('23 \u2013 29 January 2027 \u00b7 7 days \u00b7 London')).toBeInTheDocument();
    expect(screen.getByText('Singapore to London \u00b7 departs 21:00')).toBeInTheDocument();
    expect(screen.getAllByText('Free day')).toHaveLength(3);
    expect(screen.getByText('Arrive 21:45 \u00b7 from London')).toBeInTheDocument();
    expect(document.querySelectorAll('img')).toHaveLength(0);
    expect(screen.queryByText('EK007')).not.toBeInTheDocument();
  });

  it('opens a day in place and closes it again, photos only while it is open', async () => {
    open('/share/tok');
    const sunday = within(row(await screen.findByText('SUN 24'))).getByRole('button', { name: /SUN 24/ });
    fireEvent.click(sunday);
    expect(sunday).toHaveAttribute('aria-expanded', 'true');
    const images = document.querySelectorAll('img');
    expect(images).toHaveLength(13);
    images.forEach((img) => {
      expect(img).toHaveAttribute('loading', 'lazy');
      expect(img.getAttribute('src')).toMatch(/[?&]w=750(&|$)/);
    });
    fireEvent.click(sunday);
    await waitFor(() => expect(document.querySelectorAll('img')).toHaveLength(0));
  });

  it('follows a day anchor: #2027-01-24 opens Sunday and scrolls it into view', async () => {
    open('/share/tok#2027-01-24');
    await screen.findByText('SUN 24');
    expect(within(row('SUN 24')).getByRole('button', { name: /SUN 24/ })).toHaveAttribute('aria-expanded', 'true');
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it('"Open all days" opens every day with something in it, and no edit control exists anywhere', async () => {
    open('/share/tok');
    fireEvent.click(await screen.findByRole('button', { name: 'Open all days' }));
    expect(screen.getByRole('button', { name: 'Close all days' })).toBeInTheDocument();
    for (const name of [/remove/i, /move/i, /edit note/i, /photo/i, /co-pilot/i]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
    expect(document.querySelector('textarea, input, .timeline-drag-handle')).toBeNull();
    expect(screen.queryByText(/flexible/i)).not.toBeInTheDocument();
  });

  it('desktop: the outline on the left, the chosen day on the right, no "Open all days"', async () => {
    matching.add('(min-width: 1024px)');
    open('/share/tok', CHENGDU_SHARE);
    await screen.findByText('Chengdu - Chongqing');
    expect(screen.queryByRole('button', { name: 'Open all days' })).not.toBeInTheDocument();
    expect(screen.getByText('Monday 8 June')).toBeInTheDocument();
    fireEvent.click(within(row('TUE 9')).getByRole('button'));
    expect(screen.getByText('Tuesday 9 June')).toBeInTheDocument();
    expect(within(row('TUE 9')).getByRole('button')).toHaveAttribute('aria-current', 'true');
  });

  it('a revoked link still reads "Share Unavailable"', async () => {
    sharedDetail.mockRejectedValue(new Error('Share link not found'));
    render(
      <MemoryRouter initialEntries={['/share/gone']}>
        <Routes><Route path="/share/:token" element={<ShareViewPage />} /></Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Share Unavailable')).toBeInTheDocument();
  });
});
