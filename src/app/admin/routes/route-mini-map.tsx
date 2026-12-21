"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import * as maplibregl from "maplibre-gl";
import { useEffect, useRef } from "react";

maplibregl.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");

type P = [number, number];
export function RouteMiniMap({ path, from, to, usable }: { path: P[] | null; from: { lng: number | null; lat: number | null; name: string }; to: { lng: number | null; lat: number | null; name: string }; usable: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const pts: P[] = [];
    if (from.lng != null && from.lat != null) pts.push([from.lng, from.lat]);
    if (to.lng != null && to.lat != null) pts.push([to.lng, to.lat]);
    if (path) pts.push(...path);
    const map = new maplibregl.Map({
      container: ref.current,
      style: {
        version: 8,
        sources: { osm: { type: "raster", tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"], tileSize: 256, maxzoom: 19, attribution: "© OpenStreetMap contributors" } },
        layers: [{ id: "osm", type: "raster", source: "osm" }],
      },
      center: pts[0] ?? [118, -2], zoom: pts.length ? 9 : 4,
    });
    map.on("load", () => {
      if (path && path.length > 1) {
        map.addSource("route", { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: path } } });
        map.addLayer({ id: "route", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": usable ? "#1d4ed8" : "#d97706", "line-width": 4, "line-dasharray": usable ? [1, 0] : [2, 1.5] } });
      }
      if (pts.length) {
        const b = new maplibregl.LngLatBounds(pts[0], pts[0]);
        pts.forEach((p) => b.extend(p));
        map.fitBounds(b, { padding: 40, maxZoom: 14, duration: 0 });
      }
    });
    for (const [s, color] of [[from, "#166534"], [to, "#991b1b"]] as const) {
      if (s.lng != null && s.lat != null) new maplibregl.Marker({ color }).setLngLat([s.lng, s.lat]).setPopup(new maplibregl.Popup().setText(s.name)).addTo(map);
    }
    return () => map.remove();
  }, [path, from, to, usable]);
  return <div className="relative h-72 w-full overflow-hidden rounded-md border border-zinc-300 dark:border-zinc-700"><div ref={ref} className="h-full w-full" /></div>;
}
