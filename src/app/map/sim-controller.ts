import * as maplibregl from "maplibre-gl";
import { pointAlong, pathLength, type LngLat } from "@/lib/sim/route";
import { stationLabel } from "@/lib/sim/label";
import { ensurePhotoIcon } from "./icons";
import { composePath, decodeRunning, shouldUseLite, type Geoms, type RunningV2 } from "@/lib/sim/legs";
import { SimClock, wibParts, fromWib, dayStartMs } from "@/lib/sim/clock";
import { classifyTrain, datasetAvailability, type Availability, type Status } from "@/lib/sim/state";
import { backoffMs, HttpError } from "@/lib/sim/net";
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
  /** Rincian KA terpilih yang dihitung dari jadwal (bukan GPS). */
  selectedDetail?: { speedKmh: number | null; nextName: string | null; nextEtaS: number | null } | null;
};

const MIN_ZOOM = 8;
const LITE_KEY = "railhub.lite";
const CFG = {
  // maxMarkers = titik kereta pada lapisan GPU (murah); labelMax = penanda DOM berlabel (mahal di perangkat lemah). KA terpilih selalu berlabel.
  normal: { maxMarkers: 400, labelMax: 40, tickMs: 1000 },
  lite: { maxMarkers: 120, labelMax: 0, tickMs: 3000 },
};
const GEOM_CACHE_MAX = 600;
const COMPOSED_CACHE_MAX = 3000; // jalur gabungan per ruas; dibatasi agar RAM tidak tumbuh pada simulasi panjang
const FETCH_TIMEOUT_MS = 12_000; // koneksi lambat/macet: jangan menggantung selamanya
const ACTIVE_RECHECK_MS = 60_000; // dataset GAPEKA aktif dapat berganti saat halaman terbuka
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
type Mk = { marker: maplibregl.Marker; label: HTMLElement; dot: HTMLElement; lng: number; lat: number; labelOn: boolean; sel: boolean };

