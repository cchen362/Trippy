import { useState, useEffect } from 'react';
import { mapApi } from '../services/mapApi.js';

// The trip's map provider and each day's, from /map-config: the read the service worker caches for offline use
// (vite.config.js), so a screen that only needs the provider for its Navigate links keeps them with no signal.
export function useMapConfig(tripId) {
  const [mapConfig, setMapConfig] = useState(null);
  const [mapConfigByDay, setMapConfigByDay] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!tripId) { setLoading(false); return; }
    setLoading(true);
    mapApi.config(tripId)
      .then(data => { setMapConfig(data.mapConfig); setMapConfigByDay(data.mapConfigByDay || {}); setLoading(false); })
      .catch(err => { console.error('Could not load the map config', err); setError(err); setLoading(false); });
  }, [tripId]);

  return { mapConfig, mapConfigByDay, loading, error };
}
