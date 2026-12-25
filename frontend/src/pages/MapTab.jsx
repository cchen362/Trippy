import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTripContext } from './TripPage.jsx';
import { useMapData } from '../hooks/useMapData.js';
import DayTabs from '../components/timeline/DayTabs.jsx';
import MapSequencePanel from '../components/map/MapSequencePanel.jsx';
import TripMap from '../components/map/TripMap.jsx';
import { bookingsApi } from '../services/bookingsApi.js';
import { dayDisplayLabel } from '../utils/dayGeo.js';

// The map fills the screen from where it starts to the bottom nav. Where it starts is measured, because
// the header grows with a long trip title: a guessed height put the pin panel's buttons under the nav.
function mapHeight(top) {
  return `calc(100dvh - ${top}px - var(--nav-height) - var(--nav-bottom-inset))`;
}

const chipBaseStyle = {
  borderRadius: 999,
  padding: '8px 12px',
  fontFamily: "'DM Mono', monospace",
  fontSize: 10,
  letterSpacing: '0.16em',
  textTransform: 'uppercase',
  cursor: 'pointer',
  whiteSpace: 'nowrap',
};

export default function MapTab() {
  const { trip, days, bookings, activeDayId, setActiveDayId, stopActions, reportError, setCopilotButtonHidden } = useTripContext();
  const { updateStop, saving } = stopActions;
  const [focusedSegmentId, setFocusedSegmentId] = useState('all');
  const [correctionStop, setCorrectionStop] = useState(null);
  const [correctionCenter, setCorrectionCenter] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState(null);
  const [sessionToken, setSessionToken] = useState(null);
  const mapBoxRef = useRef(null);
  const [mapTop, setMapTop] = useState(156);

  useLayoutEffect(() => {
    const measure = () => setMapTop(Math.round(mapBoxRef.current.getBoundingClientRect().top + window.scrollY));
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    // The page's own size changes when anything above the map does (the header, an error banner).
    const observer = new ResizeObserver(measure);
    observer.observe(document.body);
    return () => observer.disconnect();
  }, []);

  // The co-pilot button would sit on the pin panel's "Set here", as it would on a sheet's footer (D-40-37).
  const movingPin = Boolean(correctionStop);
  useEffect(() => {
    setCopilotButtonHidden(movingPin);
    return () => setCopilotButtonHidden(false);
  }, [movingPin, setCopilotButtonHidden]);

  const activeDay = days.find((day) => day.id === activeDayId);
  const nearCity = dayDisplayLabel(activeDay) || '';
  const mapRefreshKey = JSON.stringify([
    ...days.map((day) => ({
      id: day.id,
      stops: (day.stops || []).map((stop) => [
        stop.id,
        stop.time,
        stop.sortOrder,
        stop.lat,
        stop.lng,
        stop.locationStatus,
        stop.coordinateSystem,
      ]),
    })),
    ...(bookings || []).map((booking) => ({
      id: booking.id,
      type: booking.type,
      startDatetime: booking.startDatetime,
      destination: booking.destination,
      detailsJson: booking.detailsJson,
    })),
  ]);
  const { mapConfig, mapConfigByDay, segments, stops: mapStops, loading: configLoading, error: mapError } = useMapData(trip?.id, mapRefreshKey);
  const activeMapConfig = mapConfigByDay[activeDayId] ?? mapConfig;

  const stops = mapStops.filter((stop) => stop.dayId === activeDayId);
  const activeSegments = useMemo(
    () => segments.filter((segment) => segment.dayId === activeDayId),
    [segments, activeDayId],
  );
  const pinnedStops = stops.filter((stop) => stop.canRenderMarker);

  useEffect(() => {
    setFocusedSegmentId('all');
    setCorrectionStop(null);
    setCorrectionCenter(null);
    setSearchQuery('');
    setSearchResults([]);
    setSearchError(null);
    setSessionToken(null);
  }, [activeDayId]);

  const startCorrection = (stop) => {
    setCorrectionStop(stop);
    setCorrectionCenter(
      Number.isFinite(Number(stop.displayLat)) && Number.isFinite(Number(stop.displayLng))
        ? { lat: Number(stop.displayLat), lng: Number(stop.displayLng) }
        : null,
    );
    setSearchQuery(stop.title || '');
    setSearchResults([]);
    setSearchError(null);
    setSessionToken(null);
  };

  const cancelCorrection = () => {
    setCorrectionStop(null);
    setCorrectionCenter(null);
    setSearchQuery('');
    setSearchResults([]);
    setSearchError(null);
    setSessionToken(null);
  };

  const saveCorrection = async () => {
    if (!correctionStop || !correctionCenter || !mapConfig) return;
    try {
      await updateStop(correctionStop.id, {
        lat: correctionCenter.lat,
        lng: correctionCenter.lng,
        coordinateSystem: activeMapConfig.coordinateSystem || 'wgs84',
        coordinateSource: 'user_pin',
        locationStatus: 'user_confirmed',
        locationConfidence: 1,
      });
      cancelCorrection();
    } catch (err) {
      reportError?.(err, 'Could not save that pin location.');
    }
  };

  const handleSearchChange = (event) => {
    const value = event.target.value;
    setSearchQuery(value);
    setSearchError(null);
    if (!sessionToken) setSessionToken(crypto.randomUUID());
  };

  useEffect(() => {
    if (!correctionStop || searchQuery.trim().length < 3) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const response = await bookingsApi.lookupPlaces(searchQuery, sessionToken, nearCity);
        setSearchResults(response.suggestions || []);
      } catch {
        setSearchResults([]);
      } finally {
        setSearching(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery, correctionStop, sessionToken, nearCity]);

  const handlePickResult = async (result) => {
    if (!correctionStop) return;
    setSearchError(null);
    setSearching(true);
    try {
      const response = await bookingsApi.lookupHotelDetails(result.placeId, sessionToken);
      setSessionToken(null);
      const place = response?.place;
      if (place && Number.isFinite(place.lat) && Number.isFinite(place.lng)) {
        await updateStop(correctionStop.id, {
          lat: place.lat,
          lng: place.lng,
          coordinateSystem: 'wgs84',
          coordinateSource: 'places',
          locationStatus: 'resolved',
          locationConfidence: 0.95,
          providerId: `google:${place.placeId || result.placeId}`,
          resolvedName: place.name || result.mainText || result.text,
          resolvedAddress: place.address || '',
          countryCode: place.countryCode || null,
        });
        cancelCorrection();
      } else {
        setSearchError('No coordinates found for that place. Try another result or pan the map.');
      }
    } catch {
      setSearchError('Could not look up that place. Try another result or pan the map.');
    } finally {
      setSearching(false);
    }
  };

  const chipStyle = (active) => ({
    ...chipBaseStyle,
    color: active ? 'var(--ink-deep)' : 'var(--cream-dim)',
    background: active ? 'var(--gold)' : 'var(--obsidian-surface)',
    border: active ? '1px solid rgba(13,11,9,0.6)' : '1px solid var(--obsidian-border)',
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', background: 'var(--ink-deep)' }}>
      <DayTabs days={days} activeDayId={activeDayId} onSelect={setActiveDayId} />
      {/* isolation contains Leaflet's internal z-indexes (panes 200-700, controls 1000)
          so they can't stack above app chrome like the co-pilot FAB/panel. */}
      <div ref={mapBoxRef} style={{ position: 'relative', height: mapHeight(mapTop), minHeight: 300, isolation: 'isolate' }}>
        {configLoading && (
          <div style={{
            position: 'absolute', inset: 0, display: 'flex', alignItems: 'center',
            justifyContent: 'center', background: 'var(--ink-deep)',
            color: 'var(--cream-dim)', fontFamily: "'DM Mono', monospace", fontSize: 12, zIndex: 10
          }}>
            Loading map...
          </div>
        )}
        {mapError && (
          <div style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'var(--ink-deep)',
            color: '#e05a5a',
            fontFamily: "'DM Mono', monospace",
            fontSize: 12,
            letterSpacing: '0.12em',
            textTransform: 'uppercase',
            textAlign: 'center',
            padding: 24,
            zIndex: 10,
          }}>
            Map data failed to load: {mapError.message}
          </div>
        )}
        {mapConfig && (
          <TripMap
            stops={stops}
            mapConfig={activeMapConfig}
            focusedSegmentId={focusedSegmentId}
            correctionStop={correctionStop}
            onMapCenterChange={setCorrectionCenter}
            onCorrectionPanStart={() => setSearchResults([])}
            onStartCorrection={startCorrection}
          />
        )}
        {correctionStop && (
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              left: '50%',
              top: '50%',
              transform: 'translate(-50%, -100%)',
              zIndex: 925,
              pointerEvents: 'none',
              display: 'grid',
              justifyItems: 'center',
            }}
          >
            <div style={{
              width: 34,
              height: 34,
              borderRadius: '50% 50% 50% 0',
              transform: 'rotate(-45deg)',
              background: 'var(--gold)',
              border: '2px solid #0d0b09',
              boxShadow: '0 12px 28px rgba(0,0,0,0.42)',
            }}>
              <div style={{
                width: 12,
                height: 12,
                borderRadius: '50%',
                background: '#0d0b09',
                margin: 9,
              }} />
            </div>
            <div style={{
              width: 42,
              height: 12,
              marginTop: -1,
              borderRadius: '50%',
              background: 'rgba(13,11,9,0.32)',
              filter: 'blur(2px)',
            }} />
          </div>
        )}
        {!configLoading && mapConfig && activeSegments.length > 0 && (
          <div
            style={{
              position: 'absolute',
              // Starts to the right of Leaflet's zoom buttons, which share this corner.
              left: 56,
              top: 12,
              zIndex: 920,
              display: 'flex',
              gap: 8,
              maxWidth: 'calc(100% - 68px)',
              maxHeight: 40,
              overflowX: 'auto',
              overflowY: 'hidden',
              paddingBottom: 2,
            }}
          >
            <button
              type="button"
              onClick={() => setFocusedSegmentId('all')}
              style={chipStyle(focusedSegmentId === 'all')}
            >
              Full day
            </button>
            {activeSegments.map((segment) => (
              <button
                key={segment.id}
                type="button"
                onClick={() => setFocusedSegmentId(segment.id)}
                style={chipStyle(focusedSegmentId === segment.id)}
              >
                {segment.label}
              </button>
            ))}
          </div>
        )}
        {!configLoading && mapConfig && !correctionStop && (
          <MapSequencePanel
            stops={stops}
            focusedSegmentId={focusedSegmentId}
            onPlaceStop={startCorrection}
          />
        )}
        {correctionStop && (
          <div
            style={{
              position: 'absolute',
              left: 12,
              right: 12,
              // Clears the map's credit line along the bottom edge.
              bottom: 26,
              zIndex: 930,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              padding: 12,
              border: '1px solid var(--obsidian-border)',
              borderRadius: 8,
              background: 'var(--obsidian-surface)',
              boxShadow: 'var(--shadow-deep)',
            }}
          >
            <div style={{ minWidth: 0 }}>
              <p style={{
                margin: 0,
                color: 'var(--gold)',
                fontFamily: "'DM Mono', monospace",
                fontSize: 10,
                letterSpacing: '0.18em',
                textTransform: 'uppercase',
              }}>
                Set pin location
              </p>
              <p style={{
                margin: '3px 0 0',
                color: 'var(--cream)',
                fontFamily: "'Playfair Display', serif",
                fontSize: 16,
                fontStyle: 'italic',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}>
                {correctionStop.title}
              </p>
            </div>

            <div>
              <p style={{
                margin: '0 0 4px',
                color: 'rgba(240,234,216,0.45)',
                fontFamily: "'DM Mono', monospace",
                fontSize: 9,
                letterSpacing: '0.14em',
                textTransform: 'uppercase',
              }}>
                Search for the place{nearCity ? ` in ${nearCity}` : ''}
              </p>
              <input
                type="text"
                value={searchQuery}
                onChange={handleSearchChange}
                placeholder="Search by name..."
                autoComplete="off"
                className="field-well"
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  padding: '6px 10px',
                  borderRadius: 6,
                  color: 'var(--cream)',
                  fontFamily: "'DM Mono', monospace",
                  fontSize: 16,
                }}
              />
              {searching && (
                <p style={{
                  margin: '4px 0 0',
                  color: 'rgba(240,234,216,0.4)',
                  fontFamily: "'DM Mono', monospace",
                  fontSize: 9,
                  letterSpacing: '0.12em',
                  textTransform: 'uppercase',
                }}>
                  Searching...
                </p>
              )}
              {searchError && (
                <p style={{
                  margin: '4px 0 0',
                  color: '#e08a3a',
                  fontFamily: "'DM Mono', monospace",
                  fontSize: 9,
                  letterSpacing: '0.04em',
                }}>
                  {searchError}
                </p>
              )}
              {searchResults.length > 0 && (
                <div
                  style={{
                    marginTop: 6,
                    maxHeight: 180,
                    overflowY: 'auto',
                    border: '1px solid var(--obsidian-border)',
                    borderRadius: 6,
                  }}
                >
                  {searchResults.slice(0, 6).map((result) => (
                    <button
                      key={result.placeId || `${result.text}`}
                      type="button"
                      onClick={() => handlePickResult(result)}
                      disabled={searching}
                      style={{
                        display: 'block',
                        width: '100%',
                        textAlign: 'left',
                        padding: '10px 12px',
                        background: 'transparent',
                        border: 'none',
                        borderBottom: '1px solid var(--obsidian-divider)',
                        cursor: searching ? 'wait' : 'pointer',
                        opacity: searching ? 0.6 : 1,
                      }}
                    >
                      <span style={{
                        display: 'block',
                        fontFamily: "'DM Mono', monospace",
                        fontSize: 11,
                        letterSpacing: '0.04em',
                        color: 'var(--cream)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}>
                        {result.mainText || result.text}
                      </span>
                      {result.secondaryText && (
                        <span style={{
                          display: 'block',
                          marginTop: 2,
                          fontFamily: "'DM Mono', monospace",
                          fontSize: 9,
                          letterSpacing: '0.04em',
                          color: 'rgba(240,234,216,0.45)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}>
                          {result.secondaryText}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <p style={{
                margin: 0,
                color: 'rgba(240,234,216,0.4)',
                fontFamily: "'DM Mono', monospace",
                fontSize: 9,
                letterSpacing: '0.1em',
                textTransform: 'uppercase',
              }}>
                Or pan map, set manually
              </p>
              <div style={{ display: 'flex', gap: 8, flexShrink: 0, marginLeft: 'auto' }}>
                <button
                  type="button"
                  onClick={cancelCorrection}
                  style={{
                    ...chipBaseStyle,
                    color: 'rgba(240,234,216,0.62)',
                    background: 'transparent',
                    border: '1px solid rgba(240,234,216,0.18)',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={saveCorrection}
                  disabled={saving || !correctionCenter}
                  style={{
                    ...chipBaseStyle,
                    color: 'var(--ink-deep)',
                    background: 'var(--gold)',
                    border: '1px solid rgba(13,11,9,0.6)',
                    opacity: saving || !correctionCenter ? 0.55 : 1,
                  }}
                >
                  Set here
                </button>
              </div>
            </div>
          </div>
        )}
        {!configLoading && mapConfig && pinnedStops.length === 0 && stops.length === 0 && !correctionStop && (
          <div style={{
            position: 'absolute', inset: 0, display: 'flex', alignItems: 'center',
            justifyContent: 'center', pointerEvents: 'none', zIndex: 1000
          }}>
            <div style={{
              background: 'var(--obsidian-surface)', borderRadius: 8,
              padding: '16px 24px', border: '1px solid var(--obsidian-border)',
              fontFamily: "'DM Mono', monospace", fontSize: 12,
              color: 'var(--cream-dim)', textAlign: 'center'
            }}>
              No pinned stops for this day
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
