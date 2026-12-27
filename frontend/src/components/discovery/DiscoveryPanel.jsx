import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence, MotionConfig } from 'framer-motion';
import { Bookmark, Search, Sparkles, X } from 'lucide-react';
import SuggestionCard from './SuggestionCard.jsx';
import SuggestionGrid from './SuggestionGrid.jsx';
import SavedPlaces from './SavedPlaces.jsx';
import { suggestionDetailKey } from './suggestionDetailKey.js';
import DayPicker from './DayPicker.jsx';
import AiResumeButton from '../ai/AiResumeButton.jsx';
import { useAiStatus } from '../../context/AiStatusContext.jsx';
import { aiPausedLine } from '../../utils/aiStatusText.js';
import { bookingsApi } from '../../services/bookingsApi.js';
import { discoveryApi } from '../../services/discoveryApi.js';
import { canonicalGeoKey } from '../../utils/geoIdentity.js';
import { discoveryCountryForDay } from '../../utils/dayGeo.js';
import { normalizeName } from '../../utils/placeNames.js';
import { CATEGORY_LABELS } from '../../utils/discoveryCategories.js';
import { daysHoldingPlace } from '../../utils/placeInTrip.js';
import { stopFromPlace } from '../../utils/stopFromPlace.js';
import { SAVED_TAB_KEY, savedLook, saversLabel, stopFromSave } from '../../utils/savedPlaces.js';
import { friendlyError } from '../../utils/apiError.js';

const TAG_TO_CATEGORY = {
  'food & drink': 'food',
  'nature': 'nature',
  'culture': 'culture',
  'nightlife': 'nightlife',
  'architecture': 'architecture',
  'wellness': 'wellness',
  'history': 'culture',
  'art': 'culture',
  'markets': 'hidden_gems',
  'shopping': 'hidden_gems',
  'adventure': 'nature',
  'off the beaten path': 'hidden_gems',
};

const MORE_TAB_KEY = '_more';
const TAB_LABELS = { ...CATEGORY_LABELS, [MORE_TAB_KEY]: 'More' };

// Builds the reachable tab list plus, separately, the set of categories that
// only surface under the terminal "More" tab (Wave 4 §4.2/Q3-04). Every
// category actually present in partialResults ends up reachable through
// exactly one of: a named tab, or "More" — so a hero count derived by
// summing across `tabs` (with moreCategories folded in for the "_more" key)
// is correct by construction rather than by coincidence.
function buildTabs(interestTags, partialResults) {
  const categories = ['essentials'];
  const seen = new Set(['essentials']);
  for (const tag of (interestTags ?? [])) {
    const cat = TAG_TO_CATEGORY[tag.toLowerCase()];
    if (cat && !seen.has(cat)) {
      categories.push(cat);
      seen.add(cat);
    }
  }
  if (categories.length === 1) {
    for (const cat of Object.keys(CATEGORY_LABELS)) {
      if (!seen.has(cat)) {
        categories.push(cat);
        seen.add(cat);
      }
    }
  }

  const moreCategories = Object.keys(partialResults ?? {}).filter((cat) => !seen.has(cat));
  if (moreCategories.length > 0) {
    categories.push(MORE_TAB_KEY);
  }

  return { tabs: categories, moreCategories };
}

// Returns the list of underlying result categories a tab key actually
// covers — a single category for a normal tab, or every "More"-only
// category for the terminal tab. Used to derive counts/loaded-state/items
// for both kinds of tab from one code path.
function categoriesForTabKey(key, moreCategories) {
  return key === MORE_TAB_KEY ? moreCategories : [key];
}

function pickSurprise(partialResults, days) {
  const pool = Object.values(partialResults).flat().filter(
    (s) => s?.name && daysHoldingPlace(days, s.name).length === 0,
  );
  if (pool.length === 0) return null;
  return pool[Math.floor(Math.random() * pool.length)];
}

// Matches a loaded suggestion against a search query across name, localName,
// aliases, and description — case-insensitive substring match.
function suggestionMatchesQuery(suggestion, query) {
  const q = query.trim().toLowerCase();
  if (!q) return false;
  const haystacks = [
    suggestion?.name,
    suggestion?.localName,
    ...(Array.isArray(suggestion?.aliases) ? suggestion.aliases : []),
    suggestion?.description,
  ];
  return haystacks.some((h) => typeof h === 'string' && h.toLowerCase().includes(q));
}

// D-35-2 (Plan 35 W2): a cold wait is always explained, never a bare skeleton.
// Mirrors DISCOVERY_CATEGORIES in backend/src/services/claude.js (prompt order).
const DISCOVERY_ORDER = ['essentials', 'culture', 'food', 'nature', 'nightlife', 'hidden_gems', 'architecture', 'wellness'];
const SLOW_CURATION_MS = 60000;

