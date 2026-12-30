// One added thing at a glance: a small picture of itself, or what kind of file it is.
export default function CaptureThumb({ item }) {
  if (item.picture) return <div className="capture-thumb"><img alt="" src={item.picture} /></div>;
  return <div className="capture-thumb is-file">{item.label === 'PICTURE' ? '' : item.label}</div>;
}
