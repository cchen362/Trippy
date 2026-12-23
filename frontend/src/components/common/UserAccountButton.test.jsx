// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import UserAccountButton from './UserAccountButton.jsx';

let mockAi;
vi.mock('../../context/AiStatusContext.jsx', () => ({ useAiStatus: () => mockAi }));
vi.mock('../../context/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { display_name: 'Demo Person', username: 'demo' }, logout: vi.fn() }),
}));
vi.mock('../integrations/IntegrationsPanel.jsx', () => ({ default: () => null }));

const base = { state: 'on', reason: null, upcoming: [], tripsWithoutCountry: [] };

beforeEach(() => {
  mockAi = { status: base, busy: false, actionError: null, refresh: vi.fn(), pause: vi.fn(), resume: vi.fn() };
});
afterEach(cleanup);

const openSheet = () => {
  render(<UserAccountButton />);
  fireEvent.click(screen.getByRole('button', { name: 'Open account menu' }));
};

describe('UserAccountButton: the AI row', () => {
  it('refreshes when the sheet opens, and offers a pause while on', () => {
    render(<UserAccountButton />);
    expect(mockAi.refresh).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Open account menu' }));
    expect(mockAi.refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByText('AI is on.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pause AI' }));
    expect(mockAi.pause).toHaveBeenCalledTimes(1);
  });

  it('offers the way back while paused', () => {
    mockAi.status = { ...base, state: 'paused', reason: 'region', place: 'China' };
    openSheet();
    expect(screen.getByText('AI is paused until you have left China.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'I’ve left' }));
    expect(mockAi.resume).toHaveBeenCalledTimes(1);
  });

  it('has no control while locked', () => {
    mockAi.status = { ...base, state: 'locked', reason: 'region', place: 'China', lockedUntilDate: '2027-06-18' };
    openSheet();
    expect(screen.getByText(/It can be turned back on from 18 Jun\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /AI|left/ })).not.toBeInTheDocument();
  });

  it('shows a failed action in place of the line, and names trips with no country', () => {
    mockAi.actionError = 'No connection.';
    mockAi.status = { ...base, tripsWithoutCountry: [{ tripId: 't1', tripTitle: 'Spring with Mum' }] };
    openSheet();
    expect(screen.getByText('No connection.')).toBeInTheDocument();
    expect(screen.getByText('Spring with Mum has no country, so Trippy cannot pause AI for it.')).toBeInTheDocument();
  });

  it('shows no AI row until the status is known', () => {
    mockAi.status = null;
    openSheet();
    expect(screen.queryByText(/AI/)).not.toBeInTheDocument();
  });
});
