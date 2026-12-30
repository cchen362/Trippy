// D-47-19 (Plan 47): the line under the headline, one stop for each step of the review. A blocked step holds the later ones.
export default function StepRoute({ steps, current, blocked, onSelect }) {
  const at = steps.findIndex((step) => step.key === current);
  return (
    <ol className="plan-walk-route">
      {steps.map((step, i) => (
        <li key={step.key} className={i < at ? 'is-past' : i === at ? 'is-now' : ''}>
          <button type="button" onClick={() => onSelect(step.key)} disabled={blocked && i > at} aria-current={i === at ? 'step' : undefined}>
            <i />
            <span>{step.label}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}
