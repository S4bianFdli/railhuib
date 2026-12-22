"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import * as maplibregl from "maplibre-gl";
import { useCallback, useEffect, useRef, useState } from "react";
import { MapPanel, type StationItem } from "./map-panel";
import { SimController, simActionsFrom, type SimStatus } from "./sim-controller";

maplibregl.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");

// Pusat & batas awal Indonesia.
const INDONESIA_BOUNDS: [[number, number], [number, number]] = [[94.5, -11.5], [141.5, 6.5]];

type Props = Record<string, string | null>;

function popupNode(p: Props): HTMLElement {
  const el = document.createElement("div");
  el.style.cssText = "font:13px/1.4 system-ui,sans-serif;color:#111;max-width:240px";
  const add = (tag: string, text: string, css = "") => {
    const n = document.createElement(tag);
    n.textContent = text; // textContent: aman dari injeksi HTML
    if (css) n.style.cssText = css;
    el.appendChild(n);
  };
  add("strong", p.name ?? "(tanpa nama)", "display:block;font-size:14px");
  const meta = [p.code, p.id].filter(Boolean).join(" · ");
  if (meta) add("div", meta, "color:#555");
  if (p.province) add("div", p.province);
  if (p.daop) add("div", p.daop);
  if (p.status) add("div", `Status: ${p.status}`);
  add(
    "div",
    p.verification === "verified" ? "Terverifikasi" : "Belum terverifikasi",
    "margin-top:4px;font-size:12px;color:" + (p.verification === "verified" ? "#166534" : "#92400e"),
  );
  return el;
}

