// What the box has to say about the last thing added, above a sheet's buttons (F-47-34, Plan 47).
export default function CaptureSays({ says }) {
  return says.map(({ text, bad }) => (
    <p key={text} className={`capture-say${bad ? ' is-bad' : ''}`} role={bad ? 'alert' : 'status'}>{text}</p>
  ));
}
