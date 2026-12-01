import { useEffect, useMemo, useState } from "react";
import { MapCanvas } from "./MapCanvas";
import { OpenInGoogleMaps } from "./OpenInGoogleMaps";
import {
  decodePolyline,
  formatDistance,
  formatDuration,
  mapsApi,
  TRAVEL_MODES,
  type LatLng,
  type Route,
  type TravelMode,
} from "./mapsApi";

/**
 * Distance, travel time and the route line from the member's chosen starting point to a place. The starting point is
 * sent to RentMate's server only to ask Google for the route; it is not stored. Navigation itself opens in Google Maps.
 */
export function RoutePreview({
  origin,
  dest,
}: {
  origin: LatLng | null;
  dest: { placeId: string | null; name: string; address: string | null; location: LatLng | null };
}) {
  const [mode, setMode] = useState<TravelMode>("DRIVE");
  const [route, setRoute] = useState<Route | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!origin || (!dest.placeId && !dest.location)) return;
    let alive = true;
    setBusy(true);
    setError(null);
    mapsApi
      .route(origin, dest.placeId ? { placeId: dest.placeId } : { destination: dest.location! }, mode)
      .then((r) => alive && setRoute(r))
      .catch((e: Error) => alive && (setRoute(null), setError(e.message)))
      .finally(() => alive && setBusy(false));
    return () => {
      alive = false;
    };
  }, [origin, dest.placeId, dest.location, mode]);

  const line = useMemo(() => (route?.polyline ? decodePolyline(route.polyline) : null), [route]);
  const pins = useMemo(
    () => (dest.location ? [{ id: "dest", position: dest.location, title: dest.name }] : []),
    [dest.location, dest.name],
  );

  return (
    <section className="route-preview" aria-label="Route">
      <div className="chip-row" role="radiogroup" aria-label="Travel mode">
        {TRAVEL_MODES.map((m) => (
          <button
            key={m.key}
            type="button"
            role="radio"
            aria-checked={mode === m.key}
            className={`chip toggle${mode === m.key ? " on" : ""}`}
            onClick={() => setMode(m.key)}
          >
            {m.label}
          </button>
        ))}
      </div>
      {!origin ? (
        <p className="muted">Choose a starting point above to see distance and travel time.</p>
      ) : !dest.placeId && !dest.location ? (
        <p className="muted">
          This place was typed in, so RentMate can't plan a route. Use Google Maps to find it.
        </p>
      ) : busy ? (
        <p className="muted">Planning the route…</p>
      ) : error ? (
        <p className="notice error">{error}</p>
      ) : route ? (
        <p className="route-facts">
          <strong>{formatDuration(route.durationSeconds) ?? "Time unavailable"}</strong>
          {formatDistance(route.distanceMeters) ? (
            <span> · {formatDistance(route.distanceMeters)}</span>
          ) : null}
          <span className="muted small"> · estimate from Google</span>
        </p>
      ) : null}
      {pins.length || origin ? (
        <MapCanvas pins={pins} origin={origin} route={line} height={260} label={`Route to ${dest.name}`} />
      ) : null}
      <OpenInGoogleMaps place={dest} mode={mode} label="Navigate in Google Maps" className="btn dark" />
    </section>
  );
}
