/*
 * Validasi urutan stasiun sebuah perjalanan terhadap koordinat stasiun dan waktu jadwal.
 * Tujuan utama: menangkap kesalahan identitas stasiun (kode/nama keliru) — stasiun salah hampir selalu menghasilkan
 * "kecepatan" mustahil antara dua perhentian berurutan. Murni; tidak menyentuh database.
 */
import { distM, type LngLat } from "@/lib/sim/route";

export type VStop = { station: string; lng: number | null; lat: number | null; arr: number | null; dep: number | null };
export type TripIssue = { code: "CONSECUTIVE_DUPLICATE" | "STATION_REPEAT" | "IMPLAUSIBLE_SPEED" | "NO_COORDS_LEG"; seq: number; detail: string };

export const MAX_PLAUSIBLE_KMH = 160;

export function validateTripSequence(stops: VStop[], maxKmh = MAX_PLAUSIBLE_KMH): { issues: TripIssue[]; legs: number; legsWithoutCoords: number } {
  const issues: TripIssue[] = [];
  const seen = new Map<string, number>();
  let legsWithoutCoords = 0;
  stops.forEach((s, i) => {
    const prev = stops[i - 1];
    if (prev && prev.station === s.station) issues.push({ code: "CONSECUTIVE_DUPLICATE", seq: i + 1, detail: s.station });
    else if (seen.has(s.station)) issues.push({ code: "STATION_REPEAT", seq: i + 1, detail: `${s.station} sudah muncul di urutan ${seen.get(s.station)}` });
    seen.set(s.station, i + 1);
    if (!prev || prev.station === s.station) return;
    const a: LngLat | null = prev.lng !== null && prev.lat !== null ? [prev.lng, prev.lat] : null;
    const b: LngLat | null = s.lng !== null && s.lat !== null ? [s.lng, s.lat] : null;
    if (!a || !b) { legsWithoutCoords++; return; }
    const t0 = prev.dep ?? prev.arr, t1 = s.arr ?? s.dep;
    if (t0 === null || t1 === null || t1 <= t0) return;
    const kmh = (distM(a, b) / 1000) / ((t1 - t0) / 3600);
    if (kmh > maxKmh) issues.push({ code: "IMPLAUSIBLE_SPEED", seq: i + 1, detail: `${prev.station}→${s.station}: garis lurus ${(distM(a, b) / 1000).toFixed(1)} km dalam ${Math.round((t1 - t0) / 60)} mnt = ${Math.round(kmh)} km/jam` });
  });
  return { issues, legs: Math.max(stops.length - 1, 0), legsWithoutCoords };
}
