import { useEffect, useMemo, useRef, useState } from 'react';
import InterestTagPicker from './InterestTagPicker';
import DestinationChipPicker from './DestinationChipPicker';
import CaptureInput from '../import/CaptureInput.jsx';
import ImportPaused from '../import/ImportPaused.jsx';
import AiPauseLine from '../ai/AiPauseLine.jsx';
import AddBookingModal from '../logistics/AddBookingModal.jsx';
import LeaveBox from '../planReview/LeaveBox.jsx';
import PlanReading from '../planReview/PlanReading.jsx';
import PlanSaving from '../planReview/PlanSaving.jsx';
import ReviewFooter from '../planReview/ReviewFooter.jsx';
import StepBookings from '../planReview/StepBookings.jsx';
import StepDays from '../planReview/StepDays.jsx';
import StepRoute from '../planReview/StepRoute.jsx';
import StepTrip from '../planReview/StepTrip.jsx';
import StepYou from '../planReview/StepYou.jsx';
import { useAiStatus } from '../../context/AiStatusContext.jsx';
import { useAiPausePreview } from '../../hooks/useAiPausePreview.js';
import { usePlanPins } from '../../hooks/usePlanPins.js';
import ModalShell from '../shell/ModalShell.jsx';
import { fileToInput, textToInput, MAX_INPUTS } from '../../services/importApi.js';
import { bookingsApi } from '../../services/bookingsApi.js';
import { planApi } from '../../services/planApi.js';
import {
  blockReason, draftOf, keptBookings, laidBooking, mergeBookingEdit, nothingToSave, openingLine, pinsBody, saveBody, stepsOf,
} from '../../utils/planReview.js';

const EMPTY_FORM = {
  title: '',
  startDate: '',
  endDate: '',
  travellers: 'couple',
  interestTags: [],
  pace: 'moderate',
};

const FORM_ID = 'new-trip-form';

const READ_FAILED = 'Trippy could not read that plan. Your text is still here. Try again.';
const DROPPED = 'The connection dropped. Save again: it never makes a second trip.';
const SAVE_FAILED = 'The trip could not be saved, and nothing was left half done.';
const NO_CHIPS = [];

// What the reading screen shows of the upload: the pasted words, else the file names.
const excerptOf = (pastedText, inputs) => pastedText.trim() || inputs.map((input) => input.filename).join('\n');

/**
 * New Trip: paste a plan, wait while it is read, walk through the review and save it in one go (Plan 47), or start from
 * scratch. phase: 'capture' | 'reading' | 'review' | 'saving' | 'details' (the from-scratch form, which calls onSubmit).
 */
