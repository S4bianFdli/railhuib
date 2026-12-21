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
  if (s.deviceMemory !== undefined && s.deviceMemory <= 2) return true;
  if (s.cores !== undefined && s.cores <= 2) return true;
  return false;
}
