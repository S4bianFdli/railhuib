"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import * as maplibregl from "maplibre-gl";
import { useCallback, useEffect, useRef, useState } from "react";
import { addMapIcons } from "./icons";
import { MapPanel, type StationItem } from "./map-panel";
import { setStationDirectory } from "@/lib/sim/label";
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
  if (p.id && /^STA-\d+$/.test(p.id)) {
    const a = document.createElement("a");
    a.href = `/stasiun/${p.id}`;
    a.textContent = "Lihat jadwal stasiun →";
    a.style.cssText = "display:inline-block;margin-top:6px;font-weight:600;color:#0369a1";
    el.appendChild(a);
  }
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
        addMapIcons(map);
        map.addSource("tracks", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
        const lineW: maplibregl.ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 5, 1.5, 8, 2.5, 12, 4, 16, 6];
        map.addLayer({
          id: "tracks-casing", type: "line", source: "tracks",
          layout: { "line-cap": "butt", "line-join": "round" },
          paint: { "line-color": "#1f2937", "line-width": lineW },
        });
        map.addLayer({
          id: "tracks-line", type: "line", source: "tracks",
          layout: { "line-cap": "butt", "line-join": "round" },
          paint: {
            "line-color": "#ffffff",
            "line-width": ["interpolate", ["linear"], ["zoom"], 5, 0.6, 8, 1.2, 12, 2, 16, 3],
            "line-dasharray": [3, 3],
          },
        });
        let trackCtrl: AbortController | null = null;
        let loaded: { w: number; s: number; e: number; n: number; z: number } | null = null;
        let debounce: ReturnType<typeof setTimeout> | null = null;
        const loadTracks = async () => {
          const zoom = map.getZoom();
          const src = map.getSource("tracks") as maplibregl.GeoJSONSource | undefined;
          if (!src) return;
          if (zoom < 6) {
            if (loaded) src.setData({ type: "FeatureCollection", features: [] });
            loaded = null;
            return;
          }
          const zi = Math.min(Math.floor(zoom), 15); // zoom bulat: parameter permintaan identik antar pengguna -> cache CDN efektif
          const b = map.getBounds();
          // sudah tercakup oleh kotak yang termuat pada zoom bulat yang sama: tidak perlu permintaan baru
          if (loaded && loaded.z === zi && b.getWest() >= loaded.w && b.getEast() <= loaded.e && b.getSouth() >= loaded.s && b.getNorth() <= loaded.n) return;
          // kotak dibulatkan keluar ke grid (sel) sehingga permintaan dapat dipakai ulang; ditambah bantalan agar geser tak memicu muat ulang
          const cell = 360 / Math.pow(2, zi) * 2;
          const snapDown = (v: number) => Math.floor(v / cell) * cell;
          const snapUp = (v: number) => Math.ceil(v / cell) * cell;
          const box = { w: snapDown(b.getWest()), s: snapDown(b.getSouth()), e: snapUp(b.getEast()), n: snapUp(b.getNorth()), z: zi };
          const tolerance = (360 / (256 * Math.pow(2, zi))) * 1.5;
          const qs = new URLSearchParams({
            bbox: [box.w, box.s, box.e, box.n].map((n) => n.toFixed(4)).join(","),
            tolerance: tolerance.toFixed(6),
            zoom: String(zi),
          });
          trackCtrl?.abort();
          trackCtrl = new AbortController();
          try {
            const r = await fetch(`/api/tracks/geojson?${qs}`, { signal: trackCtrl.signal });
            if (r.ok) { src.setData((await r.json()) as GeoJSON.FeatureCollection); loaded = box; }
          } catch {
            /* dibatalkan atau gagal: jalur dibiarkan seperti sebelumnya */
          }
        };
        const scheduleTracks = () => { if (debounce) clearTimeout(debounce); debounce = setTimeout(() => void loadTracks(), 220); };
        map.on("moveend", scheduleTracks);
        void loadTracks();

        map.addSource("stations", { type: "geojson", data: fc });
        map.addLayer({
          id: "station-points", type: "symbol", source: "stations",
          layout: {
            "icon-image": "icon-station",
            "icon-size": ["interpolate", ["linear"], ["zoom"], 4, 0.45, 8, 0.7, 12, 0.95, 16, 1.2],
            "icon-allow-overlap": ["step", ["zoom"], false, 9, true],
          },
        });
        map.addLayer({
          id: "station-labels", type: "symbol", source: "stations", minzoom: 10,
          layout: { "text-field": ["get", "name"], "text-size": 11, "text-offset": [0, 1.4], "text-anchor": "top", "text-optional": true },
          paint: { "text-color": "#111", "text-halo-color": "#fff", "text-halo-width": 1.5 },
        });

        map.on("click", "station-points", (e) => {
          const f = e.features?.[0];
          if (!f) return;
          // bila ada ikon kereta di titik yang sama, klik itu milik kereta (kartu kereta tidak boleh tertimpa popup stasiun)
          const pad = 14;
          const hit = map.queryRenderedFeatures([[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]], { layers: ["sim-trains-dot"] });
          if (hit.length) return;
          new maplibregl.Popup({ offset: 10 })
            .setLngLat((f.geometry as GeoJSON.Point).coordinates as [number, number])
            .setDOMContent(popupNode(f.properties as Props))
            .addTo(map);
        });
        for (const layer of ["station-points"]) {
          map.on("mouseenter", layer, () => (map.getCanvas().style.cursor = "pointer"));
          map.on("mouseleave", layer, () => (map.getCanvas().style.cursor = ""));
        }
        setStationDirectory(fc.features.map((f) => { const p = f.properties as Props; return { id: String(p.id), name: String(p.name ?? ""), code: p.code ?? null }; }));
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
