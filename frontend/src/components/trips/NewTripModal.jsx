import { useEffect, useMemo, useState } from 'react';
import InterestTagPicker from './InterestTagPicker';
import DestinationChipPicker from './DestinationChipPicker';
import CaptureInput from '../import/CaptureInput.jsx';
import ImportPaused from '../import/ImportPaused.jsx';
import AiPauseLine from '../ai/AiPauseLine.jsx';
import { useAiStatus } from '../../context/AiStatusContext.jsx';
import { useAiPausePreview } from '../../hooks/useAiPausePreview.js';
import ModalShell from '../shell/ModalShell.jsx';
import { importApi, fileToInput, textToInput, MAX_INPUTS } from '../../services/importApi.js';
import { toBookingConfirmPayload } from '../../services/bookingPayload.js';

const EMPTY_FORM = {
  title: '',
  startDate: '',
  endDate: '',
  travellers: 'couple',
  interestTags: [],
  pace: 'moderate',
};

const TRANSIT_TYPES = ['flight', 'train', 'bus'];

const FORM_ID = 'new-trip-form';

// Chips = unique {city, country} pairs in chronological booking order; dates = the
// span across every extracted booking; title = "{firstCity} {Month YYYY}".
// destinations/destinationCountries are independent arrays on the trip record, not a
// 1:1 pairing — chips just happen to carry both fields together here.
function deriveTripPrefill(extraction) {
  const bookings = extraction.bookings || [];
  const sorted = [...bookings].sort((a, b) => (a.startDatetime || '').localeCompare(b.startDatetime || ''));

  const chips = [];
  const seen = new Set();
  for (const booking of sorted) {
    const details = booking.detailsJson || {};
    const candidates = TRANSIT_TYPES.includes(booking.type)
      ? [
          { city: details.originCity, country: details.originCountryCode },
          { city: details.destinationCity, country: details.destinationCountryCode },
        ]
      : [{ city: details.city, country: details.countryCode || null }];
    for (const { city, country } of candidates) {
      if (!city || seen.has(city)) continue;
      seen.add(city);
      chips.push({ city, country: country || null });
    }
  }

  const allDates = bookings.flatMap((b) => [b.startDatetime, b.endDatetime]).filter(Boolean);
  const startDate = allDates.length ? allDates.reduce((min, d) => (d < min ? d : min)).slice(0, 10) : '';
  const endDate = allDates.length ? allDates.reduce((max, d) => (d > max ? d : max)).slice(0, 10) : '';

  let suggestedTitle = '';
  if (chips[0]?.city && startDate) {
    const monthYear = new Date(`${startDate}T00:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    suggestedTitle = `${chips[0].city} ${monthYear}`;
  }

  return { chips, startDate, endDate, suggestedTitle };
}

export default function NewTripModal({ open, onClose, onSubmit, saving, lookupCities }) {
  const { off, reportRefusal } = useAiStatus();
  const [phase, setPhase] = useState('capture'); // 'capture' | 'details'
  const [form, setForm] = useState(EMPTY_FORM);
  const [destinationChips, setDestinationChips] = useState([]);
  const [error, setError] = useState(null);

  const [inputs, setInputs] = useState([]);
  const [pastedText, setPastedText] = useState('');
  const [inputError, setInputError] = useState(null);
  const [extracting, setExtracting] = useState(false);
  const [emptySummary, setEmptySummary] = useState(null);
  const [captureResult, setCaptureResult] = useState(null); // { artifactId, bookings }

  // D-43-15 (Plan 43): creating the trip can pause AI at once, so the form says so first.
  const aiWindows = useAiPausePreview({
    active: open && phase === 'details',
    startDate: form.startDate,
    endDate: form.endDate,
    chips: destinationChips,
    bookings: captureResult?.bookings,
  });

  const canSubmit = useMemo(() => (
    form.title && form.startDate && form.endDate && destinationChips.length > 0
  ), [form, destinationChips]);

  // ModalShell keeps the parent mounted while closed (unlike the old early-return-null
  // panel, which unmounted and therefore always remounted with fresh state). Reset every
  // field whenever the modal transitions to open so a stale capture/details session never
  // leaks into the next one.
  useEffect(() => {
    if (!open) return;
    setPhase('capture');
    setForm(EMPTY_FORM);
    setDestinationChips([]);
    setError(null);
    setInputs([]);
    setPastedText('');
    setInputError(null);
    setExtracting(false);
    setEmptySummary(null);
    setCaptureResult(null);
  }, [open]);

  const resetAll = () => {
    setPhase('capture');
    setForm(EMPTY_FORM);
    setDestinationChips([]);
    setError(null);
    setInputs([]);
    setPastedText('');
    setInputError(null);
    setExtracting(false);
    setEmptySummary(null);
    setCaptureResult(null);
  };

  const handleClose = () => {
    resetAll();
    onClose();
  };

  const totalInputCount = inputs.length + (pastedText.trim() ? 1 : 0);

  const handleAddFiles = async (fileList) => {
    setInputError(null);
    const files = Array.from(fileList);
    if (totalInputCount + files.length > MAX_INPUTS) {
      setInputError(`Only ${MAX_INPUTS} inputs allowed — remove some first.`);
      return;
    }
    for (const file of files) {
      try {
        const input = await fileToInput(file);
        setInputs((current) => [...current, { ...input, localId: crypto.randomUUID() }]);
      } catch (err) {
        setInputError(err.message);
      }
    }
  };

  const handleRemoveInput = (localId) => {
    setInputs((current) => current.filter((input) => input.localId !== localId));
  };

  const handleExtract = async () => {
    setInputError(null);
    setEmptySummary(null);

    let textInput = null;
    try {
      textInput = textToInput(pastedText);
    } catch (err) {
      setInputError(err.message);
      return;
    }
    const allInputs = [
      ...inputs.map(({ kind, mediaType, filename, content }) => ({ kind, mediaType, filename, content })),
      ...(textInput ? [textInput] : []),
    ];
    if (allInputs.length === 0) {
      setInputError('Add at least one screenshot, PDF, or pasted text.');
      return;
    }

    setExtracting(true);
    try {
      const { artifact, extraction } = await importApi.createArtifact({ tripId: null, inputs: allInputs });
      if (!extraction.isTravelRelated || extraction.bookings.length === 0) {
        setEmptySummary(extraction.summary || "We couldn't find any bookings in that.");
        return;
      }
      const prefill = deriveTripPrefill(extraction);
      setForm((current) => ({
        ...current,
        title: prefill.suggestedTitle || current.title,
        startDate: prefill.startDate || current.startDate,
        endDate: prefill.endDate || current.endDate,
      }));
      setDestinationChips(
        prefill.chips.map(({ city, country }) => ({
          label: city,
          countryCode: country ?? null,
          kind: null,
          placeId: null,
          bounds: null,
        }))
      );
      setCaptureResult({ artifactId: artifact.id, bookings: extraction.bookings });
      setPhase('details');
    } catch (err) {
      if (!reportRefusal(err)) setInputError(err.message);
    } finally {
      setExtracting(false);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError(null);
    const payload = {
      ...form,
      destinations: destinationChips.map((chip) => ({
        city: chip.label,
        countryCode: chip.countryCode || null,
        kind: chip.kind || null,
        placeId: chip.placeId || null,
        bounds: chip.bounds || null,
      })),
    };
    if (captureResult) {
      payload.captureArtifactId = captureResult.artifactId;
      payload.captureBookings = captureResult.bookings.map(toBookingConfirmPayload);
    }
    try {
      await onSubmit(payload);
      resetAll();
    } catch (err) {
      setError(err.message);
    }
  };

  const isDetails = phase === 'details';
  // D-43-10 (Plan 43): no paste box and no Extract while AI is off.
  const paused = off && !isDetails;

  const footer = isDetails ? (
    <div className="flex items-center justify-between gap-3">
      <button
        type="button"
        onClick={() => setPhase('capture')}
        className="font-mono text-xs tracking-[0.22em] uppercase min-h-[44px]"
        style={{ color: 'var(--cream-dim)' }}
      >
        ‹ Back
      </button>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={handleClose}
          className="px-4 py-3 rounded-xl font-mono text-xs tracking-[0.22em] uppercase border"
          style={{ color: 'var(--cream-dim)', borderColor: 'var(--ink-border)' }}
        >
          Cancel
        </button>
        <button
          type="submit"
          form={FORM_ID}
          disabled={!canSubmit || saving}
          className="px-5 py-3 rounded-xl font-mono text-xs tracking-[0.22em] uppercase"
          style={{ background: 'var(--gold)', color: 'var(--ink-deep)', opacity: !canSubmit || saving ? 0.6 : 1 }}
        >
          {saving ? 'Creating...' : 'Create Trip'}
        </button>
      </div>
    </div>
  ) : (
    <div className="flex justify-end gap-3">
      <button
        type="button"
        onClick={() => setPhase('details')}
        className="px-4 py-3 rounded-xl font-mono text-xs tracking-[0.22em] uppercase border min-h-[44px]"
        style={{ color: 'var(--cream-dim)', borderColor: 'var(--ink-border)' }}
      >
        Skip — start from scratch
      </button>
      {!paused && (
        <button
          type="button"
          onClick={handleExtract}
          disabled={totalInputCount === 0 || extracting}
          className="px-5 py-3 rounded-xl font-mono text-xs tracking-[0.22em] uppercase inline-flex items-center justify-center gap-2"
          style={{ background: 'var(--gold)', color: 'var(--ink-deep)', opacity: totalInputCount === 0 || extracting ? 0.6 : 1 }}
        >
          {extracting && (
            <span className="modal-loading-dots">
              <span />
              <span />
              <span />
            </span>
          )}
          {extracting ? 'Reading...' : 'Extract'}
        </button>
      )}
    </div>
  );

  return (
    <ModalShell
      open={open}
      onRequestClose={handleClose}
      eyebrow="New Trip"
      headline={isDetails ? 'Sketch the journey.' : paused ? 'Imports are paused.' : 'Dump your travel chaos here.'}
      maxWidth="2xl"
      footer={footer}
    >
      {paused && (
        <div className="pb-5 sm:pb-7">
          <ImportPaused />
        </div>
      )}

      {!isDetails && !paused && (
        <div className="pb-5 sm:pb-7">
          <CaptureInput
            inputs={inputs}
            pastedText={pastedText}
            onPastedTextChange={setPastedText}
            onAddFiles={handleAddFiles}
            onRemoveInput={handleRemoveInput}
            error={inputError}
          />

          {emptySummary && (
            <p className="mt-3 font-body text-base" style={{ color: 'var(--cream-dim)' }}>
              {emptySummary}
            </p>
          )}
        </div>
      )}

      {isDetails && (
        <form id={FORM_ID} onSubmit={handleSubmit} className="pb-5 sm:pb-7">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block sm:col-span-2">
              <span className="modal-label">Trip Title</span>
              <input
                value={form.title}
                onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))}
                className="modal-input"
              />
            </label>

            <DestinationChipPicker
              chips={destinationChips}
              onChange={setDestinationChips}
              lookupCities={lookupCities}
            />

            <label className="block">
              <span className="modal-label">Start Date</span>
              <input
                type="date"
                value={form.startDate}
                onChange={(event) => setForm((current) => ({ ...current, startDate: event.target.value }))}
                className="modal-input"
              />
            </label>

            <label className="block">
              <span className="modal-label">End Date</span>
              <input
                type="date"
                value={form.endDate}
                onChange={(event) => setForm((current) => ({ ...current, endDate: event.target.value }))}
                className="modal-input"
              />
            </label>
            <AiPauseLine windows={aiWindows} />

            <InterestTagPicker
              selected={form.interestTags}
              onChange={(tags) => setForm((current) => ({ ...current, interestTags: tags }))}
            />

            <label className="block">
              <span className="modal-label">Travellers</span>
              <select
                value={form.travellers}
                onChange={(event) => setForm((current) => ({ ...current, travellers: event.target.value }))}
                className="modal-input"
              >
                <option value="solo">Solo</option>
                <option value="couple">Couple</option>
                <option value="family">Family</option>
                <option value="friends">Friends</option>
              </select>
            </label>

            <label className="block">
              <span className="modal-label">Pace</span>
              <select
                value={form.pace}
                onChange={(event) => setForm((current) => ({ ...current, pace: event.target.value }))}
                className="modal-input"
              >
                <option value="slow">Slow</option>
                <option value="moderate">Moderate</option>
                <option value="fast">Fast</option>
              </select>
            </label>
          </div>

          {error && <p className="mt-4 font-mono text-xs" style={{ color: '#e05a5a' }}>{error}</p>}
        </form>
      )}
    </ModalShell>
  );
}
