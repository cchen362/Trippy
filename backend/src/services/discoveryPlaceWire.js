// The wire names of a place, shared by a catalogue row and a saved place's copy of it (the two
// tables use the same column names), so the client reads both the same way.
export function cataloguePlaceFields(row) {
  // Only a verified row's coordinates come from a resolver; any other row serves none.
  const verified = row.provenance === 'verified';
  return {
    name: row.name,
    localName: row.local_name,
    aliases: JSON.parse(row.aliases_json || '[]'),
    description: row.description,
    whyGo: row.why_go,
    estimatedDuration: row.estimated_duration,
    openingHours: row.opening_hours,
    placeRef: row.provider_place_id,
    lat: verified ? row.lat : null,
    lng: verified ? row.lng : null,
    provenance: row.provenance,
    photoQuery: row.photo_query || null,
    sceneType: row.scene_type || null,
  };
}
