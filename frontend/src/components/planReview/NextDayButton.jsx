export default function NextDayButton({ name, detail, onClick }) {
  return (
    <button type="button" className="plan-walk-nextday" onClick={onClick}>
      <span>Next</span>
      <b>{name}</b>
      <span>{`${detail} ›`}</span>
    </button>
  );
}
