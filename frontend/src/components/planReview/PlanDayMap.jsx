import { useEffect, useMemo, useState } from 'react';
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import { applyCoincidentOffsets } from '../map/TripMap.jsx';
import { buildStopIcon } from '../map/StopMarker.jsx';

// The pins of one day, fitted as they arrive. Coincident ones are fanned out as on the trip's map (Plan 27 W3).
function Pins({ places }) {
  const map = useMap();
  const [zoom, setZoom] = useState(() => map.getZoom());
  useMapEvents({ zoomend: () => setZoom(map.getZoom()) });

  const fitKey = places.map((p) => `${p.ref}:${p.lat}:${p.lng}`).join('|');
  useEffect(() => {
    map.invalidateSize({ animate: false });
    map.fitBounds(places.map((p) => [p.lat, p.lng]), { padding: [22, 22], maxZoom: 15, animate: false });
  }, [map, fitKey]);

  const shown = useMemo(() => {
    const stops = places.map((p) => ({ ...p, displayLat: p.lat, displayLng: p.lng }));
    // Before the first fit the map has no zoom to measure pixels in.
    if (zoom === undefined) return stops;
    return applyCoincidentOffsets(stops, (latlng) => map.latLngToLayerPoint(latlng), (point) => map.layerPointToLatLng(point));
  }, [fitKey, map, zoom]);

  return shown.map((p) => (
    <Marker
      key={p.ref}
      position={[p.displayLat, p.displayLng]}
      icon={buildStopIcon({ routeNumber: p.number })}
      interactive={false}
      keyboard={false}
    />
  ));
}

// D-47-16 (Plan 47): a still picture of one day. It is read, not used: nothing on it pans or zooms.
export default function PlanDayMap({ config, places }) {
  return (
    <MapContainer
      center={[places[0].lat, places[0].lng]}
      zoom={13}
      style={{ width: '100%', height: '100%' }}
      zoomControl={false}
      dragging={false}
      touchZoom={false}
      scrollWheelZoom={false}
      doubleClickZoom={false}
      boxZoom={false}
      keyboard={false}
      zoomAnimation={false}
    >
      <TileLayer url={config.tileUrl} subdomains={config.tileSubdomains} attribution={config.tileAttribution} />
      <Pins places={places} />
    </MapContainer>
  );
}
