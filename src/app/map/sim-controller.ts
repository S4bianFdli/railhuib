import * as maplibregl from "maplibre-gl";
import { pointAlong, type LngLat } from "@/lib/sim/route";
import { composePath, decodeRunning, shouldUseLite, type Geoms, type RunningV2 } from "@/lib/sim/legs";
import { SimClock, wibParts, fromWib, dayStartMs } from "@/lib/sim/clock";
import { classifyTrain, datasetAvailability, type Availability, type Status } from "@/lib/sim/state";
import { filterTrains, instanceKey, overlappingNumbers, serviceDayStart, sortTrains, type TrainFilter, type TrainItem } from "@/lib/sim/filter";

export type ActiveMeta = { name: string; gapeka_label: string | null; effective_from: string | null; effective_until: string | null; tripCount: number };
export type SimStatus = {
  phase: "idle" | "zoom_in" | "loading" | "running" | "none_running" | "error";
  running: number; // KA yang sedang berjalan menurut jadwal (di stasiun / dalam perjalanan / rute belum terselesaikan)
  shown: number; // ditampilkan di peta
  unresolved: number; // berjalan tetapi rutenya BELUM tervalidasi (tidak digambar)
  loadingRoutes?: number;
  total?: number; // jumlah KA berjalan menurut server (bisa > running bila terpotong)
  truncated?: boolean;
  lite?: boolean;
  clock?: { ms: number; date: string; s: number; playing: boolean; speed: number; live: boolean };
  counts?: Record<Status, number>;
  loaded?: number; // jumlah instans perjalanan di jendela waktu yang dimuat
  active?: ActiveMeta | null;
  availability?: Availability;
  overlap?: string[];
  selectedKey?: string | null;
};

const MIN_ZOOM = 8;
const LITE_KEY = "railhub.lite";
const CFG = {
  normal: { maxMarkers: 250, tickMs: 1000, labels: true },
  lite: { maxMarkers: 60, tickMs: 3000, labels: false },
};
const GEOM_CACHE_MAX = 600;
const FETCH_BATCH = 100;
const BACK_S = 1800;
const EMPTY: Record<Status, number> = { scheduled: 0, at_station: 0, in_transit: 0, completed: 0, unresolved_route: 0, data_unavailable: 0 };

function readLiteOverride(): "1" | "0" | null {
  try { const v = localStorage.getItem(LITE_KEY); return v === "1" || v === "0" ? v : null; } catch { return null; }
}
export function detectLite(): boolean {
  const nav = navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string }; deviceMemory?: number };
  return shouldUseLite({
    override: readLiteOverride(), saveData: nav.connection?.saveData, effectiveType: nav.connection?.effectiveType,
    deviceMemory: nav.deviceMemory, cores: navigator.hardwareConcurrency,
  });
}

type Item = TrainItem & { startS: number; endS: number };
const sameSecond = (a: SimStatus, b: SimStatus) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Schedule-Based Simulation berpenggerak jam simulasi. Posisi dihitung dari jadwal GAPEKA dan digerakkan SEPANJANG
 * geometri rute yang sudah dicocokkan & divalidasi di server. Klien tidak mencari rute sendiri dan tidak menggambar garis
 * pengganti. BUKAN GPS. Tidak ada status "terlambat".
 */
export class SimController {
  readonly clock = new SimClock();
  private items = new Map<string, Item>();
  private text = new Map<string, string>();
  private total = 0;
  private truncated = false;
  private cover: { from: number; to: number } | null = null; // jendela waktu simulasi (ms) yang sudah dimuat
  private fetching = false;
  private fetchErr = false;
  private active: ActiveMeta | null | undefined;
  private geoms: Geoms = new Map();
  private pending = new Set<string>();
  private composed = new Map<string, LngLat[]>();
  private markers = new Map<string, { marker: maplibregl.Marker; label: HTMLElement; dot: HTMLElement }>();
  private abort = new AbortController();
  private lite = detectLite();
  private last: SimStatus | null = null;
  private selected: string | null = null;
  private selLegs = new Map<number, string>();
  private tickTimer: ReturnType<typeof setInterval> | null = null;

  constructor(private map: maplibregl.Map, private onStatus: (s: SimStatus) => void) {}

  get isLite() { return this.lite; }
  setLite(v: boolean | null) {
    try { if (v === null) localStorage.removeItem(LITE_KEY); else localStorage.setItem(LITE_KEY, v ? "1" : "0"); } catch { /* penyimpanan tidak tersedia */ }
    this.lite = v ?? detectLite();
    this.restartTick();
    this.tick();
  }

