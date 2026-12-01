import { useState } from "react";
import { findContactInfo } from "../contactGuard";
import { looksLikeAddress } from "../market/marketText";
import { NearbyPlacesMap } from "./NearbyPlacesMap";
import type { Place } from "./mapsApi";

export type PlaceChoice =
  { kind: "google_place"; place: Place } | { kind: "custom"; name: string; address: string };

export function choiceLabel(c: PlaceChoice): string {
  return c.kind === "google_place"
    ? [c.place.name, c.place.address].filter(Boolean).join(", ")
    : `${c.name}, ${c.address}`;
}

/** What the RentMate API receives: a Google place ID only, or a typed public place without coordinates. */
export function choicePayload(c: PlaceChoice) {
  return c.kind === "google_place"
    ? ({ kind: "google_place", placeId: c.place.id } as const)
    : ({ kind: "custom", name: c.name.trim(), address: c.address.trim() } as const);
}

/** Pick the meeting place: a public place from Google Maps, or a typed public place when it isn't listed. */
export function BookingLocationPicker({
  value,
  onChange,
}: {
  value: PlaceChoice | null;
  onChange: (c: PlaceChoice | null) => void;
}) {
  const [mode, setMode] = useState<"map" | "custom">("map");
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (value) {
    return (
      <div className="picked-place">
        <p>
          <span aria-hidden="true">📍</span>{" "}
          <strong>{value.kind === "google_place" ? value.place.name : value.name}</strong>
          <br />
          <span className="muted">{value.kind === "google_place" ? value.place.address : value.address}</span>
        </p>
        <button type="button" className="btn link" onClick={() => onChange(null)}>
          Change place
        </button>
      </div>
    );
  }

  function addCustom() {
    const n = name.trim();
    const a = address.trim();
    if (n.length < 2 || a.length < 2) return setError("Enter the place name and its area.");
    if (findContactInfo(`${n} ${a}`, false))
      return setError("Place details cannot include contact details or links.");
    if (looksLikeAddress(`${n} ${a}`))
      return setError("Meeting places must be public places, never a home address.");
    setError(null);
    onChange({ kind: "custom", name: n, address: a });
  }

  return (
    <div className="booking-location-picker">
      <div className="seg" role="tablist" aria-label="How to choose the place">
        <button type="button" role="tab" aria-selected={mode === "map"} onClick={() => setMode("map")}>
          Find on map
        </button>
        <button type="button" role="tab" aria-selected={mode === "custom"} onClick={() => setMode("custom")}>
          Type a place
        </button>
      </div>
      {mode === "map" ? (
        <NearbyPlacesMap
          onChoose={(p) => onChange({ kind: "google_place", place: p })}
          chooseLabel="Meet here"
        />
      ) : (
        <div className="custom-place">
          <label className="field">
            <span>Place name</span>
            <input
              value={name}
              maxLength={160}
              placeholder="e.g. Lodhi Garden, Gate 1"
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="field">
            <span>Area and city</span>
            <input
              value={address}
              maxLength={300}
              placeholder="e.g. Lodhi Road, New Delhi"
              onChange={(e) => setAddress(e.target.value)}
            />
          </label>
          <small className="muted">
            Public places only: a cafe, restaurant, mall or park. Never a home or hotel room.
          </small>
          {error ? <p className="notice error">{error}</p> : null}
          <button type="button" className="btn soft" onClick={addCustom}>
            Use this place
          </button>
        </div>
      )}
    </div>
  );
}
