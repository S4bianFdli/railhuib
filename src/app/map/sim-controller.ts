import * as maplibregl from "maplibre-gl";
import { pointAlong, buildGraph, resolveSegment, type Graph, type LngLat, type RouteResult } from "@/lib/sim/route";
import { trainStateAt, type SimStop } from "@/lib/sim/position";

type Trip = { id: string; trainNumber: string; trainName: string | null; category: string | null; baseS: number; stops: SimStop[] };

export type SimStatus = {
  phase: "idle" | "zoom_in" | "loading" | "running" | "none_running" | "error";
  running: number; // kereta yang berjalan menurut jadwal
  shown: number; // ditampilkan di peta
  unresolved: number; // berjalan tetapi rute/stasiunnya belum dapat dipetakan
};

const MIN_ZOOM = 8;
const MAX_MARKERS = 250;

/** Waktu layanan setempat (WIB, Asia/Jakarta) dalam detik & hari (0=Senin). */
function jakartaNow(ms: number) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jakarta", weekday: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(ms);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "0";
  const dow = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday"));
  return { s: Number(get("hour")) * 3600 + Number(get("minute")) * 60 + Number(get("second")), dow };
}

export class SimController {
  private trips: Trip[] = [];
  private graph: Graph | null = null;
  private trackIds = new Set<string>();
  private lines: LngLat[][] = [];
  private segCache = new Map<string, RouteResult>();
  private markers = new Map<string, { marker: maplibregl.Marker; el: HTMLElement }>();
  private timers: ReturnType<typeof setInterval>[] = [];
  private abort = new AbortController();
  private lastTracksKey = "";

  constructor(private map: maplibregl.Map, private onStatus: (s: SimStatus) => void) {}

  start() {
    this.timers.push(setInterval(() => this.tick(), 1000), setInterval(() => void this.refreshTrips(), 30000));
    this.map.on("moveend", this.onMove);
    void this.refreshTrips();
  }

  stop() {
    this.abort.abort();
    this.timers.forEach(clearInterval);
    this.map.off("moveend", this.onMove);
    this.markers.forEach((m) => m.marker.remove());
    this.markers.clear();
  }

  private onMove = () => void this.loadTracks();

  private async refreshTrips() {
    try {
      const n = jakartaNow(Date.now() + 60000); // sedikit ke depan agar KA yang berangkat <1 menit lagi ikut terambil
      const res = await fetch(`/api/gapeka/running?s=${Math.floor(n.s / 60) * 60}&d=${n.dow}`, { signal: this.abort.signal });
      if (!res.ok) throw new Error(String(res.status));
      this.trips = ((await res.json()) as { trips: Trip[] }).trips;
      await this.loadTracks();
      this.tick();
    } catch (e) {
      if ((e as Error).name !== "AbortError") this.onStatus({ phase: "error", running: 0, shown: 0, unresolved: 0 });
    }
  }

  private async loadTracks() {
    if (this.map.getZoom() < MIN_ZOOM || this.trips.length === 0) return;
    const b = this.map.getBounds();
    const padX = (b.getEast() - b.getWest()) * 0.25, padY = (b.getNorth() - b.getSouth()) * 0.25;
    const bbox = [b.getWest() - padX, b.getSouth() - padY, b.getEast() + padX, b.getNorth() + padY].map((x) => x.toFixed(3)).join(",");
    if (bbox === this.lastTracksKey) return;
    this.lastTracksKey = bbox;
    try {
      // toleransi kecil: pemangkasan besar dapat memutus sambungan antar potongan jalur
      const r = await fetch(`/api/tracks/geojson?bbox=${bbox}&tolerance=0.0001`, { signal: this.abort.signal });
      if (!r.ok) return;
      const fc = (await r.json()) as GeoJSON.FeatureCollection;
      let added = false;
      for (const f of fc.features) {
        const id = String((f.properties as { id?: string } | null)?.id ?? "");
        if (!id || this.trackIds.has(id)) continue;
        this.trackIds.add(id); added = true;
        const g = f.geometry;
        if (g.type === "LineString") this.lines.push(g.coordinates as LngLat[]);
        else if (g.type === "MultiLineString") for (const l of g.coordinates) this.lines.push(l as LngLat[]);
      }
      if (added || !this.graph) {
        this.graph = buildGraph(this.lines);
        this.segCache.clear(); // hasil negatif lama bisa keliru karena jalur belum termuat
      }
    } catch {
      /* dibatalkan/gagal: simulasi memakai jalur yang sudah ada */
    }
  }

  private segment(a: SimStop, b: SimStop): RouteResult {
    const k = `${a.station}>${b.station}`;
    const hit = this.segCache.get(k);
    if (hit) return hit;
    const res: RouteResult = this.graph
      ? resolveSegment(this.graph, a.lng !== null && a.lat !== null ? [a.lng, a.lat] : null, b.lng !== null && b.lat !== null ? [b.lng, b.lat] : null)
      : { status: "unresolved", reason: "NOT_ON_TRACK" };
    this.segCache.set(k, res);
    return res;
  }

  private tick() {
    if (this.map.getZoom() < MIN_ZOOM) {
      this.markers.forEach((m) => m.marker.remove());
      this.markers.clear();
      this.onStatus({ phase: "zoom_in", running: this.trips.length, shown: 0, unresolved: 0 });
      return;
    }
    const now = jakartaNow(Date.now());
    const view = this.map.getBounds();
    const seen = new Set<string>();
    let shown = 0, unresolved = 0;
    for (const t of this.trips) {
      const state = trainStateAt(t.stops, now.s + t.baseS);
      if (state.kind === "not_started" || state.kind === "finished") continue;
      let pos: LngLat | null = null;
      if (state.kind === "at_station") {
        const s = t.stops[state.stopIndex];
        if (s.lng !== null && s.lat !== null) pos = [s.lng, s.lat];
      } else {
        const a = t.stops[state.from], b = t.stops[state.to];
        const seg = this.segment(a, b);
        if (seg.status === "resolved") pos = pointAlong(seg.path, state.fraction);
      }
      if (!pos) { unresolved++; continue; }
      if (!view.contains(pos)) continue;
      if (shown >= MAX_MARKERS) continue;
      seen.add(t.id); shown++;
      let m = this.markers.get(t.id);
      if (!m) {
        const el = document.createElement("div");
        el.className = "sim-train";
        el.style.cssText = "display:flex;align-items:center;gap:4px;font:600 11px system-ui,sans-serif;color:#111;pointer-events:auto";
        const dot = document.createElement("span");
        dot.style.cssText = "width:12px;height:12px;border-radius:50%;background:#dc2626;border:2px solid #fff;box-shadow:0 0 0 1px #111";
        const label = document.createElement("span");
        label.textContent = `KA ${t.trainNumber}${t.trainName ? ` ${t.trainName}` : ""}`; // textContent: aman dari injeksi
        label.style.cssText = "background:#fff;padding:0 4px;border-radius:3px;box-shadow:0 0 0 1px #0003;white-space:nowrap";
        el.append(dot, label);
        el.title = "Posisi simulasi berdasarkan jadwal GAPEKA, bukan GPS";
        m = { marker: new maplibregl.Marker({ element: el, anchor: "left" }).setLngLat(pos).addTo(this.map), el };
        this.markers.set(t.id, m);
      }
      m.marker.setLngLat(pos);
    }
    for (const [id, m] of this.markers) if (!seen.has(id)) { m.marker.remove(); this.markers.delete(id); }
    this.onStatus({ phase: this.trips.length ? "running" : "none_running", running: this.trips.length, shown, unresolved });
  }
}