  // ---- kendali jam (dipanggil UI)
  play() { this.clock.play(); this.tick(); }
  pause() { this.clock.pause(); this.tick(); }
  setSpeed(x: number) { this.clock.setSpeed(x); this.tick(); }
  goLive() { this.clock.goLive(); this.tick(); }
  setDate(date: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    const p = wibParts(this.clock.now());
    this.clock.setTime(fromWib(date, 0, 0, p.s));
    this.tick();
  }
  /** Ubah jam pada tanggal simulasi saat ini (detik dalam hari, 0..86399). */
  setTimeOfDay(s: number) {
    if (!(s >= 0 && s <= 86399)) return;
    this.clock.setTime(dayStartMs(wibParts(this.clock.now()).date) + s * 1000);
    this.tick();
  }

  // ---- daftar & pilihan (dipanggil UI)
  list(f: TrainFilter): TrainItem[] { return sortTrains(filterTrains([...this.items.values()], f, this.text)); }
  get(key: string): TrainItem | undefined { return this.items.get(key); }
  categories(): string[] { return [...new Set([...this.items.values()].map((i) => i.trip.category ?? ""))].filter(Boolean).sort(); }
  regions(): string[] { return [...new Set([...this.items.values()].map((i) => i.trip.region ?? ""))].filter(Boolean).sort(); }
  select(key: string | null) {
    this.selected = key && this.items.has(key) ? key : null;
    this.drawRoute();
    this.tick();
  }
  focus(key: string) {
    const it = this.items.get(key);
    if (!it) return;
    const pts = [it.info.prev, it.info.next, it.info.current].filter((i): i is number => i !== null).map((i) => it.trip.stops[i]).filter((s) => s.lng !== null && s.lat !== null);
    if (!pts.length) return;
    this.map.easeTo({ center: [pts.reduce((a, s) => a + s.lng!, 0) / pts.length, pts.reduce((a, s) => a + s.lat!, 0) / pts.length], zoom: Math.max(this.map.getZoom(), 9) });
  }

