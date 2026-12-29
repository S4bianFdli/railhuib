/*
 * Mengubah JSON ekstraksi GAPEKA Sumatra ("schedule_timetable_extraction") menjadi "railhub-gapeka/1" (mode partial, cakupan wilayah Sumatra).
 * Pemakaian: npx tsx scripts/gapeka/sumatra-to-interchange.ts <sumber.json> <keluaran.json>
 * Tidak mengarang data: hari operasi tidak ada di sumber (dianggap harian, dilaporkan); penanda Ls/Berh/Sb tidak dianggap waktu.
 */
import { readFileSync, writeFileSync } from "node:fs";

type Stop = { station_name: string; station_code: string; arrival_time: string | null; departure_time: string | null; arrival_marker: string | null; departure_marker: string | null };
type Svc = { service_number: string; train_name: string | null; route_label: string; stops: Stop[]; stable_id: string; review_status: string };
const [src, out] = process.argv.slice(2);
const d = JSON.parse(readFileSync(src, "utf8")) as { valid_from: string; services: Svc[] };

const sec = (t: string) => { const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(t); return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0) : null; };
const lead = (m: string | null) => (m && /^\d{1,2}:\d{2}(:\d{2})?(\s|$)/.test(m) ? sec(m) : null); // "15:10:00 x ka …" -> 15:10:00
const fmt = (s: number) => `${String(Math.floor((s % 86400) / 3600)).padStart(2, "0")}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}${s >= 86400 ? "+1" : ""}`;

// Kode PDF yang bentrok dengan stasiun Jawa di master: dirujuk lewat ID publik stasiun Sumatra (dibuat/diperiksa di database).
const BY_ID: Record<string, string> = { CPH: "STA-2717", KBG: "STA-2718", PNG: "STA-2361" };
const ref = (c: string) => BY_ID[c] ?? `code:${c}`;
const names = new Map<string, string>();
let wrapped = 0, markerTimes = 0, timeless = 0, rewind = 0;
const trips = d.services.map((s) => {
  let prev = -1, add = 0;
  const abs = (t: number | null) => {
    if (t === null) return null;
    if (t + add * 86400 < prev) { add++; wrapped++; }
    const v = t + add * 86400;
    if (prev - v > 6 * 3600) rewind++;
    prev = v;
    return v;
  };
  const stops = s.stops.map((p) => {
    names.set(p.station_code, p.station_name);
    const a = p.arrival_time ? sec(p.arrival_time) : lead(p.arrival_marker);
    const dp = p.departure_time ? sec(p.departure_time) : lead(p.departure_marker);
    if (!p.arrival_time && a !== null) markerTimes++;
    if (!p.departure_time && dp !== null) markerTimes++;
    const A = abs(a), D = abs(dp);
    if (A === null && D === null) timeless++;
    return { station: ref(p.station_code), ...(A !== null ? { arrive: fmt(A) } : {}), ...(D !== null ? { depart: fmt(D) } : {}) };
  });
  return { trainNumber: s.service_number, ...(s.train_name ? { trainName: s.train_name } : {}), region: "Sumatra", days: "daily", sourceRef: s.stable_id, stops };
});

const doc = {
  format: "railhub-gapeka/1",
  version: {
    name: "GAPEKA Sumatra 2026", gapekaLabel: "GAPEKA 2026", mode: "partial", effectiveFrom: d.valid_from,
    notes: "Sumber: JADWAL_KERETA_SUMATRA_2026.pdf (ekstraksi teks, belum diverifikasi). Hari operasi tidak tercantum: semua perjalanan dianggap harian. Penanda Ls/Berh/Sb bukan waktu.",
  },
  coverage: [{ type: "region", value: "Sumatra", required: true }],
  stationNames: Object.fromEntries([...names].filter(([c]) => !BY_ID[c]).map(([c, n]) => [`code:${c}`, n])),
  trips,
};
writeFileSync(out, JSON.stringify(doc));
console.log({ trips: trips.length, stops: trips.reduce((n, t) => n + t.stops.length, 0), stationCodes: names.size, midnightWraps: wrapped, timesFromMarkerText: markerTimes, stopsWithoutAnyTime: timeless, suspiciousRewinds: rewind });
