// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import IntegrationsPanel from './IntegrationsPanel.jsx';
import { integrationsApi } from '../../services/integrationsApi.js';

vi.mock('../../services/integrationsApi.js', () => ({
  integrationsApi: {
    setup: vi.fn(),
    list: vi.fn(),
    create: vi.fn(),
    revoke: vi.fn(),
    remove: vi.fn(),
  },
}));

const ADDRESS = 'https://trippy.example/mcp';
const SECRET = 'trp_demo0000fullsecretvalue';
const SCOPES = [
  { name: 'trips:read', title: 'Peek at journeys', sentence: 'It may look at invented journeys.' },
  { name: 'trips:write', title: 'Scribble on journeys', sentence: 'It may scribble after you agree.' },
];
const DAY_MS = 24 * 60 * 60 * 1000;

const formatDate = (iso) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
const inDays = (days) => new Date(Date.now() + days * DAY_MS).toISOString();

beforeEach(() => {
  integrationsApi.setup.mockResolvedValue({ address: ADDRESS, scopes: SCOPES });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  delete navigator.clipboard;
});

const stubClipboard = (writeText) => {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
};

const openClient = (name) => fireEvent.click(screen.getByRole('button', { name }));
const codeTexts = () => Array.from(document.querySelectorAll('code'), (el) => el.textContent);

