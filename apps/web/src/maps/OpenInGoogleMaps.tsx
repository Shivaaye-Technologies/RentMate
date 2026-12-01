import { googleMapsDirectionsUrl, type LatLng, type TravelMode } from "./mapsApi";

/**
 * Hands turn-by-turn navigation to Google Maps (app on phones, new tab on desktop). RentMate keeps running in its own
 * tab, so a call or booking screen is still there when the member comes back.
 */
export function OpenInGoogleMaps({
  place,
  mode,
  label = "Open in Google Maps",
  className = "btn soft",
}: {
  place: { placeId?: string | null; name: string; address?: string | null; location?: LatLng | null };
  mode?: TravelMode;
  label?: string;
  className?: string;
}) {
  return (
    <a
      className={className}
      href={googleMapsDirectionsUrl(place, mode)}
      target="_blank"
      rel="noopener noreferrer"
    >
      {label} ↗
    </a>
  );
}