  start() {
    this.map.addSource("sim-route", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    this.map.addLayer({
      id: "sim-route-line", type: "line", source: "sim-route",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#dc2626", "line-width": 4, "line-opacity": 0.8 },
    });
    this.restartTick();
    this.map.on("moveend", this.onMove);
    void this.loadActive();
    this.tick();
  }

  stop() {
    this.abort.abort();
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.map.off("moveend", this.onMove);
    this.markers.forEach((m) => m.marker.remove());
    this.markers.clear();
  }

  private restartTick() {
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.tickTimer = setInterval(() => this.tick(), (this.lite ? CFG.lite : CFG.normal).tickMs);
  }
  private onMove = () => this.tick();

  private async loadActive() {
    try {
      const r = await fetch("/api/gapeka/active", { signal: this.abort.signal });
      if (!r.ok) throw new Error();
      this.active = ((await r.json()) as { active: ActiveMeta | null }).active;
    } catch { if (!this.abort.signal.aborted) this.active = undefined; return; }
    this.tick();
  }

  /** Muat jendela perjalanan di sekitar waktu simulasi bila waktu keluar dari jendela yang sudah dimuat. */
  private ensureWindow(simMs: number) {
    const speed = this.clock.speed;
    const ahead = Math.min(21600, Math.max(1800, Math.round(speed * 120)));
    const c = this.cover;
    const need = !c || simMs < c.from || simMs > c.to - (ahead * 1000) / 4;
    if (!need || this.fetching) return;
    void this.fetchWindow(simMs, ahead);
  }

  private async fetchWindow(simMs: number, ahead: number) {
    this.fetching = true;
    const p = wibParts(simMs);
    const day = dayStartMs(p.date);
    try {
      const res = await fetch(`/api/gapeka/window?s=${p.s}&d=${p.dow}&ahead=${ahead}&back=${BACK_S}`, { signal: this.abort.signal });
      if (!res.ok) throw new Error(String(res.status));
      const d = decodeRunning((await res.json()) as RunningV2);
      const next = new Map<string, Item>();
      for (const t of d.trips) {
        const ds = serviceDayStart(day, t.baseS);
        const key = instanceKey(t.id, ds);
        if (next.has(key)) continue; // tak ada entitas ganda
        const timed = t.stops.map((s) => s.arr ?? s.dep).filter((x): x is number => x !== null);
        const first = t.stops.find((s) => (s.dep ?? s.arr) !== null);
        next.set(key, {
          key, trip: t, dayStartMs: ds, info: classifyTrain(t.stops, 0, this.geoms, { ok: true }),
          startS: first ? (first.dep ?? first.arr)! : Infinity, endS: timed.length ? Math.max(...timed) : -Infinity,
        });
      }
      if (this.selected && !next.has(this.selected)) { const old = this.items.get(this.selected); if (old) next.set(old.key, old); }
      this.items = next;
      this.total = d.total; this.truncated = d.truncated;
      this.cover = { from: simMs - BACK_S * 1000, to: simMs + ahead * 1000 };
      this.composed.clear();
      this.fetchErr = false;
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      this.fetchErr = true;
      this.cover = { from: simMs, to: simMs + 15_000 }; // jangan memberondong server; coba lagi sebentar lagi
    } finally { this.fetching = false; }
    this.tick();
  }

  private emit(s: SimStatus) {
    if (this.last && sameSecond(this.last, s)) return;
    this.last = s;
    this.onStatus(s);
  }

  private async fetchGeoms(ids: string[]) {
    const todo = ids.filter((i) => !this.geoms.has(i) && !this.pending.has(i));
    if (!todo.length) return; // semua sudah dimuat/sedang dimuat: jangan memicu gambar ulang (hindari rekursi)
    for (let i = 0; i < todo.length; i += FETCH_BATCH) {
      const batch = todo.slice(i, i + FETCH_BATCH);
      batch.forEach((x) => this.pending.add(x));
      try {
        const r = await fetch(`/api/routes/geometry?ids=${batch.join(",")}`, { signal: this.abort.signal });
        if (!r.ok) throw new Error(String(r.status));
        const routes = ((await r.json()) as { routes: Record<string, { c: LngLat[] }> }).routes;
        if (this.geoms.size > GEOM_CACHE_MAX) { this.geoms.clear(); this.composed.clear(); }
        for (const id of batch) this.geoms.set(id, routes[id]?.c ?? null);
        batch.forEach((x) => this.pending.delete(x));
      } catch {
        setTimeout(() => batch.forEach((x) => this.pending.delete(x)), 15000);
      }
    }
    this.drawRoute();
    this.tick();
  }

  /** Gambar rute lengkap KA terpilih: hanya ruas tervalidasi; ruas yang belum terselesaikan TIDAK diisi garis pengganti. */
  private drawRoute() {
    const src = this.map.getSource("sim-route") as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    const it = this.selected ? this.items.get(this.selected) : null;
    if (!it) { src.setData({ type: "FeatureCollection", features: [] }); return; }
    const stops = it.trip.stops, need: string[] = [], lines: LngLat[][] = [];
    for (let i = 0; i < stops.length - 1; i++) {
      if (stops[i].station === stops[i + 1].station || !stops[i].m) continue;
      const g = this.geoms.get(stops[i].m!);
      if (g === undefined) need.push(stops[i].m!);
      else if (g) lines.push(stops[i].rev ? [...g].reverse() : g);
    }
    src.setData({ type: "Feature", properties: {}, geometry: { type: "MultiLineString", coordinates: lines } });
    if (need.length) void this.fetchGeoms(need);
  }

  private tick() {
    const simMs = this.clock.now();
    const wp = wibParts(simMs);
    this.ensureWindow(simMs);
    const avail = datasetAvailability(this.active === undefined ? { effectiveFrom: null, effectiveUntil: null } : this.active ? { effectiveFrom: this.active.effective_from, effectiveUntil: this.active.effective_until } : null, wp.date);

    const counts = { ...EMPTY };
    const cfg = this.lite ? CFG.lite : CFG.normal;
    const zoomOk = this.map.getZoom() >= MIN_ZOOM;
    const view = this.map.getBounds();
    const seen = new Set<string>();
    const need = new Set<string>();
    let shown = 0, loading = 0;

    // klasifikasi: hanya dihitung ulang bila perlu (KA yang belum berangkat / sudah selesai tak dihitung tiap tik)
    for (const it of this.items.values()) {
      const t = (simMs - it.dayStartMs) / 1000;
      const prev = it.info.status;
      if (avail.ok && prev === "scheduled" && t < it.startS) { counts.scheduled++; continue; }
      if (avail.ok && prev === "completed" && t > it.endS) { counts.completed++; continue; }
      it.info = classifyTrain(it.trip.stops, t, this.geoms, avail);
      counts[it.info.status]++;
    }

    // penggambaran
    if (zoomOk && avail.ok) {
      const draw = (it: Item, pos: LngLat | null, force: boolean) => {
        if (!pos || (!force && (!view.contains(pos) || shown >= cfg.maxMarkers))) return;
        seen.add(it.key); shown++;
        const text = `KA ${it.trip.trainNumber}${it.trip.trainName ? ` ${it.trip.trainName}` : ""}`;
        let m = this.markers.get(it.key);
        if (!m) {
          const el = document.createElement("div");
          el.style.cssText = "display:flex;align-items:center;gap:4px;font:600 11px system-ui,sans-serif;color:#111;pointer-events:auto;cursor:pointer";
          const dot = document.createElement("span");
          dot.style.cssText = "width:12px;height:12px;border-radius:50%;background:#dc2626;border:2px solid #fff;box-shadow:0 0 0 1px #111";
          const label = document.createElement("span");
          label.textContent = text;
          label.style.cssText = "background:#fff;padding:0 4px;border-radius:3px;box-shadow:0 0 0 1px #0003;white-space:nowrap";
          el.append(dot, label);
          el.title = `${text} — posisi simulasi berdasarkan jadwal GAPEKA, bukan GPS`;
          el.dataset.key = it.key;
          el.addEventListener("click", (e) => { e.stopPropagation(); this.select(it.key); });
          m = { marker: new maplibregl.Marker({ element: el, anchor: "left" }).setLngLat(pos).addTo(this.map), label, dot };
          this.markers.set(it.key, m);
        }
        m.label.style.display = cfg.labels || it.key === this.selected ? "" : "none";
        m.dot.style.background = it.key === this.selected ? "#1d4ed8" : "#dc2626";
        m.marker.setLngLat(pos);
      };
      const ordered = [...this.items.values()].filter((i) => i.info.status === "in_transit" || i.info.status === "at_station");
      ordered.sort((a, b) => (a.key === this.selected ? -1 : b.key === this.selected ? 1 : 0));
      for (const it of ordered) {
        const info = it.info, stops = it.trip.stops, force = it.key === this.selected;
        let pos: LngLat | null = null;
        if (info.status === "at_station") {
          const s = stops[info.current!];
          pos = [s.lng!, s.lat!]; // di stasiun: koordinat stasiun (status sudah memastikan ruas di sebelahnya valid)
        } else {
          const a = stops[info.from!], b = stops[info.to!];
          const near = force || [a, b].some((s) => view.contains([s.lng!, s.lat!])) || view.contains([(a.lng! + b.lng!) / 2, (a.lat! + b.lat!) / 2]);
          const ck = `${it.key}:${info.from}:${info.to}`;
          let path = this.composed.get(ck);
          if (!path) {
            const c = composePath(stops, info.from!, info.to!, this.geoms);
            if (c.status === "ok") { path = c.path; this.composed.set(ck, path); }
            else if (c.status === "missing") { if (near) c.ids.forEach((i) => need.add(i)); loading++; }
          }
          if (path) pos = pointAlong(path, info.fraction!);
        }
        draw(it, pos, force);
      }
    }
    for (const [k, m] of this.markers) if (!seen.has(k)) { m.marker.remove(); this.markers.delete(k); }
    if (need.size) void this.fetchGeoms([...need]);

    const running = counts.in_transit + counts.at_station + counts.unresolved_route;
    const phase: SimStatus["phase"] = this.fetchErr ? "error" : !this.cover ? "loading" : !zoomOk ? "zoom_in" : this.items.size === 0 || running === 0 ? "none_running" : "running";
    const ov = overlappingNumbers([...this.items.values()]);
    this.emit({
      phase, running, shown, unresolved: counts.unresolved_route, loadingRoutes: loading, lite: this.lite, total: this.total, truncated: this.truncated,
      clock: { ms: Math.floor(simMs / 1000) * 1000, date: wp.date, s: wp.s, playing: this.clock.playing, speed: this.clock.speed, live: this.clock.live },
      counts, loaded: this.items.size, active: this.active ?? null, availability: avail, overlap: ov, selectedKey: this.selected,
    });
  }
}

/** Aksi yang dipakai panel UI (menjaga komponen tetap tak bergantung pada instance peta). */
export type SimActions = {
  play(): void; pause(): void; setSpeed(x: number): void; goLive(): void;
  setDate(d: string): void; setTimeOfDay(s: number): void;
  list(f: TrainFilter): TrainItem[]; get(key: string): TrainItem | undefined;
  categories(): string[]; regions(): string[];
  select(key: string | null): void; focus(key: string): void;
  setLite(v: boolean | null): void;
};
export const simActionsFrom = (get: () => SimController | null): SimActions => ({
  play: () => get()?.play(), pause: () => get()?.pause(), setSpeed: (x) => get()?.setSpeed(x), goLive: () => get()?.goLive(),
  setDate: (d) => get()?.setDate(d), setTimeOfDay: (s) => get()?.setTimeOfDay(s),
  list: (f) => get()?.list(f) ?? [], get: (k) => get()?.get(k),
  categories: () => get()?.categories() ?? [], regions: () => get()?.regions() ?? [],
  select: (k) => get()?.select(k), focus: (k) => get()?.focus(k), setLite: (v) => get()?.setLite(v),
});
