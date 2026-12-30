// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import CaptureFlow from './CaptureFlow.jsx';
import NewTripModal from '../trips/NewTripModal.jsx';
import { importApi } from '../../services/importApi.js';

const { mockAi } = vi.hoisted(() => ({ mockAi: { value: null } }));
vi.mock('../../context/AiStatusContext.jsx', () => ({ useAiStatus: () => mockAi.value }));
vi.mock('../../services/importApi.js', async (importOriginal) => ({
  ...(await importOriginal()),
  importApi: { createArtifact: vi.fn(), confirm: vi.fn() },
}));

const LOCKED = { state: 'locked', place: 'China', lockedUntilDate: '2026-06-18', upcoming: [] };
const PAUSED = { state: 'paused', reason: 'region', place: 'China', upcoming: [] };
const aiValue = (status = null) => ({
  status, off: Boolean(status), busy: false, actionError: null, reportRefusal: vi.fn(() => false), resume: vi.fn(),
});

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  mockAi.value = aiValue();
});

const flow = (props = {}) => (
  <CaptureFlow open onClose={vi.fn()} tripId="t1" tripDates={{ startDate: '2026-06-01', endDate: '2026-06-10' }} {...props} />
);
const modal = () => <NewTripModal open onClose={vi.fn()} onSubmit={vi.fn()} />;
const pasteBox = () => document.querySelector('textarea');

describe('CaptureFlow while AI is off (D-43-10, Plan 43)', () => {
  it.each([
    ['locked', LOCKED, /AI is paused while you are in China/, false],
    ['paused', PAUSED, /until you have left China/, true],
  ])('replaces the input when %s', (_name, status, sentence, hasResume) => {
    mockAi.value = aiValue(status);
    const onEnterManually = vi.fn();
    render(flow({ onEnterManually }));
    expect(screen.getByText('Imports are paused.')).toBeInTheDocument();
    expect(screen.getByText(sentence)).toBeInTheDocument();
    expect(pasteBox()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Read it' })).not.toBeInTheDocument();
    expect(Boolean(screen.queryByRole('button', { name: 'I’ve left' }))).toBe(hasResume);
    fireEvent.click(screen.getByRole('button', { name: 'Enter manually' }));
    expect(onEnterManually).toHaveBeenCalled();
  });

  it('keeps the pasted text through a refused extract', async () => {
    const refusal = Object.assign(new Error('AI is paused'), { code: 'ai_paused', ai: PAUSED });
    importApi.createArtifact.mockRejectedValue(refusal);
    const reportRefusal = vi.fn(() => true);
    mockAi.value = { ...aiValue(), reportRefusal };
    const { rerender } = render(flow());
    fireEvent.change(pasteBox(), { target: { value: 'EK007 confirmation' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read it' }));
    await waitFor(() => expect(reportRefusal).toHaveBeenCalledWith(refusal));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Read it' })).toBeInTheDocument());
    expect(screen.queryByText('AI is paused')).not.toBeInTheDocument();

    mockAi.value = aiValue(PAUSED);
    rerender(flow());
    expect(pasteBox()).toBeNull();
    mockAi.value = aiValue();
    rerender(flow());
    expect(pasteBox()).toHaveValue('EK007 confirmation');
  });
});

describe('NewTripModal while AI is off (D-43-10, Plan 43)', () => {
  it('leaves only the start from scratch path', () => {
    mockAi.value = aiValue(LOCKED);
    render(modal());
    expect(screen.getByText('Imports are paused.')).toBeInTheDocument();
    expect(screen.getByText(/AI is paused while you are in China/)).toBeInTheDocument();
    expect(pasteBox()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Read it' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /start from scratch/i })).toBeInTheDocument();
  });
});

describe('what Import takes', () => {
  const extraction = { isTravelRelated: true, summary: 'A plan for four days in Lisbon.', bookings: [] };

  it('reads what was added, points a plan at the co-pilot, and still has it on Try Again', async () => {
    importApi.createArtifact.mockResolvedValue({ artifact: { id: 'a1' }, extraction, warnings: [] });
    render(flow());
    expect(screen.getByRole('button', { name: 'Read it' })).toBeDisabled();
    fireEvent.change(pasteBox(), { target: { value: 'Day 1: Belém' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read it' }));
    await screen.findByText(/paste them to the co-pilot/);
    expect(importApi.createArtifact).toHaveBeenCalledWith({ tripId: 't1', inputs: [{ kind: 'text', mediaType: 'text/plain', content: 'Day 1: Belém' }] });
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    expect(pasteBox()).toHaveValue('Day 1: Belém');
  });

  it('does not send something that is no travel to the co-pilot', async () => {
    importApi.createArtifact.mockResolvedValue({ artifact: { id: 'a1' }, extraction: { ...extraction, isTravelRelated: false }, warnings: [] });
    render(flow());
    fireEvent.change(pasteBox(), { target: { value: 'Minutes' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read it' }));
    await screen.findByText("This doesn't look like travel.");
    expect(screen.queryByText(/co-pilot/)).toBeNull();
  });

  it('takes nothing while AI is off', () => {
    mockAi.value = aiValue(LOCKED);
    render(flow());
    const paste = Object.assign(new Event('paste', { bubbles: true, cancelable: true }), { clipboardData: { getData: () => 'Day 1', files: [] } });
    fireEvent(document.body, paste);
    expect(paste.defaultPrevented).toBe(false);
  });
});
