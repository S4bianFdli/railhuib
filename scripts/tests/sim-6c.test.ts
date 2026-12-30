import { SimClock, wibParts, fromWib, dayStartMs, fmtHms } from "../../src/lib/sim/clock";
import { classifyTrain, datasetAvailability } from "../../src/lib/sim/state";
import { filterTrains, instanceKey, serviceDayStart, overlappingNumbers, sortTrains, type TrainItem } from "../../src/lib/sim/filter";
import type { Geoms, Trip } from "../../src/lib/sim/legs";
import type { SimStop } from "../../src/lib/sim/position";

const t: [string, boolean][] = [];
const ok = (n: string, v: boolean) => t.push([n, v]);

// ---- WIB helpers
const w = wibParts(Date.UTC(2026, 11, 21, 17, 30, 5)); // 22 Des 00:30:05 WIB (Selasa)
ok("wibParts lintas tanggal UTC->WIB", w.date === "2026-12-22" && w.s === 1805 && w.dow === 1);
ok("wibParts hari Senin=0 / Minggu=6", wibParts(fromWib("2026-12-21", 12)).dow === 0 && wibParts(fromWib("2026-12-27", 12)).dow === 6);
ok("fromWib <-> wibParts bolak-balik", wibParts(fromWib("2026-12-31", 23, 59, 59)).s === 86399 && wibParts(fromWib("2026-12-31", 23, 59, 59)).date === "2026-12-31");
ok("fmtHms", fmtHms(3661) === "01:01:01" && fmtHms(90000) === "01:00:00");

// ---- SimClock
let real = 1_000_000;
const clock = new SimClock(() => real, fromWib("2026-12-21", 10));
const t0 = fromWib("2026-12-21", 10);
ok("jam: 1× mengikuti waktu nyata", (real += 5000, clock.now() === t0 + 5000));
clock.setSpeed(60);
ok("jam: ganti kecepatan tidak melompat", clock.now() === t0 + 5000);
real += 10_000;
ok("jam: 60× -> 10 s nyata = 600 s simulasi", clock.now() === t0 + 5000 + 600_000);
clock.pause(); const frozen = clock.now(); real += 99_999;
ok("jam: jeda membekukan waktu", clock.now() === frozen && !clock.playing);
clock.play(); real += 1000;
ok("jam: lanjut dari titik jeda tanpa lompatan", clock.now() === frozen + 60_000);
clock.setTime(fromWib("2026-12-25", 8)); real += 1000;
ok("jam: setTime lompat, lalu berjalan sesuai kecepatan", clock.now() === fromWib("2026-12-25", 8) + 60_000);
ok("jam: bukan live setelah diubah", !clock.live);
clock.goLive();
ok("jam: goLive = waktu nyata 1×", clock.now() === real && clock.live && clock.speed === 1 && clock.playing);
let threw = false; try { clock.setSpeed(0); } catch { threw = true; }
ok("jam: kecepatan ≤ 0 ditolak", threw);
// dua pembaca pada saat yang sama mendapat waktu identik (sinkron)
real += 123; ok("jam: dua pembacaan serentak identik", clock.now() === clock.now());

// ---- classifyTrain
const stop = (i: number, station: string, arr: number | null, dep: number | null, m: string | null, coords = true): SimStop =>
  ({ seq: i, station, name: station, lng: coords ? 107 + i * 0.1 : null, lat: coords ? -7 : null, arr, dep, m, rev: false });
