/*
 * Klasifikasi keadaan kereta (Schedule-Based Simulation; BUKAN GPS):
 *  scheduled | at_station | in_transit | completed | unresolved_route | data_unavailable
 * Status "terlambat" TIDAK ada: tidak ada sumber keterlambatan aktual. Posisi tidak pernah ditampilkan pasti bila
 * rute/jadwal tidak valid; selalu disertai alasan.
 */
import { trainStateAt, type SimStop } from "./position";
import type { Geoms } from "./legs";

export type Status = "scheduled" | "at_station" | "in_transit" | "completed" | "unresolved_route" | "data_unavailable";
export const STATUS_LABEL: Record<Status, string> = {
  scheduled: "Terjadwal", at_station: "Di stasiun", in_transit: "Dalam perjalanan", completed: "Selesai",
  unresolved_route: "Rute belum terselesaikan", data_unavailable: "Data tidak tersedia",
};
export type ReasonCode =
  | "NO_TIMES" | "STOP_NO_COORDS" | "ROUTE_NOT_VALIDATED" | "GEOMETRY_UNUSABLE" | "OUTSIDE_DATASET" | "NO_ACTIVE_DATASET";
const REASON_TEXT: Record<ReasonCode, string> = {
  NO_TIMES: "Kurang dari dua perhentian yang memiliki waktu pada GAPEKA.",
  STOP_NO_COORDS: "Koordinat stasiun belum tersedia.",
  ROUTE_NOT_VALIDATED: "Rute antar stasiun belum dicocokkan/divalidasi pada jalur.",
  GEOMETRY_UNUSABLE: "Geometri rute tersimpan tidak dapat dipakai.",
  OUTSIDE_DATASET: "Tanggal simulasi di luar masa berlaku dataset GAPEKA aktif.",
  NO_ACTIVE_DATASET: "Belum ada dataset GAPEKA aktif.",
};

export type Availability = { ok: true } | { ok: false; code: "OUTSIDE_DATASET" | "NO_ACTIVE_DATASET" };
export type TrainInfo = {
  status: Status;
  code: ReasonCode | null;
  reason: string | null;
  /** indeks perhentian (di `stops`) */
  prev: number | null;
  next: number | null;
  current: number | null; // bila at_station
  from: number | null; to: number | null; fraction: number | null; // bila in_transit / between
  origin: number; destination: number;
  stationOnly: boolean; // berhenti di stasiun; jalur rel ruas sekitarnya belum tersedia (posisi hanya di stasiun)
  geometryPending: boolean; // geometri ruas belum dimuat (status tetap berlaku)
};

const tm = (s: SimStop) => s.arr ?? s.dep;

/** Cek tanggal simulasi terhadap masa berlaku dataset aktif (tanggal "YYYY-MM-DD", batas inklusif). */
export function datasetAvailability(active: { effectiveFrom: string | null; effectiveUntil: string | null } | null, simDate: string): Availability {
  if (!active) return { ok: false, code: "NO_ACTIVE_DATASET" };
  if ((active.effectiveFrom && simDate < active.effectiveFrom) || (active.effectiveUntil && simDate > active.effectiveUntil)) return { ok: false, code: "OUTSIDE_DATASET" };
  return { ok: true };
}

/** `t` = detik pada hari layanan perjalanan (boleh > 86399). */
export function classifyTrain(stops: SimStop[], t: number, geoms: Geoms, avail: Availability = { ok: true }): TrainInfo {
  const origin = 0, destination = stops.length - 1;
  const base: TrainInfo = {
    status: "data_unavailable", code: null, reason: null, prev: null, next: null, current: null,
    from: null, to: null, fraction: null, origin, destination, geometryPending: false, stationOnly: false,
  };
  const fail = (status: Status, code: ReasonCode, extra: Partial<TrainInfo> = {}): TrainInfo =>
    ({ ...base, ...extra, status, code, reason: REASON_TEXT[code] });

  if (!avail.ok) return fail("data_unavailable", avail.code);
  const timed = stops.map((s, i) => i).filter((i) => tm(stops[i]) !== null);
  if (timed.length < 2) return fail("data_unavailable", "NO_TIMES");

  const st = trainStateAt(stops, t);
  const firstT = timed[0], lastT = timed[timed.length - 1];
  if (st.kind === "not_started") return { ...base, status: "scheduled", next: firstT };
  if (st.kind === "finished") return { ...base, status: "completed", prev: lastT };

  const hasCoords = (i: number) => stops[i].lng !== null && stops[i].lat !== null;
  const legOk = (i: number): "ok" | "pending" | "bad-m" | "bad-geom" => {
    if (i < 0 || i >= stops.length - 1 || stops[i].station === stops[i + 1].station) return "bad-m";
    const m = stops[i].m;
    if (!m) return "bad-m";
    const g = geoms.get(m);
    if (g === undefined) return "pending";
    return g === null ? "bad-geom" : "ok";
  };

  if (st.kind === "at_station") {
    const i = st.stopIndex;
    const ti = timed.indexOf(i);
    const prev = ti > 0 ? timed[ti - 1] : null, next = ti < timed.length - 1 ? timed[ti + 1] : null;
    const ctx = { prev, next, current: i };
    if (!hasCoords(i)) return fail("unresolved_route", "STOP_NO_COORDS", ctx);
    const adj = [prev !== null ? legOk(prev) : "bad-m", next !== null ? legOk(i) : "bad-m"];
    if (adj.includes("ok")) return { ...base, ...ctx, status: "at_station" };
    if (adj.includes("pending")) return { ...base, ...ctx, status: "at_station", geometryPending: true };
    // Jalur rel ruas sekitar belum ada: posisi pasti hanya di koordinat stasiun (tanpa garis lurus rekaan).
    return { ...base, ...ctx, status: "at_station", stationOnly: true };
  }

  // between
  const { from, to, fraction } = st;
  const ctx = { prev: from, next: to, from, to, fraction };
  for (let i = from; i <= to; i++) if (!hasCoords(i)) return fail("unresolved_route", "STOP_NO_COORDS", ctx);
  let pending = false;
  for (let i = from; i < to; i++) {
    if (stops[i].station === stops[i + 1].station) continue;
    const r = legOk(i);
    if (r === "bad-m") return fail("unresolved_route", "ROUTE_NOT_VALIDATED", ctx);
    if (r === "bad-geom") return fail("unresolved_route", "GEOMETRY_UNUSABLE", ctx);
    if (r === "pending") pending = true;
  }
  return { ...base, ...ctx, status: "in_transit", geometryPending: pending };
}
