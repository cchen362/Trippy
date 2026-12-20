// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import StopTimeEditor from './StopTimeEditor.jsx';

afterEach(cleanup);

function setup(props = {}) {
  const onSave = vi.fn(() => Promise.resolve());
  const onCancel = vi.fn();
  render(<StopTimeEditor time="14:00" onSave={onSave} onCancel={onCancel} {...props} />);
  return { onSave, onCancel, input: screen.getByLabelText('Time') };
}

describe('StopTimeEditor', () => {
  it('prefills the current time', () => {
    const { input } = setup();
    expect(input).toHaveValue('14:00');
  });

  it('disables Set when the value is empty or unchanged', () => {
    const { input } = setup();
    expect(screen.getByRole('button', { name: 'Set' })).toBeDisabled();
    fireEvent.change(input, { target: { value: '' } });
    expect(screen.getByRole('button', { name: 'Set' })).toBeDisabled();
    fireEvent.change(input, { target: { value: '09:30' } });
    expect(screen.getByRole('button', { name: 'Set' })).toBeEnabled();
  });

  it('Set saves the chosen time', () => {
    const { input, onSave } = setup();
    fireEvent.change(input, { target: { value: '09:30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set' }));
    expect(onSave).toHaveBeenCalledWith('09:30');
  });

  it('Enter saves a changed time', () => {
    const { input, onSave } = setup();
    fireEvent.change(input, { target: { value: '09:30' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSave).toHaveBeenCalledWith('09:30');
  });

  it('Flexible saves null, and is absent when there is no time', () => {
    const { onSave } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Flexible' }));
    expect(onSave).toHaveBeenCalledWith(null);
    cleanup();
    setup({ time: null });
    expect(screen.queryByRole('button', { name: 'Flexible' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Time')).toHaveValue('');
  });

  it('Cancel and Escape call onCancel', () => {
    const { input, onCancel } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it('disables every control while saving', async () => {
    let resolve;
    const onSave = vi.fn(() => new Promise((res) => { resolve = res; }));
    const { input } = setup({ onSave });
    fireEvent.change(input, { target: { value: '09:30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled());
    expect(input).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Flexible' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    resolve();
  });

  it('stays open with the chosen value when the save rejects', async () => {
    const onSave = vi.fn(() => Promise.reject(new Error('nope')));
    const { input, onCancel } = setup({ onSave });
    fireEvent.change(input, { target: { value: '09:30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Set' })).toBeEnabled());
    expect(input).toHaveValue('09:30');
    expect(onCancel).not.toHaveBeenCalled();
  });
});
