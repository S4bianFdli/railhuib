/*
 * Menyusun lintasan antar-perhentian dari geometri hasil pencocokan rute yang TERSIMPAN dan tervalidasi.
 * Tidak ada pencarian rute di sisi klien dan tidak ada garis pengganti: bila satu ruas saja belum usable,
 * seluruh ruas dinyatakan "unusable" dan kereta tidak digambar sebagai di rute yang benar.
 */
import type { LngLat } from "./route";
import type { SimStop } from "./position";

export type Geoms = Map<string, LngLat[] | null>; // null = sudah diminta, tidak usable
export type Composed =
  | { status: "ok"; path: LngLat[] }
  | { status: "missing"; ids: string[] } // geometri belum dimuat
  | { status: "unusable" };

/** Ruas i -> i+1 untuk i in [from, to). Perhentian berurutan di stasiun yang sama tidak punya ruas dan dilewati. */
export function composePath(stops: SimStop[], from: number, to: number, geoms: Geoms): Composed {
  const out: LngLat[] = [];
  const missing: string[] = [];
  for (let i = from; i < to; i++) {
    if (stops[i].station === stops[i + 1].station) continue;
    const id = stops[i].m;
    if (!id) return { status: "unusable" };
    const g = geoms.get(id);
    if (g === undefined) { missing.push(id); continue; }
    if (g === null) return { status: "unusable" };
    const seg = stops[i].rev ? [...g].reverse() : g;
    const last = out[out.length - 1];
    out.push(...(last && last[0] === seg[0][0] && last[1] === seg[0][1] ? seg.slice(1) : seg));
  }
  if (missing.length) return { status: "missing", ids: missing };
  return out.length >= 2 ? { status: "ok", path: out } : { status: "unusable" };
}

export type LiteSignals = { override: "1" | "0" | null; saveData?: boolean; effectiveType?: string; deviceMemory?: number; cores?: number };
/** Lite Mode: pilihan pengguna menang; bila tidak ada, otomatis pada koneksi hemat/lambat atau perangkat lemah. */
export function shouldUseLite(s: LiteSignals): boolean {
  if (s.override === "1") return true;
  if (s.override === "0") return false;
  if (s.saveData) return true;
  if (s.effectiveType && ["slow-2g", "2g", "3g"].includes(s.effectiveType)) return true;
  if (s.deviceMemory !== undefined && s.deviceMemory <= 4) return true; // Chrome membulatkan (3 GB dilaporkan 2 atau 4): ≤4 mencakup perangkat 2–3 GB
  if (s.cores !== undefined && s.cores <= 2) return true;
  return false;
}

export type Trip = { id: string; trainNumber: string; trainName: string | null; category: string | null; region: string | null; baseS: number; stops: SimStop[] };
/** Payload ringkas v2 dari gapeka_running_trips (tabel stasiun `st` & ruas `legs` dikirim sekali). */
export type RunningV2 = {
  v: 2; total: number; truncated: boolean;
  st: [string, string, number | null, number | null][];
  legs: string[];
  trips: { id: string; n: string; nm: string | null; c: string | null; r?: string | null; b: number; s: [number, number | null, number | null, number | null, number][] }[];
};
export function decodeRunning(d: RunningV2): { trips: Trip[]; total: number; truncated: boolean } {
  if (!d || d.v !== 2) throw new Error("Format payload running tidak dikenal");
  const trips = d.trips.map<Trip>((t) => ({
    id: t.id, trainNumber: t.n, trainName: t.nm, category: t.c, region: t.r ?? null, baseS: t.b,
    stops: t.s.map(([si, arr, dep, li, rev], i) => {
      const st = d.st[si];
      return { seq: i + 1, station: st[0], name: st[1], lng: st[2], lat: st[3], arr, dep, m: li === null ? null : d.legs[li], rev: li === null ? null : rev === 1 };
    }),
  }));
  return { trips, total: d.total, truncated: d.truncated };
}
