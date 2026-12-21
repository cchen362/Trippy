// The small mono line above a Plan text row: a bold time that holds its own column, then the labels
// (carrier, designators). A value that is not held takes no space (D-40-5).
export default function PlanEyebrow({ time, labels }) {
  const spans = labels.filter(Boolean).map((label, i) => <span key={i}>{label}</span>);
  if (!time) return <p className="plan-line-eyebrow">{spans}</p>;
  return (
    <p className="plan-line-eyebrow plan-line-eyebrow-timed">
      <b>{time}</b>
      <span className="plan-line-eyebrow">{spans}</span>
    </p>
  );
}
