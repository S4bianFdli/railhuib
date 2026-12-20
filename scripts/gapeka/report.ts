import { readFileSync } from "node:fs";
import { parseText, absoluteTimes } from "./parse-daftar-waktu";
const { trips, issues, rowsSeen, pageCount } = parseText(readFileSync(process.argv[2], "utf8"));
console.log({ pageCount, trips: trips.length, rowsSeen, issues: issues.length });
const kinds: Record<string, number> = {};
for (const i of issues) kinds[i.kind] = (kinds[i.kind] ?? 0) + 1;
console.log(kinds);
console.log(issues.slice(0, 15));
const byNum = new Map<string, number>();
for (const t of trips) byNum.set(t.trainNumber, (byNum.get(t.trainNumber) ?? 0) + 1);
console.log("nomor KA unik", byNum.size, "nomor muncul >1x", [...byNum].filter(([, n]) => n > 1).length, [...byNum].filter(([, n]) => n > 1).slice(0, 10));
console.log("trip <2 stop", trips.filter((t) => t.stops.length < 2).length);
let an = 0, noTime = 0; const ex: unknown[] = [];
for (const t of trips) { const a = absoluteTimes(t.stops); if (a.anomalies.length) { an++; if (ex.length < 6) ex.push({ k: t.trainNumber, p: t.page, a: a.anomalies.slice(0, 2) }); } if (!a.times.some((x) => x.arrive !== null || x.depart !== null)) noTime++; }
console.log({ tripsWithAnomalies: an, tripsWithoutAnyTime: noTime }); console.log(ex);
const seqBad = trips.filter((t) => t.stops.some((s, i) => s.seq !== i + 1 && i > 0 && s.seq !== t.stops[i - 1].seq + 1)).length;
console.log("trip dengan loncatan nomor urut", seqBad);
const gap = trips.filter((t) => t.stops.some((s, i) => s.seq !== i + 1));
console.log("trip dengan nomor urut tidak 1..n (kemungkinan baris hilang):", gap.length, gap.slice(0, 10).map((t) => `${t.trainNumber}@${t.page}`));
const cnt = new Map<string, number>(); for (const t of trips) for (const s of t.stops) cnt.set(s.code, (cnt.get(s.code) ?? 0) + 1);
console.log("kode stasiun unik", cnt.size);
const names = new Map<string, Set<string>>(); for (const t of trips) for (const s of t.stops) { if (!names.has(s.code)) names.set(s.code, new Set()); names.get(s.code)!.add(s.name); }
console.log("kode dengan >1 nama", [...names].filter(([, v]) => v.size > 1).slice(0, 10).map(([k, v]) => [k, [...v]]));
