import * as maplibregl from "maplibre-gl";
import { pointAlong, type LngLat } from "@/lib/sim/route";
import { trainStateAt } from "@/lib/sim/position";
import { composePath, decodeRunning, shouldUseLite, type Geoms, type RunningV2, type Trip } from "@/lib/sim/legs";

export type SimStatus = {
  phase: "idle" | "zoom_in" | "loading" | "running" | "none_running" | "error";
  running: number; // kereta yang berjalan menurut jadwal
  shown: number; // ditampilkan di peta
  unresolved: number; // berjalan tetapi rutenya BELUM tervalidasi (tidak digambar)
  loadingRoutes?: number; // geometri rute sedang dimuat
  total?: number; // jumlah KA berjalan menurut server (bisa > running bila terpotong)
  truncated?: boolean; // server memotong daftar (batas 3000 KA)
  lite?: boolean;
};

const MIN_ZOOM = 8;
const LITE_KEY = "railhub.lite";
const CFG = {
  normal: { maxMarkers: 250, tickMs: 1000, labels: true },
  lite: { maxMarkers: 60, tickMs: 3000, labels: false },
};
const GEOM_CACHE_MAX = 600; // jumlah geometri ruas yang disimpan di memori
const FETCH_BATCH = 100;

/** Waktu layanan setempat (WIB, Asia/Jakarta) dalam detik & hari (0=Senin). */
function jakartaNow(ms: number) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jakarta", weekday: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(ms);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "0";
  const dow = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday"));
  return { s: Number(get("hour")) * 3600 + Number(get("minute")) * 60 + Number(get("second")), dow };
}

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

/**
 * Schedule-Based Simulation. Posisi dihitung dari jadwal GAPEKA dan digerakkan SEPANJANG geometri rute yang sudah
 * dicocokkan & divalidasi di server (railway_route_matches). Klien tidak mencari rute sendiri dan tidak menggambar
 * garis pengganti; kereta pada rute yang belum tervalidasi tidak digambar.
 */
export class SimController {
  private trips: Trip[] = [];
  private total = 0;
  private truncated = false;
  private geoms: Geoms = new Map();
  private pending = new Set<string>();
  private composed = new Map<string, LngLat[]>();
  private markers = new Map<string, { marker: maplibregl.Marker; label: HTMLElement }>();
  private timers: ReturnType<typeof setInterval>[] = [];
  private abort = new AbortController();
  private lite = detectLite();
  private lastStatus = "";

  constructor(private map: maplibregl.Map, private onStatus: (s: SimStatus) => void) {}

  get isLite() { return this.lite; }
  /** true/false = pilihan pengguna (disimpan); null = kembali ke deteksi otomatis. */
  setLite(v: boolean | null) {
    try { if (v === null) localStorage.removeItem(LITE_KEY); else localStorage.setItem(LITE_KEY, v ? "1" : "0"); } catch { /* penyimpanan tidak tersedia */ }
    this.lite = v ?? detectLite();
    this.restartTick();
    this.tick();
  }

  start() {
    this.restartTick();
    this.timers.push(setInterval(() => void this.refreshTrips(), 30000));
    this.map.on("moveend", this.onMove);
    void this.refreshTrips();
  }

  stop() {
    this.abort.abort();
    this.timers.forEach(clearInterval);
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.map.off("moveend", this.onMove);
    this.markers.forEach((m) => m.marker.remove());
    this.markers.clear();
  }

  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private restartTick() {
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.tickTimer = setInterval(() => this.tick(), (this.lite ? CFG.lite : CFG.normal).tickMs);
  }

  private onMove = () => this.tick();

  private async refreshTrips() {
    try {
      const n = jakartaNow(Date.now() + 60000); // sedikit ke depan agar KA yang berangkat <1 menit lagi ikut terambil
      const res = await fetch(`/api/gapeka/running?s=${Math.floor(n.s / 60) * 60}&d=${n.dow}`, { signal: this.abort.signal });
      if (!res.ok) throw new Error(String(res.status));
      const d = decodeRunning((await res.json()) as RunningV2);
      this.trips = d.trips; this.total = d.total; this.truncated = d.truncated;
      this.composed.clear();
      this.tick();
    } catch (e) {
      if ((e as Error).name !== "AbortError") this.emit({ phase: "error", running: 0, shown: 0, unresolved: 0 });
    }
  }

  private emit(s: SimStatus) {
    const k = JSON.stringify(s);
    if (k === this.lastStatus) return; // hindari render ulang panel tiap detik bila tak ada perubahan
    this.lastStatus = k;
    this.onStatus(s);
  }

