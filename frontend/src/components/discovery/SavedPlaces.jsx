import { useState } from 'react';
import { Bookmark } from 'lucide-react';
import SuggestionGrid from './SuggestionGrid.jsx';
import { placeFromSave } from '../../utils/savedPlaces.js';
import { daysHoldingPlace } from '../../utils/placeInTrip.js';
import { friendlyError } from '../../utils/apiError.js';

const GROUPS = [
  { key: 'waiting', label: 'Not planned yet', planned: false },
  { key: 'planned', label: 'In your plan', planned: true },
];

// The cards to draw, given those already on screen: each keeps its place and group, takes the
// newest entry, and stays with no savers once nobody on the trip saves it. New ones go last.
// Returns `held` itself when nothing differs.
function reconcile(held, entries, days) {
  const byKey = new Map(entries.map((entry) => [entry.key, entry]));
  let changed = false;
  const next = held.map((card) => {
    let entry = byKey.get(card.key);
    byKey.delete(card.key);
    if (!entry) entry = card.entry.savedBy.length > 0 ? { ...card.entry, savedBy: [] } : card.entry;
    if (entry === card.entry) return card;
    changed = true;
    return { ...card, entry };
  });
  for (const entry of byKey.values()) {
    changed = true;
    next.push({ key: entry.key, planned: daysHoldingPlace(days, entry.place.name).length > 0, entry });
  }
  return changed ? next : held;
}

// The Saved tab. Nothing moves while it is looked at: order and group are held here, so the
// tab regroups only when it is mounted again.
export default function SavedPlaces({ entries, city, status, loadError, onBrowse, days, ...gridProps }) {
  const [held, setHeld] = useState([]);
  const cards = reconcile(held, entries ?? [], days);
  // Set during render, so a card is never painted out of date.
  if (cards !== held) setHeld(cards);

  if (cards.length === 0) {
    if (status === 'loading') return null;
    if (status === 'failed') {
      return (
        <p className="discovery-register-notice">
          {friendlyError(loadError, null, 'Could not load what is saved for this city.')}
        </p>
      );
    }
    return (
      <div className="discovery-saved-empty">
        <h3>Nothing saved for {city} yet.</h3>
        <p>
          Tap the <Bookmark size={14} strokeWidth={1.6} aria-hidden="true" /> on any place to keep it
          for this trip without choosing a day. Everyone on the trip sees what is saved.
        </p>
        <button type="button" onClick={onBrowse}>Browse Essentials →</button>
      </div>
    );
  }

  return (
    <>
      {GROUPS.map((group) => {
        const items = cards.filter((card) => card.planned === group.planned).map((card) => placeFromSave(card.entry));
        if (items.length === 0) return null;
        return [
          <p key={`${group.key}-label`} className="discovery-saved-group"><b>{group.label}</b> {items.length}</p>,
          <SuggestionGrid key={group.key} {...gridProps} days={days} items={items} scopeKey={`saved:${group.key}`} />,
        ];
      })}
    </>
  );
}
