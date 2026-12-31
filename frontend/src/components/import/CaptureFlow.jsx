import { useEffect, useMemo, useRef, useState } from 'react';
import ModalShell from '../shell/ModalShell.jsx';
import AddBookingModal from '../logistics/AddBookingModal.jsx';
import CaptureInput from './CaptureInput.jsx';
import CaptureSays from './CaptureSays.jsx';
import ImportPaused from './ImportPaused.jsx';
import StepBooked from '../importReview/StepBooked.jsx';
import StepDates from '../importReview/StepDates.jsx';
import StepFitDays from '../importReview/StepFitDays.jsx';
import LeaveBox from '../planReview/LeaveBox.jsx';
import PlanReading from '../planReview/PlanReading.jsx';
import PlanSaving from '../planReview/PlanSaving.jsx';
import ReviewFooter from '../planReview/ReviewFooter.jsx';
import StepRoute from '../planReview/StepRoute.jsx';
import { useAiStatus } from '../../context/AiStatusContext.jsx';
import { useAiPausePreview } from '../../hooks/useAiPausePreview.js';
import { useCaptureInputs } from '../../hooks/useCaptureInputs.js';
import { usePlanPins } from '../../hooks/usePlanPins.js';
import { bookingsApi } from '../../services/bookingsApi.js';
import { planApi } from '../../services/planApi.js';
import {
  addBody, addingLine, allHeldLine, countsOf, fitBlock, fitOf, fitSteps, nothingToAdd, pauseQuestion, withTrip,
} from '../../utils/importReview.js';
import { laidBooking, mergeBookingEdit, pinsBody, plural } from '../../utils/planReview.js';

const READ_FAILED = 'Trippy could not read that. What you added is still here. Try again.';
const DROPPED = 'The connection dropped. Add it again: nothing goes in twice.';
const ADD_FAILED = 'It could not be added, and nothing was left half done.';
const LEAVE = 'Leave this plan? What you changed here is lost. The plan itself opens at once if you add it again.';
const LEAVE_BOOKINGS = 'Leave this import? What you changed here is lost. What you added opens at once if you add it again.';
const READING_HINT = 'A confirmation takes a few seconds, a long plan up to 40. You can close this: the same plan opens at once when you add it again.';
const SAVING_HINT = 'Keep this open. Everything is added together at the end, or nothing is.';
const NO_LIST = [];

const holdsNothing = ({ bookings, plan }) => (
  bookings.length === 0 && plan.undated.length === 0 && plan.days.every((day) => day.places.length === 0)
);

/**
 * Import into a trip (Plan 47 W5): the box, the wait, a review in the steps the upload needs, and one save that only adds.
 * phase: 'capture' | 'reading' | 'same' | 'review' | 'saving'. `onAdded({ bookings, firstDate, isPlan })` is awaited.
 */