  /** Muat geometri ruas yang dibutuhkan secara berkelompok; hasilnya memicu tick berikutnya. */
  private async fetchGeoms(ids: string[]) {
    const todo = ids.filter((i) => !this.geoms.has(i) && !this.pending.has(i));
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
        // gagal/dibatalkan: jangan memberondong server; coba lagi setelah jeda
        setTimeout(() => batch.forEach((x) => this.pending.delete(x)), 15000);
      }
    }
    this.tick();
  }

  private tick() {
    if (this.map.getZoom() < MIN_ZOOM) {
      this.markers.forEach((m) => m.marker.remove());
      this.markers.clear();
      this.emit({ phase: "zoom_in", running: this.trips.length, shown: 0, unresolved: 0, lite: this.lite });
      return;
    }
    const cfg = this.lite ? CFG.lite : CFG.normal;
    const now = jakartaNow(Date.now());
    const view = this.map.getBounds();
    const seen = new Set<string>();
    const need = new Set<string>();
    let shown = 0, unresolved = 0, loading = 0;
    for (const t of this.trips) {
      const state = trainStateAt(t.stops, now.s + t.baseS);
      if (state.kind === "not_started" || state.kind === "finished") continue;
      let pos: LngLat | null = null;
      if (state.kind === "at_station") {
        const s = t.stops[state.stopIndex], prev = t.stops[state.stopIndex - 1];
        // di stasiun hanya digambar bila ruas di sebelahnya tervalidasi; selain itu tidak ada rute benar yang bisa ditunjukkan
        if (s.lng !== null && s.lat !== null && (s.m || prev?.m)) pos = [s.lng, s.lat];
      } else {
        const a = t.stops[state.from], b = t.stops[state.to];
        // hanya kereta di sekitar layar yang membutuhkan geometri
        const near = [a, b].some((s) => s.lng !== null && s.lat !== null && view.contains([s.lng, s.lat])) ||
          (a.lng !== null && b.lng !== null && a.lat !== null && b.lat !== null && view.contains([(a.lng + b.lng) / 2, (a.lat + b.lat) / 2]));
        const key = `${t.id}:${state.from}:${state.to}`;
        let path = this.composed.get(key);
        if (!path) {
          const c = composePath(t.stops, state.from, state.to, this.geoms);
          if (c.status === "ok") { path = c.path; this.composed.set(key, path); }
          else if (c.status === "missing") { if (near) c.ids.forEach((i) => need.add(i)); loading++; continue; }
          else { unresolved++; continue; }
        }
        pos = pointAlong(path, state.fraction);
      }
      if (!pos) { unresolved++; continue; }
      if (!view.contains(pos)) continue;
      if (shown >= cfg.maxMarkers) continue;
      seen.add(t.id); shown++;
      const text = `KA ${t.trainNumber}${t.trainName ? ` ${t.trainName}` : ""}`;
      let m = this.markers.get(t.id);
      if (!m) {
        const el = document.createElement("div");
        el.style.cssText = "display:flex;align-items:center;gap:4px;font:600 11px system-ui,sans-serif;color:#111;pointer-events:auto";
        const dot = document.createElement("span");
        dot.style.cssText = "width:12px;height:12px;border-radius:50%;background:#dc2626;border:2px solid #fff;box-shadow:0 0 0 1px #111";
        const label = document.createElement("span");
        label.textContent = text; // textContent: aman dari injeksi
        label.style.cssText = "background:#fff;padding:0 4px;border-radius:3px;box-shadow:0 0 0 1px #0003;white-space:nowrap";
        el.append(dot, label);
        el.title = `${text} — posisi simulasi berdasarkan jadwal GAPEKA, bukan GPS`;
        m = { marker: new maplibregl.Marker({ element: el, anchor: "left" }).setLngLat(pos).addTo(this.map), label };
        this.markers.set(t.id, m);
      }
      m.label.style.display = cfg.labels ? "" : "none";
      m.marker.setLngLat(pos);
    }
    for (const [id, m] of this.markers) if (!seen.has(id)) { m.marker.remove(); this.markers.delete(id); }
    if (need.size) void this.fetchGeoms([...need]);
    this.emit({ phase: this.trips.length ? "running" : "none_running", running: this.trips.length, shown, unresolved, loadingRoutes: loading, lite: this.lite, total: this.total, truncated: this.truncated });
  }
}
