// Asked before an open review is thrown away.
export default function LeaveBox({
  onStay, onLeave, text = 'Leave this plan? What you changed here is lost. The plan itself opens at once if you paste it again.',
}) {
  return (
    <div className="plan-walk-leave modal-danger-border">
      <p>{text}</p>
      <div>
        <button type="button" className="plan-walk-btn" onClick={onStay}>Keep going</button>
        <button type="button" className="plan-walk-btn modal-danger-text modal-danger-border" onClick={onLeave}>Leave</button>
      </div>
    </div>
  );
}
