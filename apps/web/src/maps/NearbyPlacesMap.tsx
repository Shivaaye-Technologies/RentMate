import { useCallback, useEffect, useMemo, useState } from "react";
import { GoogleAttribution } from "./GoogleAttribution";
import { LocationPermissionManager, useConsentedLocation } from "./LocationPermissionManager";
import { MapCanvas } from "./MapCanvas";
import { PlaceDetails } from "./PlaceDetails";
import { PlaceSearch } from "./PlaceSearch";
import {
  CATEGORIES,
  categoryLabel,
  formatDistance,
  haversineKm,
  mapsApi,
  type Category,
  type Place,
} from "./mapsApi";

const RADII = [1000, 3000, 5000, 10_000];

/**
 * Discover public meetup places near a point the member chose (their device location, with permission, or a typed
 * area). Map and list views, categories, radius, search and place details. In picker mode, choosing a place calls
 * onChoose.
 */
export function NearbyPlacesMap({
  onChoose,
  chooseLabel,
}: {
  onChoose?: (p: Place) => void;
  chooseLabel?: string;
}) {
  const location = useConsentedLocation();
  const origin = location.state.status === "ready" ? location.state.point : null;
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [category, setCategory] = useState<Category>("cafes");
  const [radius, setRadius] = useState(3000);
  const [view, setView] = useState<"map" | "list">("list");
  const [places, setPlaces] = useState<Place[] | null>(null);
  const [searched, setSearched] = useState<Place[] | null>(null);
  const [selected, setSelected] = useState<Place | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    mapsApi
      .config()
      .then((c) => setEnabled(c.enabled))
      .catch(() => setEnabled(false));
  }, []);

  useEffect(() => {
    if (!origin || !enabled) return;
    let alive = true;
    setBusy(true);
    setError(null);
    mapsApi
      .nearby(origin, radius, category)
      .then((p) => alive && setPlaces(p))
      .catch((e: Error) => alive && (setPlaces(null), setError(e.message)))
      .finally(() => alive && setBusy(false));
    return () => {
      alive = false;
    };
  }, [origin, radius, category, enabled]);

  const shown = useMemo(() => {
    const list = searched ?? places ?? [];
    return origin
      ? [...list].sort(
          (a, b) =>
            (a.location ? haversineKm(origin, a.location) : 1e9) -
            (b.location ? haversineKm(origin, b.location) : 1e9),
        )
      : list;
  }, [searched, places, origin]);
  const pins = useMemo(
    () => shown.filter((p) => p.location).map((p) => ({ id: p.id, position: p.location!, title: p.name })),
    [shown],
  );
  const pick = useCallback((id: string) => setSelected(shown.find((p) => p.id === id) ?? null), [shown]);

  if (enabled === null) return <p className="muted">Loading maps…</p>;
  if (!enabled) {
    return (
      <p className="notice">
        Place search is not switched on yet. You can still type a public meeting place.
      </p>
    );
  }

  return (
    <section className="nearby-places" aria-label="Nearby public places">
      <LocationPermissionManager location={location} />
      {origin ? (
        <>
          <PlaceSearch near={origin} onResults={setSearched} />
          {searched === null ? (
            <div className="chip-row" role="radiogroup" aria-label="Kind of place">
              {CATEGORIES.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  role="radio"
                  aria-checked={category === c.key}
                  className={`chip toggle${category === c.key ? " on" : ""}`}
                  onClick={() => setCategory(c.key)}
                >
                  {c.label}
                </button>
              ))}
            </div>
          ) : (
            <button type="button" className="btn link" onClick={() => setSearched(null)}>
              ← Back to nearby {CATEGORIES.find((c) => c.key === category)?.label.toLowerCase()}
            </button>
          )}
          <div className="nearby-controls">
            <label>
              Within{" "}
              <select
                value={radius}
                onChange={(e) => setRadius(Number(e.target.value))}
                disabled={searched !== null}
              >
                {RADII.map((r) => (
                  <option key={r} value={r}>
                    {r / 1000} km
                  </option>
                ))}
              </select>
            </label>
            <div className="seg" role="tablist" aria-label="View">
              <button
                type="button"
                role="tab"
                aria-selected={view === "list"}
                onClick={() => setView("list")}
              >
                List
              </button>
              <button type="button" role="tab" aria-selected={view === "map"} onClick={() => setView("map")}>
                Map
              </button>
            </div>
          </div>
          {busy ? <p className="muted">Finding places…</p> : null}
          {error ? <p className="notice error">{error}</p> : null}
          {!busy && !error && shown.length === 0 ? (
            <p className="muted">No places found here. Try a bigger distance or another kind of place.</p>
          ) : null}
          {view === "map" && shown.length ? (
            <MapCanvas
              pins={pins}
              selectedId={selected?.id}
              onSelect={pick}
              origin={location.state.status === "ready" && location.state.source === "device" ? origin : null}
              label="Map of nearby places"
            />
          ) : null}
          {selected ? (
            <PlaceDetails place={selected} origin={origin} onChoose={onChoose} chooseLabel={chooseLabel} />
          ) : null}
          {view === "list" || !selected ? (
            <ul className="place-list">
              {shown.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className={`place-row${selected?.id === p.id ? " on" : ""}`}
                    onClick={() => setSelected(p)}
                    aria-pressed={selected?.id === p.id}
                  >
                    <strong>{p.name}</strong>
                    <span className="muted">
                      {categoryLabel(p.types)}
                      {p.location ? ` · ${formatDistance(haversineKm(origin, p.location) * 1000)}` : ""}
                      {p.rating != null ? ` · ★ ${p.rating.toFixed(1)}` : ""}
                      {p.openNow != null ? (p.openNow ? " · Open now" : " · Closed now") : ""}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {shown.length ? <GoogleAttribution prefix="Results from" /> : null}
        </>
      ) : null}
    </section>
  );
}