async function createToken() {
  integrationsApi.create.mockResolvedValue({ token: SECRET, record: baseToken });
  fireEvent.click(screen.getByRole('button', { name: 'New token' }));
  fireEvent.change(screen.getByPlaceholderText('claude-code-laptop'), { target: { value: 'laptop' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create' }));
  await screen.findByText(SECRET);
}

const noop = () => {};

const baseToken = {
  id: 'tok-1',
  userId: 'user-1',
  name: 'claude-code-laptop',
  tokenPrefix: 'trp_ab12cd34',
  scopes: ['trips:read'],
  createdAt: '2026-09-01T10:00:00.000Z',
  expiresAt: null,
  lastUsedAt: null,
  revokedAt: null,
};

describe('IntegrationsPanel', () => {
  it('renders the list with tokenPrefix and never the full token', async () => {
    integrationsApi.list.mockResolvedValue({ tokens: [baseToken] });

    render(<IntegrationsPanel open onRequestClose={noop} />);

    expect(await screen.findByText('claude-code-laptop')).toBeInTheDocument();
    expect(screen.getByText('trp_ab12cd34…')).toBeInTheDocument();
    expect(screen.queryByText(/trp_ab12cd34[a-zA-Z0-9]{10,}/)).not.toBeInTheDocument();
  });

  it('creates a token, shows the plaintext once in reveal, then clears it and refetches on Done', async () => {
    integrationsApi.list
      .mockResolvedValueOnce({ tokens: [] })
      .mockResolvedValueOnce({ tokens: [baseToken] });
    integrationsApi.create.mockResolvedValue({
      token: 'trp_ab12cd34fullsecretvalue',
      record: baseToken,
    });

    render(<IntegrationsPanel open onRequestClose={noop} />);

    await screen.findByText(/Nothing connected yet/);
    fireEvent.click(screen.getByRole('button', { name: 'New token' }));

    fireEvent.change(screen.getByPlaceholderText('claude-code-laptop'), {
      target: { value: 'claude-code-laptop' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => {
      expect(integrationsApi.create).toHaveBeenCalledWith({
        name: 'claude-code-laptop',
        scopes: ['trips:read'],
        expiresInDays: 90,
      });
    });

    expect(await screen.findByText('trp_ab12cd34fullsecretvalue')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    await waitFor(() => {
      expect(screen.queryByText('trp_ab12cd34fullsecretvalue')).not.toBeInTheDocument();
    });
    await waitFor(() => expect(integrationsApi.list).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('claude-code-laptop')).toBeInTheDocument();
  });

  it('revokes a token via two-step confirm and shows it revoked', async () => {
    const revoked = { ...baseToken, revokedAt: '2026-09-16T12:00:00.000Z' };
    integrationsApi.list
      .mockResolvedValueOnce({ tokens: [baseToken] })
      .mockResolvedValueOnce({ tokens: [revoked] });
    integrationsApi.revoke.mockResolvedValue({ token: revoked });

    render(<IntegrationsPanel open onRequestClose={noop} />);

    await screen.findByText('claude-code-laptop');
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm?' }));

    await waitFor(() => expect(integrationsApi.revoke).toHaveBeenCalledWith('tok-1'));
    await waitFor(() => expect(screen.getByText(/^revoked /)).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Revoke' })).not.toBeInTheDocument();
  });

  it('shows Revoke and no Delete on a live row', async () => {
    integrationsApi.list.mockResolvedValue({ tokens: [baseToken] });

    render(<IntegrationsPanel open onRequestClose={noop} />);

    await screen.findByText('claude-code-laptop');
    expect(screen.getByRole('button', { name: 'Revoke' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
  });

  it('shows Delete and no Revoke on a revoked row', async () => {
    const revoked = { ...baseToken, revokedAt: '2026-09-16T12:00:00.000Z' };
    integrationsApi.list.mockResolvedValue({ tokens: [revoked] });

    render(<IntegrationsPanel open onRequestClose={noop} />);

    await screen.findByText('claude-code-laptop');
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Revoke' })).not.toBeInTheDocument();
  });

  it('deletes a revoked token via two-step confirm and refetches', async () => {
    const revoked = { ...baseToken, revokedAt: '2026-09-16T12:00:00.000Z' };
    integrationsApi.list
      .mockResolvedValueOnce({ tokens: [revoked] })
      .mockResolvedValueOnce({ tokens: [] });
    integrationsApi.remove.mockResolvedValue({ token: revoked });

    render(<IntegrationsPanel open onRequestClose={noop} />);

    await screen.findByText('claude-code-laptop');
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm?' }));

    await waitFor(() => expect(integrationsApi.remove).toHaveBeenCalledWith('tok-1'));
    await waitFor(() => expect(integrationsApi.list).toHaveBeenCalledTimes(2));
    await screen.findByText(/Nothing connected yet/);
  });

  it('takes the scope words from the backend list', async () => {
    integrationsApi.list.mockResolvedValue({
      tokens: [{ ...baseToken, scopes: ['trips:read', 'trips:write', 'mystery:scope'] }],
    });

    render(<IntegrationsPanel open onRequestClose={noop} />);

    expect(await screen.findByText('Peek at journeys · Scribble on journeys · mystery:scope')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'New token' }));
    expect(screen.getByText('Scribble on journeys')).toBeInTheDocument();
    expect(screen.getByText('It may scribble after you agree.')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Peek at journeys/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Scribble on journeys/ })).not.toBeChecked();
  });

  it('puts the real token and address in the reveal steps and drops the token on Done', async () => {
    integrationsApi.list.mockResolvedValue({ tokens: [] });
    render(<IntegrationsPanel open onRequestClose={noop} />);
    await screen.findByText(/Nothing connected yet/);
    await createToken();

    openClient('Codex');
    expect(codeTexts()).toContain(
      `[mcp_servers.trippy]\nurl = "${ADDRESS}"\nhttp_headers = { "Authorization" = "Bearer ${SECRET}" }`,
    );
    openClient('Claude Code');
    expect(screen.getByRole('button', { name: 'Codex' })).toHaveAttribute('aria-expanded', 'false');
    expect(codeTexts().some((code) => code.includes(ADDRESS) && code.includes(`Bearer ${SECRET}`))).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await screen.findByText(/Nothing connected yet/);
    expect(document.body.innerHTML).not.toContain(SECRET);
  });

  it('shows the placeholder and no token in the connect view', async () => {
    integrationsApi.list.mockResolvedValue({ tokens: [] });
    render(<IntegrationsPanel open onRequestClose={noop} />);
    await screen.findByText(/Nothing connected yet/);
    integrationsApi.list.mockResolvedValue({ tokens: [baseToken] });
    await createToken();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    fireEvent.click(await screen.findByRole('button', { name: 'How to connect' }));
    openClient('Any other tool');
    expect(codeTexts()).toEqual([ADDRESS, 'Bearer YOUR_TOKEN']);
    expect(screen.getByText(/Trippy cannot show this token again/)).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain(SECRET);

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('button', { name: 'New token' })).toBeInTheDocument();
  });

  it('says connecting is switched off and hides the steps when there is no address', async () => {
    integrationsApi.setup.mockResolvedValue({ address: null, scopes: SCOPES });
    integrationsApi.list.mockResolvedValue({ tokens: [baseToken] });
    render(<IntegrationsPanel open onRequestClose={noop} />);

    expect(await screen.findByText('Connecting is switched off on this server.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy address' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'How to connect' }));
    expect(screen.getByText('Connecting is switched off on this server.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Claude Code' })).not.toBeInTheDocument();
  });

  it('shows the error and disables New token when setup fails', async () => {
    integrationsApi.setup.mockRejectedValue(Object.assign(new Error('no setup'), { status: 500 }));
    integrationsApi.list.mockResolvedValue({ tokens: [baseToken] });
    render(<IntegrationsPanel open onRequestClose={noop} />);

    expect(await screen.findByText('no setup')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New token' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'How to connect' })).not.toBeInTheDocument();
    expect(screen.queryByText(/switched off/)).not.toBeInTheDocument();
  });

  it('says Copied only after the clipboard took the text', async () => {
    const writeText = vi.fn().mockResolvedValue();
    stubClipboard(writeText);
    integrationsApi.list.mockResolvedValue({ tokens: [] });
    render(<IntegrationsPanel open onRequestClose={noop} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Copy address' }));
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(ADDRESS);
    expect(await screen.findByRole('button', { name: 'Copy address' }, { timeout: 3000 })).toBeInTheDocument();
  });

  it.each([
    ['missing', () => {}],
    ['rejecting', () => stubClipboard(vi.fn().mockRejectedValue(new Error('denied')))],
  ])('never says Copied when the clipboard is %s', async (_, arrange) => {
    arrange();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    integrationsApi.list.mockResolvedValue({ tokens: [] });
    render(<IntegrationsPanel open onRequestClose={noop} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Copy address' }));
    expect(await screen.findByRole('button', { name: 'Select the text and copy it' })).toBeInTheDocument();
    expect(screen.queryByText('Copied')).not.toBeInTheDocument();
  });

  it('warns on an expiring row and keeps How to connect', async () => {
    const expiresAt = inDays(4.5);
    integrationsApi.list.mockResolvedValue({ tokens: [{ ...baseToken, expiresAt }] });
    render(<IntegrationsPanel open onRequestClose={noop} />);

    expect(await screen.findByText(
      `Expires in 5 days, on ${formatDate(expiresAt)}. Create a new token and swap it in before then.`,
    )).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'How to connect' })).toBeInTheDocument();
  });

  it('says 1 day in the singular', async () => {
    integrationsApi.list.mockResolvedValue({ tokens: [{ ...baseToken, expiresAt: inDays(0.5) }] });
    render(<IntegrationsPanel open onRequestClose={noop} />);
    expect(await screen.findByText(/^Expires in 1 day, on /)).toBeInTheDocument();
  });

  it('marks an expired row, keeps Revoke and drops How to connect', async () => {
    const expiresAt = inDays(-2);
    integrationsApi.list.mockResolvedValue({ tokens: [{ ...baseToken, expiresAt }] });
    render(<IntegrationsPanel open onRequestClose={noop} />);

    expect(await screen.findByText(
      `Expired on ${formatDate(expiresAt)}. Create a new token to connect again.`,
    )).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Revoke' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'How to connect' })).not.toBeInTheDocument();
  });

  it('renders a friendly error message on API failure', async () => {
    integrationsApi.list.mockRejectedValue(Object.assign(new Error('nope'), { status: 500 }));

    render(<IntegrationsPanel open onRequestClose={noop} />);

    expect(await screen.findByText('nope')).toBeInTheDocument();
  });
});
