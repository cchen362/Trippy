// The paste keys and what they do here. index.css shows it only where there is a mouse, so most likely a keyboard.
export default function PasteKeys({ children }) {
  return <p className="capture-keys"><kbd>{/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'}</kbd> <kbd>V</kbd> {children}</p>;
}