const line: Geoms = new Map([["m1", [[107.1, -7], [107.2, -7]]], ["m2", [[107.2, -7], [107.3, -7]]], ["m3", [[107.3, -7], [107.4, -7]]]]);
const stops = [stop(1, "A", null, 100, "m1"), stop(2, "B", 200, 260, "m2"), stop(3, "C", 400, 400, "m3"), stop(4, "D", 500, null, null)];
let r = classifyTrain(stops, 50, line);
ok("terjadwal sebelum berangkat (next = asal)", r.status === "scheduled" && r.next === 0 && r.prev === null);
r = classifyTrain(stops, 150, line);
ok("dalam perjalanan: prev/next & fraksi", r.status === "in_transit" && r.prev === 0 && r.next === 1 && Math.abs(r.fraction! - 0.5) < 1e-9);
r = classifyTrain(stops, 230, line);
ok("berhenti di stasiun (dwell): at_station B, prev A, next C", r.status === "at_station" && r.current === 1 && r.prev === 0 && r.next === 2);
r = classifyTrain([stops[0], stops[1], { ...stops[2], m: null }, stops[3]], 450, line);
ok("rute ruas C->D belum tervalidasi -> unresolved_route (di antara stasiun) atau at_station stationOnly", (r.status === "unresolved_route" && r.code === "ROUTE_NOT_VALIDATED" && !!r.reason) || (r.status === "at_station" && r.stationOnly));
r = classifyTrain(stops, 500, line);
ok("tiba di stasiun akhir (waktu tiba) -> at_station tapi hanya ruas sebelumnya (m3) usable", r.status === "at_station" && r.current === 3 || r.status === "unresolved_route");
r = classifyTrain(stops, 501, line);
ok("selesai setelah tiba di tujuan", r.status === "completed" && r.prev === 3 && r.next === null);
ok("origin/destination", r.origin === 0 && r.destination === 3);
r = classifyTrain([stop(1, "A", null, 100, null), stop(2, "B", null, null, null)], 100, line);
ok("<2 perhentian berwaktu -> data_unavailable NO_TIMES", r.status === "data_unavailable" && r.code === "NO_TIMES");
r = classifyTrain([stop(1, "A", null, 100, "m1"), stop(2, "B", 200, null, null, false)], 150, line);
ok("stasiun tanpa koordinat -> unresolved STOP_NO_COORDS (tidak ada posisi pasti)", r.status === "unresolved_route" && r.code === "STOP_NO_COORDS");
r = classifyTrain(stops, 150, new Map([["m1", null]]));
ok("geometri tersimpan tak usable -> unresolved GEOMETRY_UNUSABLE", r.status === "unresolved_route" && r.code === "GEOMETRY_UNUSABLE");
r = classifyTrain(stops, 230, new Map([["m1", null], ["m2", null]]));
ok("berhenti di stasiun tanpa geometri ruas -> at_station stationOnly (digambar di koordinat stasiun)", r.status === "at_station" && r.stationOnly === true);
r = classifyTrain(stops, 150, new Map());
ok("geometri belum dimuat -> tetap in_transit, geometryPending", r.status === "in_transit" && r.geometryPending);
r = classifyTrain(stops, 150, line, { ok: false, code: "OUTSIDE_DATASET" });
ok("di luar masa berlaku dataset -> data_unavailable", r.status === "data_unavailable" && r.code === "OUTSIDE_DATASET");
ok("masa berlaku dataset", datasetAvailability({ effectiveFrom: "2026-12-01", effectiveUntil: null }, "2026-12-21").ok &&
  !datasetAvailability({ effectiveFrom: "2026-12-01", effectiveUntil: null }, "2026-11-30").ok &&
  !datasetAvailability({ effectiveFrom: "2026-12-01", effectiveUntil: "2026-12-10" }, "2026-12-11").ok &&
  datasetAvailability(null, "2026-12-21").ok === false);
const all = new Set(["scheduled", "at_station", "in_transit", "completed", "unresolved_route", "data_unavailable"]);
ok("tidak pernah ada status terlambat", [50, 150, 230, 450, 501].every((x) => all.has(classifyTrain(stops, x, line).status)));
// banyak perhentian (Java: 30 perhentian) tetap menentukan segmen yang benar
const many: SimStop[] = Array.from({ length: 30 }, (_, i) => stop(i + 1, `S${i}`, i * 300, i * 300 + 60, i < 29 ? `m${i}` : null));
const mg: Geoms = new Map(many.slice(0, 29).map((s, i) => [`m${i}`, [[107 + i * 0.01, -7], [107 + (i + 1) * 0.01, -7]] as [number, number][]]));
r = classifyTrain(many, 17 * 300 + 200, mg);
ok("30 perhentian: segmen ke-17 in_transit", r.status === "in_transit" && r.from === 17 && r.to === 18);
ok("30 perhentian: akhir selesai", classifyTrain(many, 29 * 300 + 61, mg).status === "completed");
// lintas tengah malam: waktu layanan > 86400
const night: SimStop[] = [stop(1, "A", null, 82800, "m1"), stop(2, "B", 90000, null, null)];
ok("lintas tengah malam (23:00 → 01:00)", classifyTrain(night, 86400 + 1800, line).status === "in_transit" && classifyTrain(night, 90001, line).status === "completed");

