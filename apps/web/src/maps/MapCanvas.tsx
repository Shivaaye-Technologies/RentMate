import { useEffect, useRef, useState } from "react";
import { browserMapsKey, loadGoogleMaps, type GoogleNs } from "./googleLoader";
import type { LatLng } from "./mapsApi";

export interface Pin {
  id: string;
  position: LatLng;
  title: string;
}

/**
 * The interactive Google map used by every map component. Draws pins, an optional route line and the member's own
 * point (only when they chose to use it). Without a browser key it renders nothing and says so once.
 */
export function MapCanvas({
  pins,
  selectedId,
  onSelect,
  origin,
  route,
  height = 320,
  label,
}: {
  pins: Pin[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  origin?: LatLng | null;
  route?: LatLng[] | null;
  height?: number;
  label: string;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<GoogleNs>(null);
  const drawn = useRef<GoogleNs[]>([]);
  const [g, setG] = useState<GoogleNs | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const hasKey = browserMapsKey() !== null;
  const mapId = import.meta.env.VITE_GOOGLE_MAPS_MAP_ID?.trim() || null;

  useEffect(() => {
    let alive = true;
    loadGoogleMaps()
      .then((ns) => alive && setG(ns))
      .catch((e: Error) => alive && setFailed(e.message));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!g || !el.current) return;
    if (!map.current) {
      map.current = new g.maps.Map(el.current, {
        center: pins[0]?.position ?? origin ?? { lat: 28.6139, lng: 77.209 },
        zoom: 14,
        mapId: mapId ?? undefined,
        clickableIcons: false,
        streetViewControl: false,
        mapTypeControl: false,
        fullscreenControl: false,
        gestureHandling: "cooperative",
      });
    }
    for (const d of drawn.current) {
      if (d.setMap) d.setMap(null);
      else d.map = null;
    }
    drawn.current = [];
    const bounds = new g.maps.LatLngBounds();
    const addMarker = (pos: LatLng, title: string, selected: boolean, onClick?: () => void, self = false) => {
      let m: GoogleNs;
      if (mapId && g.maps.marker?.AdvancedMarkerElement) {
        const pin = new g.maps.marker.PinElement({
          background: self ? "#2563eb" : selected ? "#111111" : "#e11d48",
          borderColor: "#ffffff",
          glyphColor: "#ffffff",
          scale: selected ? 1.25 : 1,
        });
        m = new g.maps.marker.AdvancedMarkerElement({
          map: map.current,
          position: pos,
          title,
          content: pin.element,
        });
        if (onClick) m.addListener("click", onClick);
      } else {
        m = new g.maps.Marker({
          map: map.current,
          position: pos,
          title,
          zIndex: selected ? 10 : 1,
          icon: self
            ? {
                path: g.maps.SymbolPath.CIRCLE,
                scale: 7,
                fillColor: "#2563eb",
                fillOpacity: 1,
                strokeColor: "#fff",
                strokeWeight: 2,
              }
            : undefined,
        });
        if (onClick) m.addListener("click", onClick);
      }
      drawn.current.push(m);
      bounds.extend(pos);
    };
    for (const p of pins)
      addMarker(p.position, p.title, p.id === selectedId, onSelect ? () => onSelect(p.id) : undefined);
    if (origin) addMarker(origin, "You", false, undefined, true);
    if (route?.length) {
      const line = new g.maps.Polyline({
        map: map.current,
        path: route,
        strokeColor: "#2563eb",
        strokeWeight: 5,
        strokeOpacity: 0.85,
      });
      drawn.current.push(line);
      for (const pt of route) bounds.extend(pt);
    }
    const count = pins.length + (origin ? 1 : 0);
    if (count > 1 || route?.length) map.current.fitBounds(bounds, 48);
    else if (count === 1) {
      map.current.setCenter(pins[0]?.position ?? origin);
      map.current.setZoom(15);
    }
  }, [g, pins, selectedId, onSelect, origin, route, mapId]);

  if (!hasKey) {
    return (
      <p className="map-off muted">
        The interactive map is not configured yet; places are listed below with directions in Google Maps.
      </p>
    );
  }
  if (failed) return <p className="notice error">{failed} The list below still works.</p>;
  return <div ref={el} className="map-canvas" style={{ height }} role="region" aria-label={label} />;
}
