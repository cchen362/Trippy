// The stop made from a place card: the one builder, so every "add" sends the same fields.
export function stopFromPlace(place, { city, country }) {
  const locationAliases = [place.localName, ...(Array.isArray(place.aliases) ? place.aliases : [])].filter(Boolean);
  const isVerifiedWithCoordinates = place.provenance === 'verified'
    && Number.isFinite(place.lat) && Number.isFinite(place.lng);

  if (isVerifiedWithCoordinates) {
    // Trusted fast path (Wave 4 §4.4): sent pinned, the same shape a resolved
    // Google Places pick uses, skipping a redundant server-side geocode for a
    // place the verification pipeline already confirmed real coordinates for.
    return {
      title: place.name,
      type: 'experience',
      note: place.description,
      lat: place.lat,
      lng: place.lng,
      coordinateSystem: 'wgs84',
      coordinateSource: 'places',
      locationStatus: 'resolved',
      providerId: place.placeRef,
      locationQuery: place.name,
      locationCity: city,
      locationCountry: country,
      localName: place.localName,
      locationAliases,
      duration: place.estimatedDuration,
      source: 'discovery',
      provenance: place.provenance,
      photoQuery: place.photoQuery,
      sceneType: place.sceneType,
    };
  }

  return {
    title: place.name,
    type: 'experience',
    note: place.description,
    locationQuery: place.name,
    locationCity: city,
    locationCountry: country,
    localName: place.localName,
    locationAliases,
    duration: place.estimatedDuration,
    source: 'discovery',
    provenance: place.provenance,
    photoQuery: place.photoQuery,
    sceneType: place.sceneType,
  };
}
