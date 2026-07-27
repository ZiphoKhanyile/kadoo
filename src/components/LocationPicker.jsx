import React, { useState, useEffect, useRef, useCallback } from 'react';
import '../styles/location.css';

// Free, no-API-key geocoding via OpenStreetMap's Nominatim. Good fit for an
// MVP at this scale — their usage policy caps public-instance traffic at
// roughly 1 request/second and asks that heavy/commercial use either
// self-host Nominatim or move to a paid provider (Google Places, Mapbox).
// If Kado's search volume grows, swap this fetch for that provider's
// autocomplete endpoint — everything else in this component (the "pick
// one of the results, don't allow freehand text" flow) stays the same.
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';

function useDebouncedValue(value, delayMs) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}

/**
 * LocationPicker — map-verified address entry for where a chore needs to
 * happen, replacing the old suburb-dropdown + freeform-address-box combo.
 *
 * Same reasoning food-delivery apps use: a tasker has to actually travel
 * to this place, so it has to be a real, geocoded location — not
 * something a poster typed that doesn't exist. The poster searches, picks
 * a result from the list, and that's what gets saved (lat/lng +
 * formatted address). Nothing is accepted unless it came from a search
 * result.
 *
 * Building/unit number are separate optional fields (Takealot's address
 * template), so the tasker gets "123 Example Road, Sunshine Complex,
 * Unit 4B" instead of everything crammed into one free-text line.
 *
 * Props:
 *   location        {object|null} — { formattedAddress, latitude, longitude, suburb } or null if not yet picked
 *   buildingName    {string}
 *   unitNumber      {string}
 *   accessNote      {string}      — optional gate code / landmark / instructions
 *   onLocationChange {function}   — called with the location object
 *   onBuildingChange {function}
 *   onUnitChange     {function}
 *   onAccessNoteChange {function}
 */
export const LocationPicker = ({
  location,
  buildingName,
  unitNumber,
  accessNote,
  onLocationChange,
  onBuildingChange,
  onUnitChange,
  onAccessNoteChange,
}) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState(null);
  const [showResults, setShowResults] = useState(false);
  const abortRef = useRef(null);
  const debouncedQuery = useDebouncedValue(query, 450);

  const runSearch = useCallback(async (q) => {
    if (!q || q.trim().length < 4) {
      setResults([]);
      return;
    }
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setSearching(true);
    setSearchError(null);
    try {
      const url = `${NOMINATIM_URL}?format=jsonv2&addressdetails=1&limit=5&countrycodes=za&q=${encodeURIComponent(q)}`;
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) throw new Error('Search failed');
      const data = await res.json();
      setResults(data || []);
    } catch (err) {
      if (err.name !== 'AbortError') {
        setSearchError('Could not search right now — try again.');
        setResults([]);
      }
    } finally {
      setSearching(false);
    }
  }, []);

  useEffect(() => {
    if (!location) runSearch(debouncedQuery);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedQuery]);

  const pickResult = (r) => {
    const suburb =
      r.address?.suburb || r.address?.neighbourhood || r.address?.city_district ||
      r.address?.town || r.address?.city || r.address?.village || '';

    onLocationChange({
      formattedAddress: r.display_name,
      latitude: parseFloat(r.lat),
      longitude: parseFloat(r.lon),
      suburb,
    });
    setShowResults(false);
    setQuery('');
    setResults([]);
  };

  const clearLocation = () => {
    onLocationChange(null);
    setQuery('');
  };

  return (
    <div className="location-picker-wrap">
      <p className="location-picker-label">Where does this chore need to happen?</p>

      {location ? (
        <div className="location-confirmed-pill">
          <span className="location-confirmed-icon" aria-hidden="true">📍</span>
          <span className="location-confirmed-text">{location.formattedAddress}</span>
          <button type="button" className="location-change-btn" onClick={clearLocation}>
            Change
          </button>
        </div>
      ) : (
        <div className="location-search-wrap">
          <input
            type="text"
            className="form-control"
            placeholder="Search for the address (e.g. 12 Florida Road, Morningside)"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setShowResults(true); }}
            onFocus={() => setShowResults(true)}
          />
          {searching && <div className="location-search-status">Searching…</div>}
          {searchError && <div className="location-search-status error">{searchError}</div>}

          {showResults && results.length > 0 && (
            <ul className="location-results-list">
              {results.map((r) => (
                <li key={r.place_id}>
                  <button type="button" onClick={() => pickResult(r)}>
                    {r.display_name}
                  </button>
                </li>
              ))}
            </ul>
          )}

          {showResults && !searching && query.trim().length >= 4 && results.length === 0 && !searchError && (
            <div className="location-no-results">
              No matching address found. Try a more specific street address —
              you can only pick a place the map recognises, for the tasker's safety.
            </div>
          )}
        </div>
      )}

      {/* Building/unit — optional, Takealot-style address template */}
      <div className="location-optional-grid">
        <label className="location-optional-field">
          <span>Building / Complex Name (optional)</span>
          <input
            type="text"
            className="form-control"
            placeholder="e.g. Sunshine Complex"
            value={buildingName}
            onChange={(e) => onBuildingChange(e.target.value)}
          />
        </label>
        <label className="location-optional-field">
          <span>Unit / Apartment / Floor (optional)</span>
          <input
            type="text"
            className="form-control"
            placeholder="e.g. Unit 4B, 2nd Floor"
            value={unitNumber}
            onChange={(e) => onUnitChange(e.target.value)}
          />
        </label>
      </div>

      <textarea
        className="form-control location-address-note"
        rows={2}
        placeholder="Access instructions — gate code, landmark, parking (only shared with the tasker once they accept)"
        value={accessNote}
        onChange={(e) => onAccessNoteChange(e.target.value)}
        maxLength={200}
      />

      <div className="location-privacy-note">
        <span className="privacy-icon" aria-hidden="true">🔒</span>
        <span>
          Your suburb is shown on the public chore feed so taskers nearby can find this job.
          The <strong>exact address stays private</strong> until a tasker accepts the chore.
        </span>
      </div>
    </div>
  );
};