// D-42-1: "Open all days" is a phone control; the page places it under the outline.
export default function OpenAllButton({ allOpen, onClick }) {
  return (
    <button type="button" className="share-all" onClick={onClick}>
      {allOpen ? 'Close all days' : 'Open all days'}
    </button>
  );
}
