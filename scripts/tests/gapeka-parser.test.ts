import { absoluteTimes, parseText } from "../gapeka/parse-daftar-waktu";
import { namesCompatible } from "../../src/lib/gapeka/station-match";
import { interchangeSchema } from "../../src/lib/gapeka/interchange";

const t: [string, boolean][] = [];
const ok = (n: string, v: boolean) => t.push([n, v]);

const cover = `
                                         DAFTAR WAKTU
Berlaku Mulai Tanggal 01 Desember 2026
ISI:
       1. KA 7 (Uji) Relasi AAA - CCC
       2. KA ARGO
       3. Untuk keperluan angkutan penumpang
`;
const table = `KA 7 (Uji) Relasi AAA - CCC
                                   Kecepatan
No.       Stasiun dan Perhentian   Maksimum    Datang     Berangkat                Keterangan
                                   (Km/Jam)
 1    Alpha (AAA)                     90          -       23:50:00
 2    Beta (BBB)                      90         Ls       00:10:00 // ka 9 (ka 9 =)
      Charlie Panjang
 3                                     0       00:30:00         -
      Terminal (CCC)

KA 8 (Uji) Relasi CCC - AAA
                                   Kecepatan
No.       Stasiun dan Perhentian   Maksimum    Datang     Berangkat                Keterangan
 1    Charlie Panjang Terminal (CCC)  60          -         05:00:00
 2    Delta (DDD)                     60        Berh           Sb
 3    Alpha (AAA)                      0       05:30:00         -
`;
const r = parseText(cover + "\f" + table);
ok("2 tabel terbaca, sampul tidak dihitung", r.trips.length === 2);
ok("tanpa isu", r.issues.length === 0);
ok("tanggal berlaku dari sampul", [...r.cover.effectiveDates][0] === "2026-12-01");
ok("kategori dari sampul", r.cover.categoryByTrain.get("7") === "KA ARGO");
const a = r.trips[0];
ok("nama terpecah digabung", a.stops[2].name === "Charlie Panjang Terminal" && a.stops[2].code === "CCC");
ok("Ls = lewat tanpa waktu datang", a.stops[1].pass && a.stops[1].arrive === null && a.stops[1].depart === "00:10:00");
ok("keterangan dipertahankan", a.stops[1].note?.startsWith("//") === true);
ok("Berh/Sb dicatat tanpa ditafsirkan", r.trips[1].stops[1].flag === "Berh,Sb" && r.trips[1].stops[1].arrive === null && r.trips[1].stops[1].depart === null);
const { times, anomalies } = absoluteTimes(a.stops);
ok("lewat tengah malam -> +24 jam", times[1].depart === 86400 + 600 && times[2].arrive === 86400 + 1800 && anomalies.length === 0);
const back = absoluteTimes([
  { seq: 1, name: "x", code: "XXX", speed: 1, arrive: null, pass: false, flag: null, depart: "10:00:00", note: null },
  { seq: 2, name: "y", code: "YYY", speed: 1, arrive: "09:00:00", pass: false, flag: null, depart: null, note: null },
]);
ok("mundur kecil ditandai anomali, tidak dibetulkan", back.anomalies.length === 1);

ok("nama: varian 'd.h.'", namesCompatible("Bojonegoro", ["Bojonegoro d.h. Bodjonegoro NIS"]));
ok("nama: tanda kurung", namesCompatible("Wates", ["Wates (Kulon Progo)"]));
ok("nama: salah eja kecil", namesCompatible("Surodadi", ["Suradadi"]));
ok("nama: singkatan Univ.", namesCompatible("Univ. Pancasila", ["Universitas Pancasila"]));
ok("nama: JIS vs Jetis ditolak", !namesCompatible("Jakarta International Stadium", ["Jetis (Grobogan)"]));
ok("nama: alt_names dipakai", namesCompatible("Tanjungpriuk", ["Tanjung Priok", "Tanjungpriuk"]));

const doc = {
  format: "railhub-gapeka/1",
  version: { name: "uji", mode: "full", effectiveFrom: "2026-12-01" },
  coverage: [{ type: "category", value: "KA ARGO" }],
  stationNames: { "code:AAA": "Alpha" },
  trips: [{ trainNumber: "7", stops: [{ station: "code:AAA", depart: "23:50" }, { station: "STA-0002", arrive: "00:30+1" }] }],
};
ok("skema menerima code: dan stationNames", interchangeSchema.safeParse(doc).success);
ok("skema menolak kode huruf kecil", !interchangeSchema.safeParse({ ...doc, stationNames: { "code:aaa": "x" } }).success);

let f = 0; for (const [n, v] of t) { console.log((v ? "PASS " : "FAIL ") + n); if (!v) f++; }
console.log(f ? `${f} GAGAL` : `semua ${t.length} lulus`);
process.exit(f ? 1 : 0);
