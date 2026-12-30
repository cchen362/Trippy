// The wait while the reviewed plan is saved, counted as the server looks each thing up.
export default function PlanSaving({ progress }) {
  const percent = progress?.total ? Math.round((progress.done / progress.total) * 100) : 0;
  return (
    <div className="pb-5 sm:pb-7">
      <p className="plan-walk-big">Finding each place on the map, and a photo to go with it.</p>
      <div className="plan-walk-bar" role="progressbar" aria-label="Saving" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
        <i style={{ width: `${percent}%` }} />
      </div>
      <p className="plan-walk-count">{progress ? `${progress.done} of ${progress.total}` : ' '}</p>
      <p className="plan-walk-hint">Keep this open. It takes about a second a place, and everything is saved together at the end.</p>
    </div>
  );
}
