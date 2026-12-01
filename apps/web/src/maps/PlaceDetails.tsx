import { useEffect, useState } from "react";
import { GoogleAttribution, safeExternalUrl } from "./GoogleAttribution";
import { OpenInGoogleMaps } from "./OpenInGoogleMaps";
import {
  categoryLabel,
  formatDistance,
  haversineKm,
  mapsApi,
  type LatLng,
  type Place,
  type PlaceFull,
} from "./mapsApi";

/** One place, exactly as Google describes it: no rating, hours or photo unless Google supplied one. */
export function PlaceDetails({
  place,
  origin,
  onChoose,
  chooseLabel = "Choose this place",
}: {
  place: Place;
  origin?: LatLng | null;
  onChoose?: (p: Place) => void;
  chooseLabel?: string;
}) {
  const [full, setFull] = useState<PlaceFull | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setFull(null);
    setPhoto(null);
    setError(null);
    mapsApi
      .details(place.id)
      .then((d) => alive && setFull(d))
      .catch((e: Error) => alive && setError(e.message));
    if (place.photo)
      mapsApi
        .photo(place.photo.name, 640)
        .then((u) => alive && setPhoto(u))
        .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [place.id, place.photo]);

  const p = full ?? place;
  const straight = origin && p.location ? formatDistance(haversineKm(origin, p.location) * 1000) : null;
  const closed = full?.businessStatus && full.businessStatus !== "OPERATIONAL";

  return (
    <article className="place-details" aria-label={p.name}>
      {photo ? (
        <figure className="place-photo">
          <img src={photo} alt={`Photo of ${p.name}`} loading="lazy" referrerPolicy="no-referrer" />
          {place.photo?.attributions.length ? (
            <figcaption className="muted small">
              Photo:{" "}
              {place.photo.attributions.map((a, i) => (
                <span key={i}>
                  {i ? ", " : ""}
                  {safeExternalUrl(a.uri) ? (
                    <a href={safeExternalUrl(a.uri)!} target="_blank" rel="noopener noreferrer">
                      {a.name}
                    </a>
                  ) : (
                    a.name
                  )}
                </span>
              ))}
            </figcaption>
          ) : null}
        </figure>
      ) : null}
      <h4>{p.name}</h4>
      <p className="muted">
        {categoryLabel(p.types)}
        {p.address ? ` · ${p.address}` : ""}
      </p>
      <p className="place-facts">
        {p.rating != null ? (
          <span>
            ★ {p.rating.toFixed(1)}
            {p.ratingCount != null ? ` (${p.ratingCount.toLocaleString("en-IN")})` : ""}
          </span>
        ) : null}
        {p.openNow != null ? <span>{p.openNow ? "Open now" : "Closed now"}</span> : null}
        {straight ? <span>{straight} away (straight line)</span> : null}
      </p>
      {closed ? <p className="notice warn">Google lists this place as closed. Choose another one.</p> : null}
      {full?.weekdayHours.length ? (
        <details>
          <summary>Opening hours</summary>
          <ul className="hours">
            {full.weekdayHours.map((h) => (
              <li key={h}>{h}</li>
            ))}
          </ul>
        </details>
      ) : null}
      {error ? <p className="notice error">{error}</p> : null}
      <div className="row-actions">
        {onChoose && p.meetup !== false && !closed ? (
          <button type="button" className="btn dark" onClick={() => onChoose(full ?? place)}>
            {chooseLabel}
          </button>
        ) : null}
        <OpenInGoogleMaps place={{ placeId: p.id, name: p.name, address: p.address, location: p.location }} />
      </div>
      <GoogleAttribution prefix="Place information from" />
    </article>
  );
}
