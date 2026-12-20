import { daysToMask, formatSeconds, interchangeSchema, maskToDays, parseTimeToSeconds, tripToRpc } from "../../src/lib/gapeka/interchange";
const t: [string, boolean][] = []; const ok = (n: string, c: boolean) => t.push([n, c]);
ok("06:10 -> 22200", parseTimeToSeconds("06:10") === 22200);
ok("00:15+1 -> 87300", parseTimeToSeconds("00:15+1") === 87300);
ok("detik dengan 06:10:30", parseTimeToSeconds("06:10:30") === 22230);
ok("jam 24:00 ditolak", parseTimeToSeconds("24:00") === null);
ok("menit 60 ditolak", parseTimeToSeconds("06:60") === null);
ok("teks ditolak", parseTimeToSeconds("pagi") === null);
ok("format balik", formatSeconds(22200) === "06:10" && formatSeconds(87300) === "00:15+1" && formatSeconds(null) === null);
ok("mask daily = 127", daysToMask("daily") === 127);
ok("mask Sen+Jum = 17", daysToMask(["mon", "fri"]) === 17);
ok("mask balik", maskToDays(17).join() === "mon,fri");

const base = {
  format: "railhub-gapeka/1",
  version: { name: "Uji", effectiveFrom: "2026-01-01" },
  coverage: [{ type: "region", value: "Daop 1" }],
  trips: [{ trainNumber: "101", stops: [{ station: "STA-0001", depart: "06:00" }, { station: "STA-0002", arrive: "07:00" }] }],
};
ok("dokumen minimal valid", interchangeSchema.safeParse(base).success);
ok("tanpa coverage ditolak", !interchangeSchema.safeParse({ ...base, coverage: [] }).success);
ok("format salah ditolak", !interchangeSchema.safeParse({ ...base, format: "x" }).success);
ok("stasiun berupa nama teks ditolak", !interchangeSchema.safeParse({ ...base, trips: [{ trainNumber: "1", stops: [{ station: "Gambir", depart: "06:00" }, { station: "STA-0002", arrive: "07:00" }] }] }).success);
ok("perjalanan 1 perhentian ditolak", !interchangeSchema.safeParse({ ...base, trips: [{ trainNumber: "1", stops: [{ station: "STA-0001", depart: "06:00" }] }] }).success);
ok("field tak dikenal ditolak", !interchangeSchema.safeParse({ ...base, extra: 1 }).success);
const p = interchangeSchema.parse(base);
const m = new Map([["STA-0001", "u1"], ["STA-0002", "u2"]]);
const r = tripToRpc(p.trips[0], m);
ok("tripToRpc memetakan", r.row !== undefined && r.row.stops[0].station_id === "u1" && r.row.stops[0].departure_s === 21600 && r.row.stops[1].arrival_s === 25200 && r.row.operating_days === 127);
const r2 = tripToRpc(p.trips[0], new Map([["STA-0001", "u1"]]));
ok("stasiun tak dikenal dilaporkan", r2.missing?.[0] === "STA-0002");
let f = 0; for (const [n, v] of t) { console.log((v ? "PASS " : "FAIL ") + n); if (!v) f++; }
console.log(f ? `${f} GAGAL` : `semua ${t.length} lulus`);
process.exit(f ? 1 : 0);
