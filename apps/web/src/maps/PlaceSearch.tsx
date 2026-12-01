import { useState } from "react";
import { mapsApi, type LatLng, type Place } from "./mapsApi";

/** Search public places by name or kind ("coffee in Saket"). Only public meetup places can be picked. */
export function PlaceSearch({
  near,
  onResults,
}: {
  near: LatLng | null;
  onResults: (p: Place[] | null) => void;
}) {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (q.trim().length < 2) return;
    setBusy(true);
    setError(null);
    try {
      onResults((await mapsApi.search(q.trim(), near)).filter((p) => p.meetup));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Search failed.");
      onResults(null);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="place-search" role="search" onSubmit={submit}>
      <input
        aria-label="Search places"
        placeholder="Search a cafe, park, mall…"
        value={q}
        maxLength={120}
        onChange={(e) => {
          setQ(e.target.value);
          if (!e.target.value) onResults(null);
        }}
      />
      <button className="btn" disabled={busy || q.trim().length < 2}>
        {busy ? "Searching…" : "Search"}
      </button>
      {error ? <p className="notice error">{error}</p> : null}
    </form>
  );
}