// D-35-2 (Plan 35 W2): the curation manifest, eight fixed rows that fill in as categories land.
function CurationManifest({ city, progress, startedAt, completedCategories, partialResults, tabs, onSelect }) {
  const [, tick] = useState(0);
  const categoriesDone = progress?.categoriesDone ?? 0;
  const elapsed = startedAt ? Date.now() - startedAt : 0;
  const slow = startedAt != null && elapsed >= SLOW_CURATION_MS && categoriesDone === 0;

  useEffect(() => {
    if (!startedAt || categoriesDone > 0 || slow) return undefined;
    const timer = setTimeout(() => tick((n) => n + 1), Math.max(0, SLOW_CURATION_MS - (Date.now() - startedAt)));
    return () => clearTimeout(timer);
  }, [startedAt, categoriesDone, slow]);

  let sentence = '';
  if (slow) sentence = 'Still curating. Larger cities take longer.';
  else if (progress?.first) sentence = `First look at ${city}. Trippy is curating eight categories; Essentials lands first.`;

  const writingIndex = progress?.writing ? DISCOVERY_ORDER.indexOf(progress.writing) : -1;

  return (
    <div className="discovery-manifest">
      <p className="discovery-manifest-sentence">{sentence}</p>
      <div className="discovery-manifest-status" aria-live="polite">
        {`Curating · ${categoriesDone} of 8`}
      </div>
      <div className="discovery-manifest-rows">
        {DISCOVERY_ORDER.map((cat, index) => {
          const count = partialResults[cat]?.length ?? 0;
          const landed = completedCategories.has(cat) && count > 0;
          const writing = !landed && cat === progress?.writing;
          const passed = !landed && !writing && (
            completedCategories.has(cat) || (progress != null && (writingIndex === -1 || index < writingIndex))
          );
          if (landed) {
            return (
              <button
                key={cat}
                type="button"
                className="discovery-manifest-row discovery-manifest-row--landed"
                onClick={() => onSelect(tabs.includes(cat) ? cat : MORE_TAB_KEY)}
              >
                <span className="discovery-manifest-label">{CATEGORY_LABELS[cat]}</span>
                <span className="discovery-manifest-state">{count === 1 ? '1 place' : `${count} places`}</span>
              </button>
            );
          }
          return (
            <div
              key={cat}
              className={`discovery-manifest-row ${writing ? 'discovery-manifest-row--writing' : passed ? 'discovery-manifest-row--passed' : 'discovery-manifest-row--queued'}`}
            >
              <span className="discovery-manifest-label">{CATEGORY_LABELS[cat]}</span>
              <span className="discovery-manifest-state">
                {writing && (
                  <>
                    <span className="trip-live-dot" style={{ background: 'var(--gold)' }} aria-hidden="true" />
                    writing
                  </>
                )}
                {passed && '—'}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// D-43-10 (Plan 43): stands where Discovery would have asked AI for places.
function PausedNotice() {
  const { status, actionError } = useAiStatus();
  return (
    <div style={{ minHeight: 44, display: 'flex', flexWrap: 'wrap', alignItems: 'center', alignContent: 'center', justifyContent: 'center', gap: 10 }}>
      <p className="discovery-register-notice" style={{ margin: 0 }}>{actionError ?? aiPausedLine(status)}</p>
      <AiResumeButton />
    </div>
  );
}

// Compact row for a Google Places prediction under "On the map". Tapping "Add"
// opens a DayPicker; picking a day resolves place details then adds the stop.
function PlaceResultRow({ prediction, days, onAdd }) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [resolving, setResolving] = useState(false);
  const btnRef = useRef(null);

  const handlePick = async (dayId) => {
    setResolving(true);
    try {
      await onAdd(dayId, prediction);
    } catch (error) {
      console.error('[discovery] add from the map failed:', error);
    } finally {
      setResolving(false);
    }
  };

  return (
    <div className="discovery-place-row">
      <div className="discovery-place-row-text">
        <div className="discovery-place-row-name">{prediction.mainText || prediction.text}</div>
        {prediction.secondaryText && (
          <div className="discovery-place-row-address">{prediction.secondaryText}</div>
        )}
      </div>
      <div style={{ flexShrink: 0 }}>
        <button
          ref={btnRef}
          type="button"
          className="discovery-place-row-add"
          onClick={() => setPickerOpen((v) => !v)}
          disabled={resolving}
        >
          {resolving ? '...' : 'Add'}
        </button>
        {pickerOpen && (
          <DayPicker
            days={days}
            suggestion={prediction}
            onAddToDay={(dayId) => handlePick(dayId)}
            onClose={() => setPickerOpen(false)}
            anchorRef={btnRef}
          />
        )}
      </div>
    </div>
  );
}

const tabStyle = (isActive) => ({
  fontFamily: "'DM Mono', monospace",
  fontSize: 11, letterSpacing: '0.16em',
  textTransform: 'uppercase',
  color: isActive ? '#f0ebe3' : 'rgba(240,234,216,0.45)',
  background: 'none', border: 'none',
  borderBottom: isActive ? '2px solid #c9a050' : '2px solid transparent',
  padding: '16px 18px 14px',
  cursor: 'pointer', whiteSpace: 'nowrap',
  display: 'flex', alignItems: 'center', gap: 7,
});

const tabCountStyle = (isActive) => ({
  fontSize: 9,
  color: isActive ? '#c9a050' : 'rgba(201,160,80,0.35)',
  letterSpacing: '0.08em',
});

export default function DiscoveryPanel({ trip, days, activeDay, onAddStop, onClose, discovery, onOpenCopilot, saved, initialTab }) {
  // City and country must come from the SAME source. Two independent `??`
  // chains (one walking activeDay -> days[0] -> trip.destinations, the other
  // walking the equivalent country fallbacks) can pair one day's city with a
  // DIFFERENT day's country — which is F-26-10's defect at panel scope — and,
  // worse, would let a country discoveryCountryForDay just rejected fall
  // through to a coarser guess that is usually the very country that was
  // rejected (a 冲绳 day's country falling through to the Shanghai day, or
  // further to the trip's own 'CN'). Resolving the source day ONCE and
  // reading both fields off it means a rejected country stays rejected
  // instead of being re-guessed from a different geography source.
  const geoDay = (activeDay?.resolvedCity ?? activeDay?.city)
    ? activeDay
    : ((days[0]?.resolvedCity ?? days[0]?.city) ? days[0] : null);
  const defaultDestination = geoDay
    ? (geoDay.resolvedCity ?? geoDay.city)
    : (trip.destinations?.[0] ?? '');
  // trip.destinationCountries is trip-level, not day-derived, and stays as a
  // plain fallback only when there's no geo day at all to derive from.
  const defaultCountry = geoDay
    ? discoveryCountryForDay(geoDay)
    : (trip.destinationCountries?.[0] ?? null);

  // `destination` is the live input draft (updates every keystroke).
  // `committedDestination` is the lookup/search key — it only changes when the
  // user explicitly commits (submit, or the default recomputes on open/day change).
  // Keeping these separate means typing never blanks the results view mid-keystroke,
  // since `getDestination(partialText)` would otherwise look up an empty cache entry.
  // `committedCountry` follows the same rule and pairs with it (Wave 4 §4.1) — the
  // manual "Go" search box has no country field, so a manually committed search
  // always clears it (free-text search shouldn't force a country match).
  const [destination, setDestination] = useState(defaultDestination);
  const [committedDestination, setCommittedDestination] = useState(defaultDestination);
  const [committedCountry, setCommittedCountry] = useState(defaultCountry);
  const [destinationEditing, setDestinationEditing] = useState(!defaultDestination);
  const [surprisePick, setSurprisePick] = useState(null);
  const [reportedIds, setReportedIds] = useState(() => new Set());
  const [selectedDetailKey, setSelectedDetailKey] = useState(null);

  // Country confirmation state (Plan 26 W4.5, F-26-26). `countryOptions` is
  // `null` until fetched — fetched lazily, only once the confirmation block
  // actually needs to render, since most sessions never hit an
  // unknown-country destination and shouldn't pay for the lookup on mount.
  const [countryOptions, setCountryOptions] = useState(null);
  const [countriesFetchError, setCountriesFetchError] = useState(null);
  const [selectedCountryCode, setSelectedCountryCode] = useState('');

  // Search-inside-Discover state
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileSearchExpanded, setMobileSearchExpanded] = useState(false);
  const [placePredictions, setPlacePredictions] = useState([]);
  const [placeSearching, setPlaceSearching] = useState(false);
  const destinationInputRef = useRef(null);
  const sessionTokenRef = useRef(null);
  const resultsScrollerRef = useRef(null);
  const changeButtonRef = useRef(null);
  const pendingChangeFocusRef = useRef(false);

  const { off } = useAiStatus();
  const { discover, showMore, getDestination } = discovery;
  const { partialResults: rawPartialResults, completedCategories, loading, error, notice, progress, startedAt } = getDestination(committedDestination, committedCountry);

  // Reported places are filtered out at render time rather than mutated into
  // the shared useDiscovery cache — the cache is keyed per-destination and
  // shared across every consumer of that hook instance, while "reported" is
  // this panel session's local view of what to keep showing.
  const partialResults = reportedIds.size === 0
    ? rawPartialResults
    : Object.fromEntries(
        Object.entries(rawPartialResults).map(([cat, items]) => [cat, items.filter((it) => !reportedIds.has(it.id))]),
      );

  const { tabs, moreCategories } = buildTabs(trip.interestTags, partialResults);
  const [activeCategory, setActiveCategory] = useState(initialTab === SAVED_TAB_KEY ? SAVED_TAB_KEY : tabs[0]);

  // A failed save or add is told by this panel, which hides the page banner (Plan 21 contract).
  const [panelNotice, setPanelNotice] = useState(null);

  const { openCity, closeCity } = saved;
  const savedCityId = JSON.stringify([committedDestination, committedCountry]);
  const [savedLoad, setSavedLoad] = useState(null);
  const currentLoad = savedLoad?.cityId === savedCityId ? savedLoad : null;
  const savedStatus = currentLoad?.status ?? 'loading';
  const savedEntries = saved.forCity(committedDestination, committedCountry);

  // D-44-11 (Plan 44): the Saved tab asks for whatever city is on screen.
  useEffect(() => {
    let stale = false;
    setPanelNotice(null);
    setSavedLoad(null);
    openCity(committedDestination, committedCountry).then(
      () => {
        if (!stale) setSavedLoad({ cityId: savedCityId, status: 'ready' });
      },
      (err) => {
        console.error('[DiscoveryPanel] failed to load saved places', err);
        if (!stale) setSavedLoad({ cityId: savedCityId, status: 'failed', error: err });
      },
    );
    return () => { stale = true; };
  }, [committedDestination, committedCountry, savedCityId, openCity]);

  useEffect(() => () => closeCity(), [closeCity]);

  const handleReportPlace = async (placeId) => {
    await discoveryApi.reportPlace(placeId, trip.id);
    setReportedIds((prev) => new Set(prev).add(placeId));
    setSelectedDetailKey((selected) => selected === `id:${placeId}` ? null : selected);
    try {
      await saved.refresh();
    } catch (err) {
      // The report itself went through, so this must not read as a failed report.
      console.error('[DiscoveryPanel] failed to reload saved places after a report', err);
    }
  };

  const markFor = (item) => {
    // A saved card may be drawn from its last known version, which the store must not override.
    const entry = item.save ?? saved.entryOf(item.id);
    const pending = saved.pendingOf(item);
    const look = savedLook(entry, pending);
    const others = saversLabel(entry?.savedBy.filter((saver) => !saver.isYou));
    // A place that has left the catalogue (no id) can be removed but not saved.
    const disabled = item.id == null && look !== 'mine';

    let label;
    if (look === 'mine') label = 'Saved by you. Remove';
    else if (look === 'others') label = disabled ? `Saved by ${others}` : `Saved by ${others}. Save it too`;
    else label = disabled ? 'No longer saved' : 'Save for this trip';

    const onToggle = async () => {
      if (pending) return;
      setPanelNotice(null);
      try {
        if (look === 'mine') await saved.unsave(entry);
        else await saved.save(item);
      } catch (err) {
        console.error('[DiscoveryPanel] failed to change a save', err);
        setPanelNotice(friendlyError(err, null, look === 'mine' ? 'Could not remove that save.' : 'Could not save that place.'));
      }
    };

    return { look, label, disabled, onToggle, savers: saversLabel(entry?.savedBy) };
  };

  // Country confirmation (Plan 26 W4.5, F-26-26). Every time a fresh
  // country_required decline arrives (a new destination, or a re-decline),
  // reset the select's default to whatever the server suggested — a stale
  // pick from a previous decline must not silently carry over.
  useEffect(() => {
    if (notice?.code !== 'country_required') return;
    setSelectedCountryCode(notice.suggestedCountryCode ?? '');
  }, [notice?.code, notice?.destination, notice?.suggestedCountryCode]);

  // Lazy country-list fetch: only fires the first time a country_required
  // decline is seen in this panel session, not on mount — most sessions never
  // hit an unknown-country destination. `countryOptions !== null` (fetched)
  // or a prior fetch failure both short-circuit repeat requests.
  useEffect(() => {
    if (notice?.code !== 'country_required') return;
    if (countryOptions !== null || countriesFetchError) return;
    let cancelled = false;
    bookingsApi.lookupCountries()
      .then((res) => {
        if (!cancelled) setCountryOptions(res?.countries ?? []);
      })
      .catch((err) => {
        console.error('[DiscoveryPanel] failed to load country list', err);
        if (!cancelled) setCountriesFetchError(err);
      });
    return () => { cancelled = true; };
  }, [notice?.code, countryOptions, countriesFetchError]);

  const handleConfirmCountry = () => {
    if (!selectedCountryCode) return;
    // getDestination() reads results via (committedDestination, committedCountry)
    // together — if notice.destination ever differs from committedDestination,
    // discover() must stream results in under the SAME key the panel reads,
    // or the confirmed catalogue arrives invisibly. Compute it once and use
    // it for both the state update and the discover() call.
    const confirmedDestination = notice?.destination ?? committedDestination.trim();
    setCommittedDestination(confirmedDestination);
    setCommittedCountry(selectedCountryCode);
    discover(confirmedDestination, selectedCountryCode);
  };

  // Recompute the default destination whenever the active day changes (the
  // panel itself is only ever mounted while open, so mounting already covers
  // "the panel opens") so a stale default from a previous day never lingers,
  // and kick off discovery for it.
  useEffect(() => {
    if (!defaultDestination) return;
    setDestination(defaultDestination);
    setCommittedDestination(defaultDestination);
    setCommittedCountry(defaultCountry);
    setDestinationEditing(false);
    discover(defaultDestination, defaultCountry);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultDestination, defaultCountry]);

  useEffect(() => {
    if (destinationEditing) destinationInputRef.current?.focus();
  }, [destinationEditing]);

  useEffect(() => {
    if (!destinationEditing && pendingChangeFocusRef.current) {
      pendingChangeFocusRef.current = false;
      changeButtonRef.current?.focus();
    }
  }, [destinationEditing]);

  // A city refused while AI was off loads once it is back; a no-op when results exist.
  const wasOffRef = useRef(off);
  useEffect(() => {
    const resumed = wasOffRef.current && !off;
    wasOffRef.current = off;
    if (resumed && committedDestination.trim()) discover(committedDestination.trim(), committedCountry);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [off]);

  const surprisePendingRef = useRef(false);
  useEffect(() => {
    if (surprisePendingRef.current && Object.keys(partialResults).length > 0 && !loading) {
      surprisePendingRef.current = false;
      setSurprisePick(pickSurprise(partialResults, days));
    }
  }, [partialResults, loading]);

  // Debounced Google Places lookup while searching, so "I heard about this place
  // but it's not in Discover" always has a real-world escape hatch.
  useEffect(() => {
    if (searchQuery.trim().length < 3) {
      setPlacePredictions([]);
      return;
    }
    if (!sessionTokenRef.current) sessionTokenRef.current = crypto.randomUUID();
    const timer = setTimeout(async () => {
      setPlaceSearching(true);
      try {
        const response = await bookingsApi.lookupPlaces(searchQuery.trim(), sessionTokenRef.current, committedDestination.trim());
        setPlacePredictions(response?.suggestions ?? []);
      } catch {
        setPlacePredictions([]);
      } finally {
        setPlaceSearching(false);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [searchQuery, committedDestination]);

  // Manual "Go" search is free-text: it has no country field, so it always
  // clears the committed country rather than reusing whatever the active
  // day happened to have — forcing a country match onto a typed destination
  // the user may be deliberately searching outside the trip's own geography
  // would be dishonest (Wave 4 §4.1).
  const handleDiscover = () => {
    if (destination.trim()) {
      setCommittedDestination(destination.trim());
      setCommittedCountry(null);
      discover(destination.trim(), null);
      setActiveCategory(tabs[0]);
      setPanelNotice(null);
      setDestinationEditing(false);
    }
  };

  // Discards the in-progress destination draft and returns to the committed
  // header without touching committedDestination/committedCountry or firing
  // a new lookup — results are keyed on committedDestination, so they stay
  // intact automatically. Only meaningful when there's a committed
  // destination to return to (the initial no-destination state has no
  // committed header, so there's nothing to cancel back to).
  const handleCancelEdit = () => {
    if (!committedDestination.trim()) return;
    setDestination(committedDestination);
    setDestinationEditing(false);
    pendingChangeFocusRef.current = true;
  };

  const handleCategorySelect = (key) => {
    setSelectedDetailKey(null);
    setPanelNotice(null);
    setActiveCategory(key);
    const scroller = resultsScrollerRef.current;
    if (!scroller) return;
    if (typeof scroller.scrollTo === 'function') scroller.scrollTo({ top: 0 });
    else scroller.scrollTop = 0;
  };

  const clearSearch = () => {
    setSelectedDetailKey(null);
    setSearchQuery('');
    setPlacePredictions([]);
    setMobileSearchExpanded(false);
    sessionTokenRef.current = null;
  };

  const handleSearchQueryChange = (event) => {
    setSelectedDetailKey(null);
    setSearchQuery(event.target.value);
  };

  // Every add in this panel goes through here. It rethrows, so the control that asked can reset
  // and the surprise card stays open.
  const addStop = async (dayId, data) => {
    setPanelNotice(null);
    try {
      await onAddStop(dayId, data);
    } catch (err) {
      setPanelNotice(friendlyError(err, null, 'Could not add that place.'));
      throw err;
    }
  };

  const handleAddToDay = async (dayId, suggestion) => {
    if (suggestion.save) {
      await addStop(dayId, stopFromSave(suggestion.save));
      return;
    }

    // If the user searched a different destination than the active day's own
    // resolved scope, the searched destination's country is the correct one
    // to stamp — blindly using activeDay.resolvedCountry would mismatch the
    // city/country pair when adding a cross-city suggestion to this day.
    const activeDayCityKey = canonicalGeoKey(activeDay?.resolvedCity ?? activeDay?.city ?? '');
    const searchedDestinationKey = canonicalGeoKey(committedDestination);
    const resolvedLocationCountry = searchedDestinationKey && searchedDestinationKey !== activeDayCityKey
      ? committedCountry
      : (activeDay?.resolvedCountry ?? null);

    await addStop(dayId, stopFromPlace(suggestion, {
      city: committedDestination.trim(),
      country: resolvedLocationCountry,
    }));
  };

  // Adds a place picked from the "On the map" Google Places results. Resolves
  // exact details first — if coordinates come back, use the trusted-coordinates
  // fast path; otherwise fall back to free-text resolution server-side.
  const handleAddPlaceResult = async (dayId, prediction) => {
    const sessionToken = sessionTokenRef.current;
    sessionTokenRef.current = null; // session ends with the details call
    let place = null;
    try {
      const response = await bookingsApi.lookupHotelDetails(prediction.placeId, sessionToken);
      place = response?.place;
    } catch {
      place = null;
    }

    const name = place?.name || prediction.mainText || prediction.text;

    if (place && Number.isFinite(place.lat) && Number.isFinite(place.lng)) {
      await addStop(dayId, {
        title: name,
        type: 'experience',
        note: place.address || '',
        lat: place.lat,
        lng: place.lng,
        coordinateSystem: 'wgs84',
        coordinateSource: 'places',
        locationStatus: 'resolved',
        locationConfidence: 0.95,
        providerId: `google:${place.placeId || prediction.placeId}`,
        resolvedName: name,
        resolvedAddress: place.address,
        locationQuery: name,
      });
    } else {
      await addStop(dayId, {
        title: name,
        locationQuery: name,
        type: 'experience',
        note: place?.address || prediction.secondaryText || '',
      });
    }
  };

  const handleSurpriseMe = () => {
    const hasResults = Object.keys(partialResults).length > 0;
    if (!hasResults && committedDestination.trim()) {
      surprisePendingRef.current = true;
      discover(committedDestination.trim(), committedCountry);
      return;
    }
    setSurprisePick(pickSurprise(partialResults, days));
  };

  const handleShowMore = () => {
    if (committedDestination.trim()) showMore(committedDestination.trim(), committedCountry);
  };

  const activeTabCategories = categoriesForTabKey(activeCategory, moreCategories);
  const activeItems = activeTabCategories.flatMap((cat) => partialResults[cat] ?? []);
  const categoryLoaded = activeTabCategories.length > 0 && activeTabCategories.every((cat) => completedCategories.has(cat));
  const anyResults = Object.keys(partialResults).length > 0;
  // Sum of item counts across every reachable tab (Wave 4 §4.2/Q3-04) — with
  // "More" folded in, every category streamed for this destination is
  // reachable through exactly one tab, so this is structurally the full
  // count, not an independently-maintained figure that could drift from it.
  const totalCount = tabs.reduce(
    (sum, key) => sum + categoriesForTabKey(key, moreCategories).reduce((s, cat) => s + (partialResults[cat]?.length ?? 0), 0),
    0,
  );

  const isSearching = searchQuery.trim().length >= 2;
  // Gates the inline country confirmation (Plan 26 W4.5, F-26-26) — placed
  // ahead of every other results-region branch below, including the "enter a
  // destination" empty state, which it must never render underneath.
  // While the Saved tab is up nothing that belongs to the catalogue is drawn, so it works when
  // Discovery has failed or AI is paused (D-43-6).
  const savedView = activeCategory === SAVED_TAB_KEY && !isSearching && Boolean(committedDestination.trim());
  const savedCount = savedEntries?.length ?? 0;
  const showCountryPrompt = !savedView && !error && !isSearching && notice?.code === 'country_required';
  const searchMatches = isSearching
    ? Object.values(partialResults).flat().filter((s) => suggestionMatchesQuery(s, searchQuery))
    : [];
  const showPlaceResults = searchQuery.trim().length >= 3;
  const noSearchResults = isSearching && searchMatches.length === 0 && (!showPlaceResults || (!placeSearching && placePredictions.length === 0));
  const visibleSuggestions = isSearching ? searchMatches : activeItems;
  const visibleDetailKeys = [
    ...visibleSuggestions.map(suggestionDetailKey),
    ...(surprisePick ? [suggestionDetailKey(surprisePick)] : []),
  ];
  const visibleDetailKeySignature = visibleDetailKeys.join('|');
  const lastMoreCategory = [...moreCategories].reverse().find((cat) => (partialResults[cat]?.length ?? 0) > 0);

  useEffect(() => {
    // Details of a saved card belong to the Saved tab's own list, not to the catalogue's.
    if (selectedDetailKey && !selectedDetailKey.startsWith('saved:') && !visibleDetailKeys.includes(selectedDetailKey)) setSelectedDetailKey(null);
    // The signature intentionally tracks availability across category, search,
    // report, streaming, and Surprise without making the effect depend on a
    // freshly allocated array.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDetailKey, visibleDetailKeySignature]);

  const neverStored = !savedView && off && !anyResults && !loading && !isSearching && !error && notice?.code === 'ai_paused';

  let showMoreTile = null;
  if (anyResults && !isSearching) {
    showMoreTile = off ? <PausedNotice /> : (
    <button
      type="button"
      onClick={handleShowMore}
      disabled={loading}
      className="discovery-register-show-more"
    >
      {loading ? (
        <>
          Finding more places
          <span className="discovery-register-loading-dots" aria-hidden="true">
            {[0, 1, 2].map((i) => <span key={i} style={{ animationDelay: `${i * 0.2}s` }} />)}
          </span>
        </>
      ) : 'Show more'}
    </button>
    );
  }

  // W1.5: a decline (e.g. the catalogue has no headroom left, or today's
  // generation limit is spent) is the server honestly saying "not doing this
  // right now" — it reads calmly, next to the action it applies to, and never
  // replaces the results already on screen the way the red `error` line does.
  const showMoreNotice = notice && notice.code !== 'ai_paused' && anyResults && !isSearching ? (
    <p className="discovery-register-notice">{notice.message}</p>
  ) : null;

  return (
    <MotionConfig reducedMotion="user">
      <motion.div
      initial={{ y: '100%' }}
      animate={{ y: 0 }}
      exit={{ y: '100%' }}
      transition={{ type: 'spring', damping: 30, stiffness: 300 }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 200,
        // Full screen in the installed PWA: keep content off the home indicator and the notch.
        paddingBottom: 'var(--safe-bottom)',
        paddingLeft: 'var(--safe-left)',
        paddingRight: 'var(--safe-right)',
        background: '#0d0b09',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Compact committed destination header */}
      <div className="discovery-register-header">
        <button
          onClick={onClose}
          aria-label="Close discovery panel"
          className="discovery-register-icon-button"
        >
          <X size={17} aria-hidden="true" />
        </button>

        {destinationEditing ? (
          <div className="discovery-destination-editor">
          <input
            ref={destinationInputRef}
            type="text"
            value={destination}
            onChange={(e) => setDestination(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleDiscover();
              else if (e.key === 'Escape') {
                e.preventDefault();
                handleCancelEdit();
              }
            }}
            placeholder="Destination"
            aria-label="Destination"
            className="field-well"
            style={{
              flex: 1,
              minWidth: 0,
              borderRadius: 4,
              padding: '11px 18px',
              fontFamily: "'Cormorant Garamond', serif",
              fontSize: 20, fontWeight: 400,
              color: '#f0ebe3', letterSpacing: '0.01em',
            }}
          />
          <button
            onClick={handleDiscover}
            disabled={loading || !destination.trim()}
            style={{
              fontFamily: "'DM Mono', monospace",
              fontSize: 11, letterSpacing: '0.18em',
              textTransform: 'uppercase',
              color: (loading || !destination.trim()) ? 'rgba(201,168,76,0.35)' : 'var(--gold)',
              background: 'transparent',
              border: `1px solid ${(loading || !destination.trim()) ? 'rgba(201,168,76,0.2)' : 'rgba(201,168,76,0.5)'}`,
              borderRadius: 4,
              padding: '10px 22px',
              cursor: (loading || !destination.trim()) ? 'default' : 'pointer',
              whiteSpace: 'nowrap',
              transition: 'border-color 150ms, color 150ms',
            }}
          >
            {loading ? '...' : 'Go'}
          </button>
          {committedDestination.trim() && (
            <button
              type="button"
              onClick={handleCancelEdit}
              aria-label="Cancel"
              style={{
                fontFamily: "'DM Mono', monospace",
                fontSize: 11, letterSpacing: '0.18em',
                textTransform: 'uppercase',
                color: 'rgba(240,234,216,0.55)',
                background: 'transparent',
                border: '1px solid rgba(240,234,216,0.18)',
                borderRadius: 4,
                padding: '10px 22px',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              Cancel
            </button>
          )}
          </div>
        ) : (
          <div className="discovery-committed-destination">
            <span className="discovery-register-city">
              {committedDestination.trim() || defaultDestination}
            </span>
            {totalCount > 0 && (
              <span className="discovery-register-count">
                {totalCount} curated {totalCount === 1 ? 'place' : 'places'}
              </span>
            )}
            <button
              ref={changeButtonRef}
              type="button"
              className="discovery-register-change"
              onClick={() => {
                setDestination(committedDestination);
                setDestinationEditing(true);
              }}
            >
              Change
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={handleSurpriseMe}
          disabled={(loading || off) && !anyResults}
          aria-label="Surprise me"
          className="discovery-register-surprise"
        >
          <Sparkles size={15} aria-hidden="true" />
          <span className="discovery-register-surprise-label">Surprise me</span>
        </button>
      </div>

      {/* Category and search controls */}
      <div className="discovery-register-controls">
        <div className="discovery-register-tabs">
          {/* D-44-2 (Plan 44): Saved is always the first tab, outside the catalogue's own tabs and counts. */}
          <button
            type="button"
            className="discovery-tab-btn discovery-tab-saved"
            onClick={() => handleCategorySelect(SAVED_TAB_KEY)}
            style={tabStyle(activeCategory === SAVED_TAB_KEY)}
          >
            <Bookmark size={11} strokeWidth={1.6} aria-hidden="true" />
            Saved
            {savedCount > 0 && <span style={tabCountStyle(activeCategory === SAVED_TAB_KEY)}>{savedCount}</span>}
          </button>
          {tabs.map((key) => {
          const tabCategories = categoriesForTabKey(key, moreCategories);
          const isActive = activeCategory === key;
          const isLoaded = tabCategories.length > 0 && tabCategories.every((cat) => completedCategories.has(cat));
          const isLoading = !off && loading && !isLoaded;
          const count = tabCategories.reduce((sum, cat) => sum + (partialResults[cat]?.length ?? 0), 0);
          return (
            <button
              key={key}
              className="discovery-tab-btn"
              onClick={() => handleCategorySelect(key)}
              style={tabStyle(isActive)}
            >
              {TAB_LABELS[key] ?? key}
              {isLoading ? (
                <span style={{
                  width: 5, height: 5, borderRadius: '50%',
                  background: 'rgba(201,160,80,0.5)',
                  display: 'inline-block',
                  animation: 'trippyPulse 1.4s ease-in-out infinite',
                }} />
              ) : count > 0 ? (
                <span style={tabCountStyle(isActive)}>
                  {count}
                </span>
              ) : null}
            </button>
          );
          })}
        </div>

        {anyResults && !mobileSearchExpanded && (
          <button
            type="button"
            className="discovery-mobile-search-trigger"
            aria-label="Search"
            onClick={() => setMobileSearchExpanded(true)}
          >
            <Search size={17} aria-hidden="true" />
          </button>
        )}

        {anyResults && mobileSearchExpanded && (
          <div className="discovery-mobile-search-field">
          <input
            type="text"
            value={searchQuery}
            onChange={handleSearchQueryChange}
            placeholder="Find a place…"
            aria-label="Find a place"
            autoFocus
            className="field-well"
            style={{
              width: '100%',
              minWidth: 0,
              borderRadius: 4,
              padding: '10px 16px',
              fontFamily: "'Cormorant Garamond', serif",
              fontSize: 17, fontWeight: 400,
              color: '#f0ebe3', letterSpacing: '0.01em',
            }}
          />
            <button type="button" aria-label="Clear search" onClick={clearSearch}>
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        )}

        {anyResults && (
          <div className="discovery-desktop-search-field">
            <input
              type="text"
              value={searchQuery}
              onChange={handleSearchQueryChange}
              placeholder="Find a place…"
              aria-label="Search places"
              className="field-well"
            />
            {searchQuery && !mobileSearchExpanded && (
              <button type="button" aria-label="Clear desktop search" onClick={clearSearch}>
                <X size={15} aria-hidden="true" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Content area */}
      <div
        ref={resultsScrollerRef}
        role="region"
        aria-label="Discovery results"
        className="discovery-register-results"
      >
        {savedView && (
          <SavedPlaces
            // The order is fixed at mount, so it is taken again once the city's own list has settled.
            key={`${savedCityId}:${savedStatus !== 'loading'}`}
            entries={savedEntries}
            city={committedDestination.trim()}
            status={savedStatus}
            loadError={currentLoad?.error}
            onBrowse={() => handleCategorySelect('essentials')}
            days={days}
            onAddToDay={handleAddToDay}
            onReport={handleReportPlace}
            onOpenCopilot={onOpenCopilot}
            selectedDetailKey={selectedDetailKey}
            onDetailSelection={setSelectedDetailKey}
            markFor={markFor}
          />
        )}

        {!savedView && error && (
          <p style={{
            fontFamily: "'DM Mono', monospace",
            fontSize: 11, color: '#e05a5a',
            letterSpacing: '0.08em', textAlign: 'center', marginTop: 40,
          }}>
            Couldn’t load places right now. Please try again.
          </p>
        )}

        {/* Country confirmation (Plan 26 W4.5, F-26-26): the server refuses to
            create a destination whose country isn't known (the live Suzhou
            defect — an empty-country catalogue that can never verify) and
            asks instead. Takes precedence over the "enter a destination"
            empty state below via showCountryPrompt in that condition. */}
        {showCountryPrompt && (
          <div className="discovery-country-confirm">
            <p className="discovery-country-confirm-question">{notice.message}</p>
            <div className="discovery-country-confirm-row">
              <label htmlFor="discovery-country-select" className="discovery-country-confirm-label">
                Country
              </label>
              {countriesFetchError ? (
                <p className="discovery-country-confirm-error">
                  Couldn’t load the country list. Please try again shortly.
                </p>
              ) : (
                <select
                  id="discovery-country-select"
                  className="field-well discovery-country-confirm-select"
                  value={selectedCountryCode}
                  onChange={(e) => setSelectedCountryCode(e.target.value)}
                  disabled={!countryOptions}
                >
                  <option value="">{countryOptions ? 'Select a country…' : 'Loading countries…'}</option>
                  {(countryOptions ?? []).map((c) => (
                    <option key={c.code} value={c.code}>{c.name}</option>
                  ))}
                </select>
              )}
              <button
                type="button"
                className="discovery-country-confirm-button"
                disabled={!selectedCountryCode}
                onClick={handleConfirmCountry}
              >
                Confirm
              </button>
            </div>
          </div>
        )}

        {!error && isSearching && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
            {searchMatches.length > 0 && (
              <SuggestionGrid
                items={searchMatches}
                days={days}
                onAddToDay={handleAddToDay}
                onReport={handleReportPlace}
                onOpenCopilot={onOpenCopilot}
                selectedDetailKey={selectedDetailKey}
                onDetailSelection={setSelectedDetailKey}
                markFor={markFor}
                scopeKey={`search:${searchQuery.trim().toLowerCase()}`}
              />
            )}

            {showPlaceResults && (
              <div>
                <div style={{
                  fontFamily: "'DM Mono', monospace",
                  fontSize: 10, letterSpacing: '0.22em', textTransform: 'uppercase',
                  color: 'var(--cream-mute)', marginBottom: 10,
                }}>
                  On the map
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {placeSearching && placePredictions.length === 0 && (
                    <p style={{
                      fontFamily: "'DM Mono', monospace",
                      fontSize: 11, letterSpacing: '0.1em',
                      color: 'rgba(240,234,216,0.35)',
                    }}>
                      Searching…
                    </p>
                  )}
                  {placePredictions.map((prediction) => (
                    <PlaceResultRow
                      key={prediction.placeId}
                      prediction={prediction}
                      days={days}
                      onAdd={handleAddPlaceResult}
                    />
                  ))}
                </div>
              </div>
            )}

            {noSearchResults && (
              <p style={{
                fontFamily: "'Cormorant Garamond', serif",
                fontSize: 20, color: 'rgba(240,234,216,0.35)',
                textAlign: 'center', marginTop: 40, lineHeight: 1.7,
              }}>
                Nothing found. Keep typing to search the map.
              </p>
            )}
          </div>
        )}

        {/* D-35-2 (Plan 35 W2): the curation manifest replaces the old skeleton while the active tab is cold. */}
        {!savedView && !off && !error && !isSearching && !categoryLoaded && loading && (
          <CurationManifest
            city={committedDestination.trim() || defaultDestination}
            progress={progress}
            startedAt={startedAt}
            completedCategories={completedCategories}
            partialResults={partialResults}
            tabs={tabs}
            onSelect={handleCategorySelect}
          />
        )}

        {neverStored && (
          <>
            <p style={{
              fontFamily: "'Cormorant Garamond', serif",
              fontSize: 20, color: 'var(--cream-mute)',
              textAlign: 'center', margin: '80px 0 0', lineHeight: 1.7,
            }}>
              Nothing is stored for {committedDestination.trim() || defaultDestination} yet.
            </p>
            <PausedNotice />
          </>
        )}

        {!savedView && !error && !isSearching && (categoryLoaded || (off && anyResults && !loading)) && activeItems.length === 0 && (
          <p style={{
            fontFamily: "'Cormorant Garamond', serif",
            fontSize: 20, color: 'var(--cream-mute)',
            textAlign: 'center', marginTop: 80, lineHeight: 1.7,
          }}>
            Nothing curated for this category yet.
          </p>
        )}

        {!savedView && off && !error && !isSearching && !loading && anyResults && activeItems.length === 0 && activeCategory !== MORE_TAB_KEY && (
          <PausedNotice />
        )}

        {!error && !isSearching && activeItems.length > 0 && activeCategory !== MORE_TAB_KEY && (
          <>
            <SuggestionGrid
              items={activeItems}
              days={days}
              onAddToDay={handleAddToDay}
              onReport={handleReportPlace}
              onOpenCopilot={onOpenCopilot}
              selectedDetailKey={selectedDetailKey}
              onDetailSelection={setSelectedDetailKey}
              markFor={markFor}
              showMore={showMoreTile}
              scopeKey={`category:${activeCategory}`}
            />
            {showMoreNotice}
          </>
        )}

        {/* "More" tab (Wave 4 §4.2): every returned category not already
            tabbed, grouped into labeled sub-sections rather than one
            undifferentiated grid. */}
        {!error && !isSearching && activeCategory === MORE_TAB_KEY && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
            {moreCategories.map((cat) => {
              const items = partialResults[cat] ?? [];
              if (items.length === 0) return null;
              return (
                <div key={cat}>
                  <div style={{
                    fontFamily: "'DM Mono', monospace",
                    fontSize: 10, letterSpacing: '0.22em', textTransform: 'uppercase',
                    color: 'var(--cream-mute)', marginBottom: 12,
                  }}>
                    {CATEGORY_LABELS[cat] ?? cat}
                  </div>
                  <SuggestionGrid
                    items={items}
                    days={days}
                    onAddToDay={handleAddToDay}
                    onReport={handleReportPlace}
                    onOpenCopilot={onOpenCopilot}
                    selectedDetailKey={selectedDetailKey}
                    onDetailSelection={setSelectedDetailKey}
                    markFor={markFor}
                    showMore={cat === lastMoreCategory ? showMoreTile : null}
                    scopeKey={`more:${cat}`}
                  />
                  {cat === lastMoreCategory ? showMoreNotice : null}
                </div>
              );
            })}
          </div>
        )}

        {!savedView && !error && !isSearching && !loading && !anyResults && !showCountryPrompt && !neverStored && (
          <p style={{
            fontFamily: "'Cormorant Garamond', serif",
            fontSize: 20, color: 'rgba(240,234,216,0.35)',
            textAlign: 'center', marginTop: 80, lineHeight: 1.7,
          }}>
            Enter a destination and tap Go to find things to do.
          </p>
        )}

        {/* Surprise Me spotlight overlay */}
        <AnimatePresence>
          {surprisePick && (
            <motion.div
              key="surprise-overlay"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={() => setSurprisePick(null)}
              style={{
                position: 'absolute', inset: 0,
                background: 'rgba(13,11,9,0.92)',
                backdropFilter: 'blur(8px)',
                display: 'flex', flexDirection: 'column',
                alignItems: 'center', justifyContent: 'center',
                padding: '24px 20px', zIndex: 10,
              }}
            >
              <div onClick={(e) => e.stopPropagation()} style={{ width: '100%', maxWidth: 480 }}>
                <p style={{
                  fontFamily: "'DM Mono', monospace",
                  fontSize: 10, letterSpacing: '0.22em',
                  color: '#c9a050', textAlign: 'center',
                  marginBottom: 20, textTransform: 'uppercase',
                }}>
                  ✦ &nbsp; Your surprise
                </p>

                <SuggestionCard
                  suggestion={surprisePick}
                  mark={markFor(surprisePick)}
                  days={days}
                  onAddToDay={async (dayId, suggestion) => {
                    await handleAddToDay(dayId, suggestion);
                    setSurprisePick(null);
                  }}
                  onReport={async (placeId) => {
                    await handleReportPlace(placeId);
                    setSurprisePick(null);
                  }}
                  onOpenCopilot={onOpenCopilot}
                  detailsOpen={selectedDetailKey === suggestionDetailKey(surprisePick)}
                  onDetailsChange={(open) => setSelectedDetailKey(open ? suggestionDetailKey(surprisePick) : null)}
                />

                <div style={{ display: 'flex', gap: 12, marginTop: 16 }}>
                  <button
                    onClick={() => setSurprisePick(pickSurprise(partialResults, days))}
                    style={{
                      flex: 1,
                      fontFamily: "'DM Mono', monospace",
                      fontSize: 11, letterSpacing: '0.14em', textTransform: 'uppercase',
                      color: '#8a7a6a',
                      border: '1px solid rgba(240,235,227,0.1)',
                      borderRadius: 3, padding: 12,
                      background: 'transparent', cursor: 'pointer',
                    }}
                  >
                    Another
                  </button>
                  <button
                    onClick={() => setSurprisePick(null)}
                    style={{
                      flex: 1,
                      fontFamily: "'DM Mono', monospace",
                      fontSize: 11, letterSpacing: '0.14em', textTransform: 'uppercase',
                      color: '#8a7a6a',
                      border: '1px solid rgba(240,235,227,0.1)',
                      borderRadius: 3, padding: 12,
                      background: 'transparent', cursor: 'pointer',
                    }}
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {panelNotice && <p role="status" className="discovery-panel-notice">{panelNotice}</p>}
      </motion.div>
    </MotionConfig>
  );
}
