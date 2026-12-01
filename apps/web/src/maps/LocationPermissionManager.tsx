import { useCallback, useState } from "react";
import { GoogleAttribution } from "./GoogleAttribution";
import { mapsApi, type LatLng, type Place } from "./mapsApi";

export type LocationState =
  | { status: "none" }
  | { status: "asking" }
  | { status: "denied"; message: string }
  | { status: "ready"; point: LatLng; label: string; source: "device" | "manual" };

/**
 * The member's location for this screen only. The browser permission prompt appears only after the member taps
 * "Use my location"; the point lives in memory, is never saved, never shared with other members and never tracked.
 */
export function useConsentedLocation() {
  const [state, setState] = useState<LocationState>({ status: "none" });
  const askDevice = useCallback(() => {
    if (!("geolocation" in navigator)) {
      setState({
        status: "denied",
        message: "This browser can't share a location. Search for your area instead.",
      });
      return;
    }
    setState({ status: "asking" });
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        setState({
          status: "ready",
          point: { lat: pos.coords.latitude, lng: pos.coords.longitude },
          label: "Your current location",
          source: "device",
        }),
      (err) =>
        setState({
          status: "denied",
          message:
            err.code === err.PERMISSION_DENIED
              ? "Location is off for RentMate. Search for your area instead, or allow location in your browser settings."
              : "Your location could not be found. Search for your area instead.",
        }),
      { enableHighAccuracy: false, maximumAge: 120_000, timeout: 15_000 },
    );
  }, []);
  const setManual = useCallback((p: Place) => {
    if (p.location) setState({ status: "ready", point: p.location, label: p.name, source: "manual" });
  }, []);
  const clear = useCallback(() => setState({ status: "none" }), []);
  return { state, askDevice, setManual, clear };
}

/** "Use my location" or "search an area": the two ways to set where nearby results are measured from. */
export function LocationPermissionManager({
  location,
}: {
  location: ReturnType<typeof useConsentedLocation>;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Place[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { state } = location;

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (q.trim().length < 2) return;
    setBusy(true);
    setError(null);
    try {
      setResults((await mapsApi.search(q.trim(), null)).filter((p) => p.location));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Search failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="loc-manager">
      {state.status === "ready" ? (
        <p className="loc-current">
          <span aria-hidden="true">📍</span> Near <strong>{state.label}</strong>{" "}
          <button type="button" className="btn link" onClick={location.clear}>
            Change
          </button>
        </p>
      ) : (
        <>
          <button
            type="button"
            className="btn soft"
            onClick={location.askDevice}
            disabled={state.status === "asking"}
          >
            {state.status === "asking" ? "Finding you…" : "Use my location"}
          </button>
          <form className="loc-search" onSubmit={search} role="search">
            <input
              aria-label="Search an area"
              placeholder="Or type an area, e.g. Hauz Khas, Delhi"
              value={q}
              maxLength={120}
              onChange={(e) => setQ(e.target.value)}
            />
            <button className="btn" disabled={busy || q.trim().length < 2}>
              {busy ? "Searching…" : "Search"}
            </button>
          </form>
          <p className="muted small">
            Your location is used only on this screen to find places. It is never saved or shown to anyone.
          </p>
          {state.status === "denied" ? <p className="notice warn">{state.message}</p> : null}
          {error ? <p className="notice error">{error}</p> : null}
          {results ? (
            results.length ? (
              <ul className="place-list compact">
                {results.slice(0, 6).map((p) => (
                  <li key={p.id}>
                    <button type="button" className="place-row" onClick={() => location.setManual(p)}>
                      <strong>{p.name}</strong>
                      <span className="muted">{p.address}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">No matching area. Try a neighbourhood and city name.</p>
            )
          ) : null}
          {results?.length ? <GoogleAttribution prefix="Areas from" /> : null}
        </>
      )}
    </div>
  );
}
