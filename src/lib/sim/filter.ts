import type { Trip } from "./legs";
import type { Status, TrainInfo } from "./state";

/** Satu kemunculan perjalanan pada satu hari layanan. Kunci unik = id perjalanan + awal hari layanan → tak ada entitas ganda. */
export type TrainItem = { key: string; trip: Trip; dayStartMs: number; info: TrainInfo };
export const instanceKey = (tripId: string, dayStartMs: number) => `${tripId}@${dayStartMs}`;
/** Awal hari layanan (ms) sebuah perjalanan: awal hari tanggal ambil dikurangi basis (detik) yang dikirim server. */
export const serviceDayStart = (fetchDayStartMs: number, baseS: number) => fetchDayStartMs - baseS * 1000;

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

/** Teks pencarian: nomor, nama, asal, tujuan, dan seluruh nama perhentian. */
export function searchText(trip: Trip): string {
  const s = trip.stops;
  return norm([trip.trainNumber, trip.trainName ?? "", s[0]?.name ?? "", s[s.length - 1]?.name ?? "", ...s.map((x) => x.name)].join(" "));
}
export type TrainFilter = { q?: string; status?: Status | "all"; category?: string | "all"; region?: string | "all" };
export function filterTrains(items: TrainItem[], f: TrainFilter, text = new Map<string, string>()): TrainItem[] {
  const q = norm(f.q ?? "");
  const words = q ? q.split(" ") : [];
  return items.filter((it) => {
    if (f.status && f.status !== "all" && it.info.status !== f.status) return false;
    if (f.category && f.category !== "all" && (it.trip.category ?? "") !== f.category) return false;
    if (f.region && f.region !== "all" && (it.trip.region ?? "") !== f.region) return false;
    if (!words.length) return true;
    let tx = text.get(it.trip.id);
    if (tx === undefined) { tx = searchText(it.trip); text.set(it.trip.id, tx); }
    return words.every((w) => tx!.includes(w));
  });
}
/** Urutan daftar: yang sedang berjalan/di stasiun dulu, lalu terjadwal, lalu sisanya; di dalam kelompok menurut nomor KA. */
const ORDER: Record<Status, number> = { in_transit: 0, at_station: 1, scheduled: 2, unresolved_route: 3, data_unavailable: 4, completed: 5 };
export const sortTrains = (items: TrainItem[]) =>
  [...items].sort((a, b) => ORDER[a.info.status] - ORDER[b.info.status] || a.trip.trainNumber.localeCompare(b.trip.trainNumber, undefined, { numeric: true }) || a.key.localeCompare(b.key));

/** Nomor KA yang tampil >1 instans yang SEDANG berjalan sekaligus (data ganda/tumpang-tindih) — hanya dilaporkan, tidak dibuang. */
export function overlappingNumbers(items: TrainItem[]): string[] {
  const cnt = new Map<string, number>();
  for (const it of items) if (it.info.status === "in_transit" || it.info.status === "at_station") cnt.set(it.trip.trainNumber, (cnt.get(it.trip.trainNumber) ?? 0) + 1);
  return [...cnt].filter(([, n]) => n > 1).map(([k]) => k).sort();
}