async function getJson<T>(url: string, outer: AbortSignal): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(new DOMException("timeout", "TimeoutError")), FETCH_TIMEOUT_MS);
  const onAbort = () => ctl.abort();
  outer.addEventListener("abort", onAbort, { once: true });
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) { const ra = Number(r.headers.get("Retry-After")); throw new HttpError(r.status, Number.isFinite(ra) && ra > 0 ? ra : null); }
    return (await r.json()) as T;
  } finally { clearTimeout(timer); outer.removeEventListener("abort", onAbort); }
}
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
  private markers = new Map<string, Mk>();
  private abort = new AbortController();
  private lite = detectLite();
  private last: SimStatus | null = null;
  private dotSig = "";
  private selected: string | null = null;
  private selLegs = new Map<number, string>();
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private activeTimer: ReturnType<typeof setInterval> | null = null;
  private activeKey: string | null | undefined; // identitas dataset aktif yang sedang dipakai (public_id|activated_at)
  private winFail = 0; // kegagalan beruntun muat jendela (untuk backoff)
  private geoFail = 0;
  private geoRetryAt = 0;
  private hidden = false;
  private popup: maplibregl.Popup | null = null;
  private popupBody: HTMLElement | null = null;
  private detail: SimStatus["selectedDetail"] = null;
  private icons = new Map<string, string>();
  private saranaText = new Map<string, string>();
  private saranaInfo = new Map<string, { unit: string; series: string | null; livery: string | null; scope: string | null; kind: string; rule?: boolean }>();
  private tripStatus = new Map<string, { kind: string; minutes: number; note: string | null; date: string }>();
  private saranaPhoto = new Map<string, { url: string; credit: string | null }>();
  private iconVer = 0;
  private onSarana = () => { void this.loadSarana(true); };
  private sarTimer: ReturnType<typeof setInterval> | null = null;

  /** Ikon per nomor KA (4 langkah, dihitung di database): sensus → unit terdaftar berlivery khusus? → ya: foto livery itu; tidak: foto livery biasa → tanpa foto: ikon kereta biasa. Kredit foto ikut ditampilkan di kartu kereta. */
  async loadSarana(fresh = false) {
    try {
      // fresh: lewati cache CDN/peramban (dipakai segera setelah pengguna mengirim sensus/suara)
      const res = await fetch(fresh ? `/api/sightings/summary?t=${Date.now()}` : "/api/sightings/summary", fresh ? { cache: "no-store" } : undefined);
      if (!res.ok) return;
      const { data } = (await res.json()) as { data: { train_number: string; sarana_kind: string; sarana_class: string | null; unit_number: string; livery_text: string | null; photo_path?: string | null; photo_credit?: string | null; photo_scope?: string | null }[] | null };
      const m = new Map<string, string>(), tx = new Map<string, string>(), inf = new Map<string, { unit: string; series: string | null; livery: string | null; scope: string | null; kind: string; rule?: boolean }>(), ph = new Map<string, { url: string; credit: string | null }>();
      for (const r of data ?? []) {
        tx.set(r.train_number, `${r.unit_number}${r.livery_text ? ` · livery ${r.livery_text}` : ""} (${r.photo_scope === "rule" ? "sarana standar KA" : "penilaian komunitas"})`);
        inf.set(r.train_number, { unit: r.unit_number, series: r.sarana_class, livery: r.livery_text, scope: r.photo_scope ?? null, kind: r.sarana_kind, rule: r.photo_scope === "rule" });
        if (!r.photo_path) continue; // tanpa foto -> ikon kereta biasa
        const url = r.photo_path.startsWith("/") ? r.photo_path : `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/gallery-photos/${r.photo_path}`;
        ph.set(r.train_number, { url, credit: r.photo_credit ?? null });
        const pid = `photo-${r.photo_path}`;
        if (await ensurePhotoIcon(this.map, pid, url)) m.set(r.train_number, pid);
      }
      this.icons = m; this.saranaText = tx; this.saranaInfo = inf; this.saranaPhoto = ph; this.iconVer++;
    } catch { /* ikon standar tetap dipakai */ }
  }

  /** Status harian (terlambat/lebih awal/batal) dari Admin; digabung ke jadwal tanpa mengubah GAPEKA. */
  async loadTripStatus() {
    try {
      const res = await fetch("/api/trip-status");
      if (!res.ok) return;
      const { data } = (await res.json()) as { data: { train_number: string; service_date: string; kind: string; minutes: number; note: string | null }[] | null };
      const m = new Map<string, { kind: string; minutes: number; note: string | null; date: string }>();
      for (const r of data ?? []) m.set(`${r.train_number}|${r.service_date}`, { kind: r.kind, minutes: r.minutes, note: r.note, date: r.service_date });
      this.tripStatus = m; this.iconVer++;
    } catch { /* jadwal tetap dipakai */ }
  }
  private statusOf(it: Item) {
    const date = wibParts(it.dayStartMs + 1000).date;
    return this.tripStatus.get(`${it.trip.trainNumber}|${date}`) ?? null;
  }
  private shiftS(it: Item): number {
    const st = this.statusOf(it);
    if (!st) return 0;
    if (st.kind === "cancelled") return 1e9;
    return st.kind === "delayed" ? st.minutes * 60 : -st.minutes * 60;
  }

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
    if (!this.selected) { this.popup?.remove(); this.popup = null; this.popupBody = null; this.detail = null; }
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
    // semua KA digambar sebagai SATU lapisan GeoJSON (GPU); hanya KA terpilih/label terbatas memakai penanda DOM
    this.map.addSource("sim-trains", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    this.map.addLayer({
      id: "sim-trains-dot", type: "symbol", source: "sim-trains",
      layout: {
        "icon-image": ["case", ["==", ["get", "sel"], 1], "icon-train-sel", ["!=", ["get", "ico"], ""], ["get", "ico"], "icon-train"],
        "icon-size": 1, // ukuran tetap: tidak mengecil/membesar mengikuti zoom
        "icon-allow-overlap": true, "icon-ignore-placement": true,
      },
    });
    this.map.on("click", "sim-trains-dot", this.onDotClick);
    this.map.on("mouseenter", "sim-trains-dot", this.onDotEnter);
    this.map.on("mouseleave", "sim-trains-dot", this.onDotLeave);
    this.restartTick();
    this.map.on("moveend", this.onMove);
    document.addEventListener("visibilitychange", this.onVisibility);
    this.activeTimer = setInterval(() => { if (!this.hidden) void this.loadActive(); }, ACTIVE_RECHECK_MS);
    void this.loadActive();
    window.addEventListener("sarana-changed", this.onSarana);
    void this.loadSarana(); void this.loadTripStatus();
    this.sarTimer = setInterval(() => { if (!this.hidden) { void this.loadSarana(); void this.loadTripStatus(); } }, 60_000);
    this.tick();
  }

  stop() {
    this.abort.abort();
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.activeTimer) clearInterval(this.activeTimer);
    if (this.sarTimer) clearInterval(this.sarTimer);
    window.removeEventListener("sarana-changed", this.onSarana);
    this.map.off("moveend", this.onMove);
    this.map.off("click", "sim-trains-dot", this.onDotClick);
    this.map.off("mouseenter", "sim-trains-dot", this.onDotEnter);
    this.map.off("mouseleave", "sim-trains-dot", this.onDotLeave);
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.popup?.remove(); this.popup = null;
    this.markers.forEach((m) => m.marker.remove());
    this.markers.clear();
    this.items.clear(); this.geoms.clear(); this.composed.clear(); this.pending.clear();
  }

  private restartTick() {
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.tickTimer = this.hidden ? null : setInterval(() => this.tick(), (this.lite ? CFG.lite : CFG.normal).tickMs);
  }
  private onMove = () => this.tick();
  private onDotClick = (e: maplibregl.MapLayerMouseEvent) => { const k = e.features?.[0]?.properties?.k; if (typeof k === "string") this.select(k); };
  private onDotEnter = () => { this.map.getCanvas().style.cursor = "pointer"; };
  private onDotLeave = () => { this.map.getCanvas().style.cursor = ""; };
  /** Tab tersembunyi: hentikan tik/penggambaran (hemat CPU & baterai); jam simulasi tetap berbasis waktu dinding, jadi kembali sinkron saat tampil. */
  private onVisibility = () => {
    this.hidden = document.visibilityState === "hidden";
    this.restartTick();
    if (!this.hidden) { void this.loadActive(); this.tick(); }
  };

  private async loadActive() {
    let a: ActiveMeta | null;
    try {
      a = (await getJson<{ active: (ActiveMeta & { public_id?: string; activated_at?: string }) | null }>("/api/gapeka/active", this.abort.signal)).active;
    } catch { if (!this.abort.signal.aborted && this.active === undefined) this.active = undefined; return; }
    const key = a ? `${(a as { public_id?: string }).public_id ?? a.name}|${(a as { activated_at?: string }).activated_at ?? ""}` : null;
    if (this.activeKey !== undefined && key !== this.activeKey) this.resetForDatasetChange();
    this.activeKey = key; this.active = a;
    this.tick();
  }

  /** Dataset aktif berganti: buang SEMUA data turunan versi lama (jadwal, geometri, rute gabungan, penanda) agar tak ada campuran versi. */
  private resetForDatasetChange() {
    this.items = new Map(); this.geoms.clear(); this.composed.clear(); this.pending.clear();
    this.cover = null; this.selected = null; this.total = 0; this.truncated = false; this.winFail = 0; this.geoFail = 0; this.geoRetryAt = 0;
    this.markers.forEach((m) => m.marker.remove()); this.markers.clear();
    this.drawRoute();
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
      const [d, klb] = await Promise.all([
        getJson<RunningV2>(`/api/gapeka/window?s=${p.s}&d=${p.dow}&ahead=${ahead}&back=${BACK_S}`, this.abort.signal).then(decodeRunning),
        // KLB komunitas (terbit): gagal/kosong tidak boleh mengganggu simulasi GAPEKA
        getJson<RunningV2>(`/api/klb/window?date=${p.date}&s=${p.s}&ahead=${ahead}&back=${BACK_S}`, this.abort.signal).then(decodeRunning).catch(() => null),
      ]);
      const next = new Map<string, Item>();
      for (const t of [...d.trips, ...(klb?.trips ?? [])]) {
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
      this.fetchErr = false; this.winFail = 0;
    } catch (e) {
      if (this.abort.signal.aborted) return;
      this.fetchErr = true; this.winFail++;
      const wait = backoffMs(this.winFail, e instanceof HttpError ? e.retryAfterS : null);
      this.cover = { from: simMs, to: simMs + wait }; // backoff eksponensial: jangan memberondong server yang sedang kewalahan; data lama tetap dipakai
    } finally { this.fetching = false; }
    this.tick();
  }

  private emit(s: SimStatus) {
    if (this.last && sameSecond(this.last, s)) return;
    this.last = s;
    this.onStatus(s);
  }

  private async fetchGeoms(ids: string[]) {
    if (Date.now() < this.geoRetryAt) return; // masih masa tunggu setelah kegagalan
    const todo = ids.filter((i) => !this.geoms.has(i) && !this.pending.has(i));
    if (!todo.length) return; // semua sudah dimuat/sedang dimuat: jangan memicu gambar ulang (hindari rekursi)
    const gen = this.activeKey; // bila dataset berganti di tengah jalan, hasil lama dibuang
    for (let i = 0; i < todo.length; i += FETCH_BATCH) {
      const batch = todo.slice(i, i + FETCH_BATCH);
      batch.forEach((x) => this.pending.add(x));
      try {
        const routes = (await getJson<{ routes: Record<string, { c: LngLat[] }> }>(`/api/routes/geometry?ids=${batch.join(",")}`, this.abort.signal)).routes;
        if (gen !== this.activeKey) { batch.forEach((x) => this.pending.delete(x)); return; }
        if (this.geoms.size > GEOM_CACHE_MAX) { this.geoms.clear(); this.composed.clear(); }
        for (const id of batch) this.geoms.set(id, routes[id]?.c ?? null);
        batch.forEach((x) => this.pending.delete(x));
        this.geoFail = 0;
      } catch (e) {
        batch.forEach((x) => this.pending.delete(x)); // dicoba lagi pada tik berikutnya setelah masa tunggu (tidak ada ID menggantung)
        if (this.abort.signal.aborted) return;
        this.geoFail++; this.geoRetryAt = Date.now() + backoffMs(this.geoFail, e instanceof HttpError ? e.retryAfterS : null);
        return;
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

  /** Kartu info di peta untuk KA terpilih. Kecepatan = panjang ruas / selisih waktu jadwal (perkiraan, BUKAN GPS). */
  private updateSelected(simMs: number, speed: number | null, pos: LngLat | null) {
    const it = this.selected ? this.items.get(this.selected) : null;
    if (!it) return;
    const S = it.trip.stops, info = it.info;
    const nextI = info.next;
    const nx = nextI !== null ? S[nextI] : null;
    const nextT = nx ? (nx.arr ?? nx.dep) : null;
    const sh0 = this.shiftS(it);
    const t = (simMs - it.dayStartMs) / 1000 - (sh0 >= 1e9 ? 0 : sh0);
    this.detail = { speedKmh: info.status === "at_station" ? 0 : speed, nextName: nx ? stationLabel(nx.station, nx.name) : null, nextEtaS: nextT !== null ? nextT : null };
    void t;
    if (!pos) return;
    const lab = (st: { station: string; name: string } | undefined) => (st ? stationLabel(st.station, st.name) : "—");
    const hm = (v: number | null) => (v === null ? "—" : `${String(Math.floor(v / 3600) % 24).padStart(2, "0")}:${String(Math.floor((v % 3600) / 60)).padStart(2, "0")}`);
    if (!this.popup) {
      const body = document.createElement("div");
      body.style.cssText = "font:12px/1.45 system-ui,sans-serif;color:#e5e7eb;width:300px;max-width:84vw";
      this.popupBody = body;
      this.popup = new maplibregl.Popup({ offset: 18, closeOnClick: false, maxWidth: "320px", className: "rh-popup" }).setLngLat(pos).setDOMContent(body).addTo(this.map);
      this.popup.on("close", () => { if (this.popup) { this.popup = null; this.popupBody = null; if (this.selected) { this.selected = null; this.drawRoute(); this.tick(); } } });
    } else this.popup.setLngLat(pos);
    const sar = this.saranaInfo.get(it.trip.trainNumber);
    const stt = this.statusOf(it);
    const sp = this.saranaPhoto.get(it.trip.trainNumber);
    const sig = `${it.key}|${sp?.url ?? ""}|${sp?.credit ?? ""}|${sar ? JSON.stringify(sar) : ""}|${stt ? `${stt.kind}${stt.minutes}${stt.note ?? ""}` : ""}|${nx ? lab(nx) : ""}${hm(nextT)}|${this.detail.speedKmh ?? ""}|${it.info.status}`;
    const body = this.popupBody!;
    if (body.dataset.sig === sig) return;
    body.dataset.sig = sig;
    body.replaceChildren();
    const el = (tag: string, css: string, text?: string) => { const e = document.createElement(tag); e.style.cssText = css; if (text !== undefined) e.textContent = text; return e; };
    const section = (title: string, rows: [string, string][]) => {
      const box = el("div", "margin:8px 10px 0;padding:8px 10px;border:1px solid rgba(148,163,184,.25);border-radius:12px;background:rgba(15,23,42,.6)");
      box.append(el("div", "font-weight:700;font-size:12px;margin-bottom:4px;color:#e2e8f0", title));
      const g = el("div", "display:grid;grid-template-columns:auto 1fr;gap:2px 10px;font-size:12px");
      for (const [k, v] of rows) { g.append(el("span", "color:#94a3b8", k), el("span", "color:#f1f5f9;font-weight:600;overflow-wrap:anywhere", v)); }
      box.append(g); return box;
    };
    // foto: unit / livery khusus / livery biasa, atau penanda kosong bila belum ada foto
    const scopeLabel = sar?.scope === "rule" ? "Foto sarana" : sar?.scope === "unit" ? "Foto unit" : sar?.scope === "livery" ? "Foto livery khusus" : sar?.scope === "standard" ? "Foto livery biasa" : "Foto";
    const ph = el("div", "position:relative;height:120px;background:#0f172a;border-radius:14px 14px 0 0;overflow:hidden");
    if (sp) {
      const im = el("img", "width:100%;height:100%;object-fit:cover;display:block") as HTMLImageElement;
      im.src = sp.url; im.alt = "Foto sarana"; im.loading = "lazy";
      ph.append(im);
      ph.append(el("span", "position:absolute;left:8px;bottom:8px;background:rgba(2,6,23,.75);color:#f1f5f9;font-size:10px;padding:2px 8px;border-radius:999px", `${scopeLabel} · ${sp.credit ?? "kontributor RailHub"}`));
    } else {
      ph.append(el("div", "height:100%;display:flex;align-items:center;justify-content:center;color:#64748b;font-size:11px", sar ? "Belum ada foto untuk seri/livery ini" : "Belum ada sensus sarana"));
    }
    body.append(ph);
    const head = el("div", "padding:10px 12px 0");
    head.append(el("div", "font-size:20px;font-weight:800;line-height:1.15;color:#fff", sar ? sar.unit : `KA ${it.trip.trainNumber}`));
    head.append(el("div", "font-size:13px;color:#93c5fd;margin-top:2px", sar ? `KA ${it.trip.trainNumber}${it.trip.trainName ? ` · ${it.trip.trainName}` : ""}` : it.trip.trainName ?? it.trip.category ?? ""));
    const chips = el("div", "display:flex;flex-wrap:wrap;gap:5px;margin-top:6px");
    const chip = (t: string, c: string) => chips.append(el("span", `font-size:10.5px;font-weight:700;padding:2px 8px;border-radius:999px;border:1px solid ${c};color:${c}`, t));
    if (sar?.series && sar.kind === "locomotive") chip(sar.series, "#60a5fa");
    if (sar && sar.kind === "locomotive") chip(sar.livery ? `Livery ${sar.livery}` : "Livery biasa", sar.livery ? "#fbbf24" : "#94a3b8");
    chip(sar ? (sar.rule ? "Sarana standar KA" : "Penilaian komunitas") : "Tanpa sensus", sar ? (sar.rule ? "#60a5fa" : "#34d399") : "#64748b");
    head.append(chips); body.append(head);
    if (stt) body.append(el("div", "margin:8px 10px 0;padding:6px 10px;border-radius:10px;background:rgba(120,53,15,.6);color:#fde68a;font-size:11.5px", `${stt.kind === "cancelled" ? "Dibatalkan" : stt.kind === "delayed" ? `Terlambat ${stt.minutes} menit` : `Lebih awal ${stt.minutes} menit`}${stt.note ? ` (${stt.note})` : ""} — jam stasiun tertera masih menurut jadwal asli`));
    if (sar) body.append(section("Identitas Sarana", sar.kind === "locomotive"
      ? [["Nomor sarana", sar.unit], ["Seri", sar.series ?? "—"], ["Jenis", "Lokomotif"], ["Livery", sar.livery ?? "Biasa (standar)"]]
      : [["Nama sarana", sar.unit], ["Jenis", sar.kind === "krl" ? "KRL" : "Sarana"]]));
    body.append(section("Informasi Perjalanan", [
      ["Kereta", `KA ${it.trip.trainNumber}${it.trip.trainName ? ` · ${it.trip.trainName}` : ""}`],
      ["Rute", `${lab(S[it.info.origin])} – ${lab(S[it.info.destination])}`],
      ["Berikutnya", nx ? `${lab(nx)} · ${hm(nextT)}` : "—"],
      ["Kecepatan", it.info.status === "at_station" ? "0 km/jam (berhenti)" : this.detail.speedKmh !== null ? `± ${this.detail.speedKmh} km/jam (perkiraan jadwal)` : "—"],
    ]));
    const lk = el("a", "display:block;margin:8px 10px 0;padding:7px 10px;border-radius:10px;background:#fbbf24;color:#111827;font-weight:700;text-align:center;font-size:12px;text-decoration:none", "Jadwal lengkap & ikuti kereta →") as HTMLAnchorElement;
    lk.href = `/kereta/${encodeURIComponent(it.trip.trainNumber)}`;
    body.append(lk);
    body.append(el("div", "margin:8px 12px 10px;font-size:10.5px;line-height:1.35;color:#94a3b8", "Data sarana berasal dari penilaian komunitas, bukan informasi resmi operator. Posisi dan kecepatan dihitung dari jadwal GAPEKA, bukan GPS."));
  }

  private tick() {
    if (this.hidden) return;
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
    let shown = 0, loading = 0, labeled = 0;
    let selSpeed: number | null = null, selPos: LngLat | null = null;
    const feats: GeoJSON.Feature[] = [];
    let sig = "";

    // klasifikasi: hanya dihitung ulang bila perlu (KA yang belum berangkat / sudah selesai tak dihitung tiap tik)
    for (const it of this.items.values()) {
      const sh = this.shiftS(it);
      const t = sh >= 1e9 ? 1e9 : (simMs - it.dayStartMs) / 1000 - sh;
      const prev = it.info.status;
      if (avail.ok && prev === "scheduled" && t < it.startS) { counts.scheduled++; continue; }
      if (avail.ok && prev === "completed" && t > it.endS && sh < 1e9) { counts.completed++; continue; }
      it.info = classifyTrain(it.trip.stops, t, this.geoms, avail);
      counts[it.info.status]++;
    }

    // penggambaran
    if (zoomOk && avail.ok) {
      const draw = (it: Item, pos: LngLat | null, force: boolean) => {
        if (!pos || (!force && (!view.contains(pos) || shown >= cfg.maxMarkers))) return;
        shown++;
        const isSel = it.key === this.selected;
        feats.push({ type: "Feature", properties: { k: it.key, sel: isSel ? 1 : 0, ico: this.icons.get(it.trip.trainNumber) ?? "" }, geometry: { type: "Point", coordinates: pos } });
        sig += `${it.key}|${pos[0].toFixed(5)}|${pos[1].toFixed(5)}|${isSel ? 1 : 0}|${this.iconVer};`;
        if (!isSel && labeled >= cfg.labelMax) return; // titik GPU saja; tanpa penanda DOM
        labeled++; seen.add(it.key);
        const text = `KA ${it.trip.trainNumber}${it.trip.trainName ? ` ${it.trip.trainName}` : ""}`;
        let m = this.markers.get(it.key);
        if (!m) {
          const el = document.createElement("div");
          el.style.cssText = "display:flex;align-items:center;gap:4px;font:600 11px system-ui,sans-serif;color:#111;pointer-events:auto;cursor:pointer";
          const dot = document.createElement("span");
          dot.style.cssText = "width:16px;height:1px;display:block";
          const label = document.createElement("span");
          label.textContent = text;
          label.style.cssText = "background:#fff;padding:0 4px;border-radius:3px;box-shadow:0 0 0 1px #0003;white-space:nowrap";
          el.append(dot, label);
          el.title = `${text} — posisi simulasi berdasarkan jadwal GAPEKA, bukan GPS`;
          el.dataset.key = it.key;
          el.addEventListener("click", (e) => { e.stopPropagation(); this.select(it.key); });
          m = { marker: new maplibregl.Marker({ element: el, anchor: "left", offset: [10, 0] }).setLngLat(pos).addTo(this.map), label, dot, lng: pos[0], lat: pos[1], labelOn: true, sel: false };
          this.markers.set(it.key, m);
        }
        // sentuh DOM hanya bila ada perubahan nyata (hemat layout/paint di perangkat lemah)
        const sel = isSel, labelOn = true;
        if (labelOn !== m.labelOn) { m.label.style.display = labelOn ? "" : "none"; m.labelOn = labelOn; }
        if (sel !== m.sel) { m.label.style.background = sel ? "#dbeafe" : "#fff"; m.sel = sel; }
        if (Math.abs(pos[0] - m.lng) > 1e-6 || Math.abs(pos[1] - m.lat) > 1e-6) { m.marker.setLngLat(pos); m.lng = pos[0]; m.lat = pos[1]; }
      };
      const ordered = [...this.items.values()].filter((i) => i.info.status === "in_transit" || i.info.status === "at_station");
      ordered.sort((a, b) => (a.key === this.selected ? -1 : b.key === this.selected ? 1 : 0));
      for (const it of ordered) {
        const info = it.info, stops = it.trip.stops, force = it.key === this.selected;
        let pos: LngLat | null = null;
        if (info.status === "at_station") {
          const s = stops[info.current!];
          pos = [s.lng!, s.lat!]; // cadangan: koordinat stasiun bila geometri ruas belum dimuat
          // Berhenti di stasiun digambar DI JALUR: ujung ruas berikutnya (atau ruas sebelumnya) pada rel tervalidasi,
          // bukan titik koordinat stasiun yang bisa bergeser dari rel.
          const edge = info.next !== null ? { from: info.current!, to: info.next, at: 0 } : info.prev !== null ? { from: info.prev, to: info.current!, at: 1 } : null;
          if (edge) {
            const ck = `${it.key}:st:${edge.from}:${edge.to}`;
            let path = this.composed.get(ck);
            if (!path) {
              const c = composePath(stops, edge.from, edge.to, this.geoms);
              if (c.status === "ok") { path = c.path; if (this.composed.size >= COMPOSED_CACHE_MAX) this.composed.clear(); this.composed.set(ck, path); }
              else if (c.status === "missing" && (force || view.contains(pos))) c.ids.forEach((i) => need.add(i));
            }
            if (path) pos = pointAlong(path, edge.at);
          }
        } else {
          const a = stops[info.from!], b = stops[info.to!];
          const near = force || [a, b].some((s) => view.contains([s.lng!, s.lat!])) || view.contains([(a.lng! + b.lng!) / 2, (a.lat! + b.lat!) / 2]);
          const ck = `${it.key}:${info.from}:${info.to}`;
          let path = this.composed.get(ck);
          if (!path) {
            const c = composePath(stops, info.from!, info.to!, this.geoms);
            if (c.status === "ok") { path = c.path; if (this.composed.size >= COMPOSED_CACHE_MAX) this.composed.clear(); this.composed.set(ck, path); }
            else if (c.status === "missing") { if (near) c.ids.forEach((i) => need.add(i)); loading++; }
          }
          if (path) pos = pointAlong(path, info.fraction!);
          if (force) {
            const dep = a.dep ?? a.arr, arr = b.arr ?? b.dep;
            const dt = dep !== null && arr !== null ? arr - dep : 0;
            selSpeed = path && dt > 0 ? Math.round((pathLength(path) / 1000 / (dt / 3600)) * 10) / 10 : null;
          }
        }
        if (force) selPos = pos;
        draw(it, pos, force);
      }
    }
    this.updateSelected(simMs, selSpeed, selPos);
    for (const [k, m] of this.markers) if (!seen.has(k)) { m.marker.remove(); this.markers.delete(k); }
    if (sig !== this.dotSig) { // jangan mengirim ulang ke GPU bila tak ada yang bergerak (jeda / KA di stasiun)
      this.dotSig = sig;
      (this.map.getSource("sim-trains") as maplibregl.GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: feats });
    }
    if (need.size) void this.fetchGeoms([...need]);

    const running = counts.in_transit + counts.at_station + counts.unresolved_route;
    const phase: SimStatus["phase"] = this.fetchErr ? "error" : !this.cover ? "loading" : !zoomOk ? "zoom_in" : this.items.size === 0 || running === 0 ? "none_running" : "running";
    const ov = overlappingNumbers([...this.items.values()]);
    this.emit({
      phase, running, shown, unresolved: counts.unresolved_route, loadingRoutes: loading, lite: this.lite, total: this.total, truncated: this.truncated,
      clock: { ms: Math.floor(simMs / 1000) * 1000, date: wp.date, s: wp.s, playing: this.clock.playing, speed: this.clock.speed, live: this.clock.live },
      counts, loaded: this.items.size, active: this.active ?? null, availability: avail, overlap: ov, selectedKey: this.selected, selectedDetail: this.detail,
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
