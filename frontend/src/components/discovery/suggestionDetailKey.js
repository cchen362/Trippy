import { canonicalGeoKey } from '../../utils/geoIdentity.js';

// Which card's Details are open. A saved card is keyed by its save, because its
// place's id becomes null when the place leaves the catalogue.
export function suggestionDetailKey(suggestion) {
  if (suggestion?.save) return `saved:${suggestion.save.key}`;
  if (suggestion?.id != null) return `id:${suggestion.id}`;
  return `name:${canonicalGeoKey(suggestion?.name ?? '')}`;
}