// ---- filter / dedupe
const mkTrip = (id: string, n: string, name: string | null, cat: string | null, region: string | null, names: string[]): Trip =>
  ({ id, trainNumber: n, trainName: name, category: cat, region, baseS: 0, stops: names.map((x, i) => stop(i + 1, x, i * 100, i * 100, null)) });
const mkItem = (trip: Trip, day: number, status: TrainItem["info"]["status"]): TrainItem =>
  ({ key: instanceKey(trip.id, day), trip, dayStartMs: day, info: { ...classifyTrain(trip.stops, 0, line), status } });
const jv = mkTrip("a", "1", "Argo Bromo Anggrek", "Eksekutif", "Jawa", ["Gambir", "Cirebon", "Pasar Senen"]);
const sm = mkTrip("b", "2", "Putri Deli", "Ekonomi", "Sumatra", ["Medan", "Tebing Tinggi"]);
const items = [mkItem(jv, 0, "in_transit"), mkItem(sm, 0, "scheduled")];
ok("filter: cari nomor", filterTrains(items, { q: "1" }).length >= 1 && filterTrains(items, { q: "KA 2" }).length === 0);
ok("filter: cari nama (tak peka huruf besar)", filterTrains(items, { q: "argo bromo" }).length === 1);
ok("filter: cari nama perhentian tengah", filterTrains(items, { q: "cirebon" })[0].trip.id === "a");
ok("filter: cari asal/tujuan", filterTrains(items, { q: "medan" })[0].trip.id === "b" && filterTrains(items, { q: "senen" })[0].trip.id === "a");
ok("filter: status / kategori / wilayah", filterTrains(items, { status: "scheduled" })[0].trip.id === "b" && filterTrains(items, { category: "Eksekutif" }).length === 1 && filterTrains(items, { region: "Sumatra" })[0].trip.id === "b" && filterTrains(items, { q: "medan", region: "Jawa" }).length === 0);
ok("filter: tanpa kriteria = semua", filterTrains(items, {}).length === 2);
ok("urutan: berjalan sebelum terjadwal", sortTrains(items)[0].trip.id === "a");
// dedupe: satu KA pada dua hari layanan berbeda = dua instans; hari layanan sama = kunci sama
const dsA = serviceDayStart(dayStartMs("2026-12-22"), 86400), dsB = serviceDayStart(dayStartMs("2026-12-21"), 0);
ok("kunci instans: dasar +86400 hari berikutnya = hari layanan kemarin (sama dengan ambil ulang kemarin)", dsA === dsB && instanceKey("a", dsA) === instanceKey("a", dsB));
const map = new Map<string, TrainItem>(); for (const it of [mkItem(jv, dsA, "in_transit"), mkItem(jv, dsB, "in_transit"), mkItem(jv, dsB + 86400_000, "scheduled")]) map.set(it.key, it);
ok("tidak ada entitas ganda untuk satu perjalanan/hari", map.size === 2);
ok("nomor KA sama berjalan serentak dilaporkan, tidak dibuang", overlappingNumbers([mkItem(jv, 1, "in_transit"), mkItem({ ...jv, id: "z" }, 2, "at_station"), mkItem(sm, 1, "in_transit")]).join() === "1");

const bad = t.filter(([, v]) => !v);
t.forEach(([n, v]) => console.log(`${v ? "PASS" : "FAIL"}  ${n}`));
console.log(`\n${t.length - bad.length}/${t.length} lulus`);
if (bad.length) process.exit(1);