export default function NewTripModal({ open, onClose, onSubmit, onSaved, saving, lookupCities }) {
  const { off, reportRefusal } = useAiStatus();
  const [phase, setPhase] = useState('capture');
  const [form, setForm] = useState(EMPTY_FORM);
  const [destinationChips, setDestinationChips] = useState([]);
  const [error, setError] = useState(null);

  const [inputs, setInputs] = useState([]);
  const [pastedText, setPastedText] = useState('');
  const [inputError, setInputError] = useState(null);
  const [notAPlan, setNotAPlan] = useState(null);
  const [readProgress, setReadProgress] = useState(null);

  const [plan, setPlan] = useState(null); // { artifactId, extraction }
  const [draft, setDraft] = useState(null);
  const [step, setStep] = useState('trip');
  const [day, setDay] = useState(null);
  const [leaving, setLeaving] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [saveProgress, setSaveProgress] = useState(null);
  const [saveError, setSaveError] = useState(null);
  const requestRef = useRef(null); // the read or save under way
  const bodyRef = useRef(null);

  const isDetails = phase === 'details';
  const isReview = phase === 'review' && Boolean(draft);
  const isSaving = phase === 'saving';

  const reviewBookings = useMemo(
    () => (draft ? keptBookings(draft) : undefined),
    [draft?.bookings, draft?.removed, draft?.startDate],
  );
  // D-43-15 (Plan 43): creating the trip can pause AI at once, so the form says so first.
  const aiWindows = useAiPausePreview({
    active: open && (isDetails || isReview),
    startDate: isReview ? draft.startDate : form.startDate,
    endDate: isReview ? draft.endDate : form.endDate,
    chips: isReview ? draft.chips : isDetails ? destinationChips : NO_CHIPS,
    bookings: isReview ? reviewBookings : undefined,
  });

  const readPlanBody = useMemo(() => (plan ? pinsBody(plan.extraction) : null), [plan]);
  const check = usePlanPins({ artifactId: plan?.artifactId ?? null, body: readPlanBody, active: open && isReview });
  const opening = useMemo(() => (plan ? openingLine(plan.extraction) : ''), [plan]);

  // The form resets itself when the booking it was given changes, so it must be the same object between renders.
  const editing = useMemo(() => {
    const entry = draft?.bookings.find((b) => b.id === editingId);
    return entry ? laidBooking(draft, entry) : null;
  }, [editingId, draft?.bookings, draft?.startDate]);

  const canSubmit = useMemo(() => (
    form.title && form.startDate && form.endDate && destinationChips.length > 0
  ), [form, destinationChips]);

  const resetAll = () => {
    setPhase('capture');
    setForm(EMPTY_FORM);
    setDestinationChips([]);
    setError(null);
    setInputs([]);
    setPastedText('');
    setInputError(null);
    setNotAPlan(null);
    setReadProgress(null);
    setPlan(null);
    setDraft(null);
    setStep('trip');
    setDay(null);
    setLeaving(false);
    setEditingId(null);
    setSaveProgress(null);
    setSaveError(null);
  };

  // ModalShell keeps the parent mounted while closed, so every field is reset whenever the modal opens. Whatever is
  // still being read or saved is dropped with it.
  useEffect(() => {
    if (!open) return undefined;
    resetAll();
    return () => requestRef.current?.abort();
  }, [open]);

  // A new step, day or question starts at its top.
  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [phase, step, day, leaving]);

  const handleClose = () => {
    requestRef.current?.abort();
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

  const handleRead = async () => {
    setInputError(null);
    setNotAPlan(null);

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
    if (allInputs.length === 0) return;

    const controller = new AbortController();
    requestRef.current = controller;
    setReadProgress(null);
    setPhase('reading');
    try {
      const { artifact, extraction } = await planApi.read(allInputs, { onProgress: setReadProgress, signal: controller.signal });
      if (controller.signal.aborted) return;
      if (extraction.plan.kind !== 'plan') {
        setNotAPlan(`${extraction.summary} Check what you pasted, or start from scratch.`);
        setPhase('capture');
        return;
      }
      setPlan({ artifactId: artifact.id, extraction });
      setDraft(draftOf(extraction));
      setStep('trip');
      setDay(null);
      setPhase('review');
    } catch (err) {
      if (controller.signal.aborted) return;
      setPhase('capture');
      if (reportRefusal(err)) return;
      console.error('[plan] read failed:', err?.message || err);
      setInputError(err.status === 400 && err.message ? err.message : READ_FAILED);
    }
  };

  const handleSave = async () => {
    const controller = new AbortController();
    requestRef.current = controller;
    setSaveProgress(null);
    setSaveError(null);
    setLeaving(false);
    setPhase('saving');
    try {
      const { tripId } = await planApi.save(plan.artifactId, saveBody(draft), { onProgress: setSaveProgress, signal: controller.signal });
      if (controller.signal.aborted) return;
      onSaved(tripId);
    } catch (err) {
      if (controller.signal.aborted) return;
      console.error('[plan] save failed:', err?.message || err);
      setStep('you');
      setPhase('review');
      if (!reportRefusal(err)) setSaveError(err.code === 'NETWORK_ERROR' ? DROPPED : err.message || SAVE_FAILED);
    }
  };

  // Aborting the request stops the save with nothing written.
  const stopSave = () => {
    requestRef.current?.abort();
    setPhase('review');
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
    try {
      await onSubmit(payload);
      resetAll();
    } catch (err) {
      setError(err.message);
    }
  };

  // D-43-10 (Plan 43): no paste box and no reading while AI is off. A review already open goes on: saving makes no
  // model call (D-47-6, Plan 47).
  const paused = off && phase === 'capture';

  const steps = draft ? stepsOf(draft) : [];
  const at = Math.max(steps.findIndex((s) => s.key === step), 0);
  const current = steps[at];
  const reason = draft ? blockReason(draft) : '';
  const empty = draft ? nothingToSave(draft) : true;

  const goTo = (key) => {
    setStep(key);
    setLeaving(false);
  };

  let headline = paused ? 'Imports are paused.' : 'Dump your travel chaos here.';
  if (isDetails) headline = 'Sketch the journey.';
  if (phase === 'reading') headline = 'Reading your plan.';
  if (isSaving) headline = 'Saving your trip.';
  if (isReview) headline = current.headline;

  let footer = null;
  if (isDetails) {
    footer = (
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
    );
  } else if (phase === 'capture') {
    // What went wrong stands above the buttons: under the paste box it would be out of sight on a phone.
    footer = (
      <>
        {!paused && notAPlan && <p className="plan-walk-count" role="status">{notAPlan}</p>}
        {!paused && inputError && <p className="plan-walk-count is-bad" role="alert">{inputError}</p>}
        <div className={`flex items-center gap-3 ${paused ? 'justify-end' : 'justify-between'}`}>
          <button type="button" onClick={() => setPhase('details')} className={paused ? 'plan-walk-btn' : 'plan-walk-btn is-bare'}>
            {paused ? 'Skip — start from scratch' : 'Start from scratch'}
          </button>
          {!paused && (
            <button type="button" onClick={handleRead} disabled={totalInputCount === 0} className="plan-walk-btn is-gold">Read it</button>
          )}
        </div>
      </>
    );
  } else if (isSaving) {
    footer = (
      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={stopSave} className="plan-walk-btn is-bare">Stop</button>
        <span className="plan-walk-count" style={{ margin: 0 }}>Nothing is saved until it is done</span>
      </div>
    );
  } else if (isReview) {
    footer = (
      <ReviewFooter
        reason={reason}
        empty={empty}
        saveError={saveError}
        next={steps[at + 1]?.next}
        onBack={() => (at === 0 ? setLeaving(true) : goTo(steps[at - 1].key))}
        onNext={() => goTo(steps[at + 1].key)}
        onSave={handleSave}
      />
    );
  }

  let onRequestClose = handleClose;
  if (isSaving) onRequestClose = stopSave;
  if (isReview) onRequestClose = () => setLeaving(true);

  return (
    <>
      <ModalShell
        open={open}
        onRequestClose={onRequestClose}
        eyebrow="New Trip"
        headline={headline}
        subheader={isReview ? <StepRoute steps={steps} current={current.key} blocked={Boolean(reason)} onSelect={goTo} /> : null}
        tall={isReview}
        bodyRef={bodyRef}
        maxWidth={isReview ? '3xl' : '2xl'}
        footer={footer}
      >
        {paused && (
          <div className="pb-5 sm:pb-7">
            <ImportPaused />
          </div>
        )}

        {phase === 'capture' && !paused && (
          <div className="pb-5 sm:pb-7">
            <CaptureInput
              inputs={inputs}
              pastedText={pastedText}
              onPastedTextChange={setPastedText}
              onAddFiles={handleAddFiles}
              onRemoveInput={handleRemoveInput}
              intro="A whole plan from another assistant or your own notes, or a single confirmation. Trippy sorts out the days, the bookings and the places."
              rows={7}
              placeholder="Day 1: land in Lisbon, check in, walk down to the river…"
              dropHint="screenshot or PDF"
              countWhenEmpty={false}
            />
          </div>
        )}

        {phase === 'reading' && <PlanReading excerpt={excerptOf(pastedText, inputs)} progress={readProgress} />}
        {isSaving && <PlanSaving progress={saveProgress} />}

        {isReview && (
          <div className="pb-4">
            {leaving && <LeaveBox onStay={() => setLeaving(false)} onLeave={handleClose} />}
            {current.key === 'trip' && (
              <StepTrip
                draft={draft}
                onChange={setDraft}
                opening={opening}
                aiWindows={aiWindows}
                lookupCities={lookupCities}
                onSaveNow={!reason && !empty ? handleSave : null}
              />
            )}
            {current.key === 'booked' && <StepBookings draft={draft} onChange={setDraft} onEdit={setEditingId} />}
            {current.key === 'days' && <StepDays draft={draft} day={day} check={check} onSelectDay={setDay} onChange={setDraft} />}
            {current.key === 'you' && <StepYou draft={draft} onChange={setDraft} />}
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

      {open && editing && (
        <AddBookingModal
          key={editingId}
          open
          onClose={() => setEditingId(null)}
          onSubmit={async (formData) => setDraft((d) => mergeBookingEdit(d, editingId, formData))}
          saving={false}
          lookupHotels={bookingsApi.lookupHotels}
          lookupHotelDetails={bookingsApi.lookupHotelDetails}
          lookupFlight={bookingsApi.lookupFlight}
          lookupCities={bookingsApi.lookupCities}
          booking={editing}
          mode="draft"
        />
      )}
    </>
  );
}