export default function CaptureFlow({ open, onClose, tripId, onAdded, onEnterManually }) {
  const { off, reportRefusal } = useAiStatus();
  const [phase, setPhase] = useState('capture');
  // D-43-10 (Plan 43): the paused state takes the input's place; the added files and text stay in state.
  const paused = off && phase === 'capture';
  const capture = useCaptureInputs({ open, accepting: phase === 'capture' && !paused });
  const [readProgress, setReadProgress] = useState(null);

  const [plan, setPlan] = useState(null); // { artifactId, extraction }
  const [fit, setFit] = useState(null);
  const [step, setStep] = useState(null);
  const [day, setDay] = useState(null);
  const [leaving, setLeaving] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [saveProgress, setSaveProgress] = useState(null);
  const [saveError, setSaveError] = useState(null);
  const requestRef = useRef(null); // the read or save under way
  const bodyRef = useRef(null);

  const isReview = phase === 'review' && Boolean(fit);
  const isSaving = phase === 'saving';

  const question = useMemo(() => (fit ? pauseQuestion(fit) : null), [fit]);
  // D-43-15 (Plan 43): a longer trip can pause AI, so the Dates step says so before it is added.
  const aiWindows = useAiPausePreview({
    active: open && isReview && Boolean(question?.active),
    tripId,
    startDate: question?.startDate,
    endDate: question?.endDate,
    chips: question?.chips ?? NO_LIST,
    bookings: question?.bookings,
  });

  const readPlanBody = useMemo(() => (plan?.extraction.plan.kind === 'plan' ? pinsBody(plan.extraction) : null), [plan]);
  const check = usePlanPins({ artifactId: plan?.artifactId ?? null, body: readPlanBody, active: open && isReview && Boolean(fit?.isPlan) });

  // The form resets itself when the booking it was given changes, so it must be the same object between renders.
  const editing = useMemo(() => {
    const entry = fit?.bookings.find((b) => b.id === editingId);
    return entry ? laidBooking(fit, entry) : null;
  }, [editingId, fit?.bookings, fit?.startDate]);

  // ModalShell keeps this component mounted while closed, so everything is reset whenever it opens. Whatever is still
  // being read or saved is dropped with it.
  useEffect(() => {
    if (!open) return undefined;
    setPhase('capture');
    capture.reset();
    setReadProgress(null);
    setPlan(null);
    setFit(null);
    setStep(null);
    setDay(null);
    setLeaving(false);
    setEditingId(null);
    setSaveProgress(null);
    setSaveError(null);
    return () => requestRef.current?.abort();
  }, [open]);

  // A new step, day or question starts at its top.
  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [phase, step, day, leaving]);

  const handleClose = () => {
    requestRef.current?.abort();
    onClose();
  };

  const handleRead = async () => {
    capture.quiet();
    const inputs = capture.inputs();
    if (!inputs) return;

    const controller = new AbortController();
    requestRef.current = controller;
    setReadProgress(null);
    setPhase('reading');
    try {
      const { artifact, extraction, trip } = await planApi.read(inputs, { tripId, onProgress: setReadProgress, signal: controller.signal });
      if (controller.signal.aborted) return;
      if (!['plan', 'bookings'].includes(extraction.plan.kind) || holdsNothing(extraction)) {
        capture.say(`${extraction.summary} Check what you added, or enter it by hand.`, false);
        setPhase('capture');
        return;
      }
      const next = fitOf(extraction, trip);
      setPlan({ artifactId: artifact.id, extraction });
      setFit(next);
      setStep(null);
      setDay(null);
      setSaveError(null);
      setPhase(allHeldLine(next) ? 'same' : 'review');
    } catch (err) {
      if (controller.signal.aborted) return;
      setPhase('capture');
      if (reportRefusal(err)) return;
      console.error('[import] read failed:', err?.message || err);
      capture.say(err.status === 400 && err.message ? err.message : READ_FAILED);
    }
  };

  const steps = fit ? fitSteps(fit) : [];
  const at = Math.max(steps.findIndex((s) => s.key === step), 0);
  const current = steps[at];
  const reason = fit ? fitBlock(fit) : '';
  const saveLabel = () => {
    if (fit.isPlan) return 'Add to trip';
    return nothingToAdd(fit) ? 'Nothing to add' : `Add ${plural(countsOf(fit).bookings, 'booking')}`;
  };
  const bookingsAlone = steps.length === 1 && current.key === 'booked';

  const handleSave = async () => {
    const controller = new AbortController();
    requestRef.current = controller;
    setSaveProgress(null);
    setSaveError(null);
    setLeaving(false);
    setPhase('saving');
    let result;
    try {
      result = await planApi.add(plan.artifactId, addBody(fit), { onProgress: setSaveProgress, signal: controller.signal });
    } catch (err) {
      if (controller.signal.aborted) return;
      console.error('[import] add failed:', err?.message || err);
      setPhase('review');
      if (err.code === 'trip_changed' && err.trip) {
        setFit((was) => withTrip(was, err.trip));
        return;
      }
      setStep(steps.at(-1).key);
      if (!reportRefusal(err)) setSaveError(err.code === 'NETWORK_ERROR' ? DROPPED : err.message || ADD_FAILED);
      return;
    }
    if (controller.signal.aborted) return;
    await onAdded({ bookings: result.bookings ?? [], firstDate: result.firstDate ?? null, isPlan: fit.isPlan });
  };

  // Aborting the request stops the save with nothing written.
  const stopSave = () => {
    requestRef.current?.abort();
    setPhase('review');
  };

  const goTo = (key) => {
    setStep(key);
    setLeaving(false);
  };

  let headline = paused ? 'Imports are paused.' : 'Dump your travel chaos here.';
  if (phase === 'reading') headline = 'Reading what you added.';
  if (phase === 'same') headline = 'You already have all of this.';
  if (isSaving) headline = 'Adding it to your trip.';
  if (isReview) headline = current.headline;

  let footer = null;
  if (phase === 'capture') {
    footer = (
      <>
        {!paused && <CaptureSays says={capture.says} />}
        <div className={`flex items-center gap-3 ${paused ? 'justify-end' : 'justify-between'}`}>
          <button type="button" onClick={onEnterManually} className={paused ? 'plan-walk-btn' : 'plan-walk-btn is-bare'}>
            Enter manually
          </button>
          {!paused && (
            <button type="button" onClick={handleRead} disabled={!capture.ready} className="plan-walk-btn is-gold">Read it</button>
          )}
        </div>
      </>
    );
  } else if (phase === 'same') {
    footer = (
      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={() => setPhase('review')} className="plan-walk-btn is-bare">Look anyway</button>
        <button type="button" onClick={handleClose} className="plan-walk-btn is-gold">Done</button>
      </div>
    );
  } else if (isSaving) {
    footer = (
      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={stopSave} className="plan-walk-btn is-bare">Stop</button>
      </div>
    );
  } else if (isReview) {
    footer = (
      <ReviewFooter
        reason={reason}
        empty={nothingToAdd(fit)}
        saveError={saveError}
        next={steps[at + 1]?.next}
        line={fit.isPlan ? addingLine(fit) : ''}
        saveLabel={saveLabel()}
        againLabel="Add it again"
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
        eyebrow="Import"
        headline={headline}
        subheader={isReview && steps.length > 1
          ? <StepRoute steps={steps} current={current.key} blocked={Boolean(reason)} onSelect={goTo} />
          : null}
        tall={isReview && !bookingsAlone}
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
              capture={capture}
              intro="A whole plan, your notes or your confirmations. Trippy adds them to this trip and leaves what is there as it is."
              placeholder="Paste or type your plan or a confirmation here."
            />
          </div>
        )}

        {phase === 'reading' && <PlanReading items={capture.items} text={capture.text} progress={readProgress} hint={READING_HINT} />}
        {isSaving && <PlanSaving progress={saveProgress} hint={SAVING_HINT} />}

        {phase === 'same' && (
          <div className="pb-5 sm:pb-7">
            <p className="plan-walk-big">{allHeldLine(fit)}</p>
          </div>
        )}

        {isReview && (
          <div className="pb-4">
            {leaving && <LeaveBox text={fit.isPlan ? LEAVE : LEAVE_BOOKINGS} onStay={() => setLeaving(false)} onLeave={handleClose} />}
            {fit.news && <p className="fit-news" role="status">{fit.news}</p>}
            {current.key === 'dates' && <StepDates fit={fit} onChange={setFit} aiWindows={aiWindows} onSaveNow={handleSave} />}
            {current.key === 'booked' && <StepBooked fit={fit} onChange={setFit} onEdit={setEditingId} />}
            {current.key === 'days' && <StepFitDays fit={fit} day={day} check={check} onSelectDay={setDay} onChange={setFit} />}
          </div>
        )}
      </ModalShell>

      {open && editing && (
        <AddBookingModal
          key={editingId}
          open
          onClose={() => setEditingId(null)}
          onSubmit={async (formData) => setFit((was) => mergeBookingEdit(was, editingId, formData))}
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