export function StationMap() {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const simRef = useRef<SimController | null>(null);
  // eslint-disable-next-line react-hooks/refs -- ref hanya dibaca di dalam handler (saat aksi dipanggil), bukan saat render
  const [simActions] = useState(() => simActionsFrom(() => simRef.current));
  const [stations, setStations] = useState<StationItem[]>([]);
  const [state, setState] = useState<{ phase: "loading" | "ready" | "error"; count: number; message?: string }>({
    phase: "loading",
    count: 0,
  });

  const [sim, setSim] = useState<SimStatus>({ phase: "idle", running: 0, shown: 0, unresolved: 0 });

  useEffect(() => {
    if (!container.current) return;
    const map = new maplibregl.Map({
      container: container.current,
      style: {
        version: 8,
        sources: {
          osm: {
            type: "raster",
            tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
            tileSize: 256,
            maxzoom: 19,
            attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
          },
        },
        layers: [{ id: "osm", type: "raster", source: "osm" }],
      },
      bounds: INDONESIA_BOUNDS,
      fitBoundsOptions: { padding: 20 },
      maxBounds: [[85, -20], [150, 15]],
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    mapRef.current = map;

    const ctrl = new AbortController();
    const simCtl = new SimController(map, setSim);
    simRef.current = simCtl;
    map.on("load", async () => {
      try {
        const res = await fetch("/api/stations/geojson", { signal: ctrl.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const fc = (await res.json()) as GeoJSON.FeatureCollection;
        map.addSource("tracks", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
        map.addLayer({
          id: "tracks-line", type: "line", source: "tracks",
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": "#374151",
            "line-width": ["interpolate", ["linear"], ["zoom"], 5, 1, 10, 2.5, 14, 4],
            "line-dasharray": [2, 1],
          },
        });
        let trackCtrl: AbortController | null = null;
        const loadTracks = async () => {
          const zoom = map.getZoom();
          const src = map.getSource("tracks") as maplibregl.GeoJSONSource | undefined;
          if (!src) return;
          if (zoom < 6) {
            src.setData({ type: "FeatureCollection", features: [] });
            return;
          }
          trackCtrl?.abort();
          trackCtrl = new AbortController();
          const b = map.getBounds();
          const tolerance = (360 / (256 * Math.pow(2, zoom))) * 1.5; // ~1,5 piksel dalam derajat
          const qs = new URLSearchParams({
            bbox: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].map((n) => n.toFixed(5)).join(","),
            tolerance: tolerance.toFixed(6),
          });
          try {
            const r = await fetch(`/api/tracks/geojson?${qs}`, { signal: trackCtrl.signal });
            if (r.ok) src.setData((await r.json()) as GeoJSON.FeatureCollection);
          } catch {
            /* dibatalkan atau gagal: jalur dibiarkan seperti sebelumnya */
          }
        };
        map.on("moveend", loadTracks);
        void loadTracks();

        map.addSource("stations", { type: "geojson", data: fc, cluster: true, clusterRadius: 45, clusterMaxZoom: 11 });
        map.addLayer({
          id: "clusters", type: "circle", source: "stations", filter: ["has", "point_count"],
          paint: {
            "circle-color": "#1d4ed8", "circle-opacity": 0.85, "circle-stroke-color": "#fff", "circle-stroke-width": 2,
            "circle-radius": ["step", ["get", "point_count"], 14, 25, 18, 100, 24],
          },
        });
        map.addLayer({
          id: "cluster-count", type: "symbol", source: "stations", filter: ["has", "point_count"],
          layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 12 },
          paint: { "text-color": "#fff" },
        });
        map.addLayer({
          id: "station-points", type: "circle", source: "stations", filter: ["!", ["has", "point_count"]],
          paint: {
            "circle-radius": 6, "circle-color": "#f59e0b", "circle-stroke-color": "#111", "circle-stroke-width": 1.5,
          },
        });

        map.on("click", "clusters", async (e) => {
          const f = e.features?.[0];
          if (!f) return;
          const src = map.getSource("stations") as maplibregl.GeoJSONSource;
          const zoom = await src.getClusterExpansionZoom(f.properties.cluster_id as number);
          map.easeTo({ center: (f.geometry as GeoJSON.Point).coordinates as [number, number], zoom });
        });
        map.on("click", "station-points", (e) => {
          const f = e.features?.[0];
          if (!f) return;
          new maplibregl.Popup({ offset: 10 })
            .setLngLat((f.geometry as GeoJSON.Point).coordinates as [number, number])
            .setDOMContent(popupNode(f.properties as Props))
            .addTo(map);
        });
        for (const layer of ["clusters", "station-points"]) {
          map.on("mouseenter", layer, () => (map.getCanvas().style.cursor = "pointer"));
          map.on("mouseleave", layer, () => (map.getCanvas().style.cursor = ""));
        }
        setStations(
          fc.features.map((f) => {
            const p = f.properties as Props;
            const [lng, lat] = (f.geometry as GeoJSON.Point).coordinates;
            return { id: String(p.id), name: String(p.name ?? ""), code: p.code ?? null, province: p.province ?? null, lng, lat, props: p };
          }),
        );
        setState({ phase: "ready", count: fc.features.length });
        simCtl.start();
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
        setState({ phase: "error", count: 0, message: "Gagal memuat data stasiun." });
      }
    });

    return () => {
      ctrl.abort();
      simCtl.stop();
      simRef.current = null;
      mapRef.current = null;
      map.remove();
    };
  }, []);

  const openStation = useCallback((s: StationItem) => {
    const map = mapRef.current;
    if (!map) return;
    map.flyTo({ center: [s.lng, s.lat], zoom: Math.max(map.getZoom(), 13) });
    new maplibregl.Popup({ offset: 10 }).setLngLat([s.lng, s.lat]).setDOMContent(popupNode(s.props)).addTo(map);
  }, []);

  return (
    <div className="relative flex-1">
      <div className="absolute inset-0">
        <div ref={container} className="h-full w-full" />
      </div>
      <MapPanel phase={state.phase} stations={stations} onSelect={openStation} sim={sim} actions={simActions} />
    </div>
  );
}
