import { parseWaText } from "../../src/lib/wa-parse";
import { parseUnit } from "../../src/lib/sarana";

const t: [string, boolean][] = [];
const ok = (n: string, v: boolean) => t.push([n, v]);

const r = parseWaText("12/03/2026\nKA 7 Argo Bromo Anggrek CC 206 13 29 (SLO)\nKA 123 pakai CC 201 05 12 PWT\nAcara lain tanpa data\nKA 7 Argo Bromo Anggrek CC 206 13 29 (SLO)", "2026-12-29");
ok("2 kandidat unik (duplikat dibuang)", r.length === 2);
ok("nomor KA & unit & depo", r[0].trainNumber === "7" && r[0].unit === "CC 206 13 29" && r[0].depot === "SLO" && r[0].cls === "CC 206");
ok("tanggal dari teks", r[0].observedOn === "2026-03-12");
ok("tanpa depo -> null", parseWaText("KA 55 BB 303 21 05", "2026-12-29")[0].depot === null);
ok("tanpa nomor KA -> tidak ada kandidat", parseWaText("CC 201 05 12 PWT lewat", "2026-12-29").length === 0);
ok("tanggal tidak valid diabaikan", parseWaText("31/02/2026\nKA 9 CC 201 05 12", "2026-12-29")[0].observedOn === "2026-12-29");
const p = parseUnit("lok 204 03 01 PWT");
ok("parseUnit contoh pengguna", p?.unit === "CC 204 03 01" && p.cls === "CC 204" && p.depot === "PWT" && p.assumedPrefix);
const q = parseUnit("CC 201 05 12");
ok("parseUnit tanpa depo", q?.cls === "CC 201" && q.depot === null && !q.assumedPrefix);

import { parseKlb, klbToInterchange } from "../../src/lib/klb-parse";
import { interchangeSchema } from "../../src/lib/gapeka/interchange";
const w1 = parseWaText("*CC206 13 63 YK🌧️ - KA 181 Madiun Jaya*\n_*[ Madiun - Pasar Senen ]*_\nPcc : Merapat Walikukun {08.34}\n_*#DJKA²K²⁶ || Wong©NBO*_", "2026-12-29");
ok("pesan WA nyata: 1 kandidat", w1.length === 1);
ok("pesan WA nyata: KA 181, CC 206 13 63, depo YK", w1[0]?.trainNumber === "181" && w1[0]?.unit === "CC 206 13 63" && w1[0]?.depot === "YK");
const KLB = `*Guna Pengaturan Ulang Penyesuaian Stabling KA 734F CL Yogyakarta*
Sabtu, 19 Desember s.d Kamis, 31 Desember 2026

*D6/10189 KLB KRL SK - YK*
SK    14:49
SLO    Ls    14:53
PWS    Ls    14:56
GW    Ls    15:02
DL    Ls    15:07
CE    Ls    15:13
KT    Ls    15:21  Menyusul 733F
SWT    Ls    15:27
BBN    Ls    15:32
LPN    Ls    15:45
YK    15:49

*Rangkaian : Duksar KCI*`;
const k = parseKlb(KLB);
ok("KLB: terbaca", !!k && k.trainNumber === "10189" && k.orderRef === "D6/10189" && k.stops.length === 11);
ok("KLB: tanggal", k?.validFrom === "2026-12-19" && k?.validUntil === "2026-12-31");
ok("KLB: tanpa peringatan", k?.warnings.length === 0);
ok("KLB: Ls = melintas, SK/YK berhenti", k?.stops[1].pass === true && k?.stops[0].pass === false && k?.stops[10].pass === false);
ok("KLB: catatan Menyusul 733F di KT", k?.stops[6].note === "Menyusul 733F");
ok("KLB: rangkaian", k?.formation === "Duksar KCI");
const doc = k ? klbToInterchange(k, "KLB 19-31 Des 2026", ["mon", "thu"]) : null;
ok("KLB: lolos skema railhub-gapeka/1", !!doc && interchangeSchema.safeParse(doc).success);
ok("KLB: awal hanya depart, akhir hanya arrive", doc?.trips[0].stops[0].arrive === undefined && doc?.trips[0].stops[10].depart === undefined);

ok("posisi terakhir (Pcc) menempel pada kandidat", w1[0]?.position === "Merapat Walikukun (08.34)");
import { detectDays } from "../../src/lib/klb-parse";
ok("hari tidak ditebak dari rentang tanggal", detectDays("Sabtu, 19 Desember s.d Kamis, 31 Desember 2026") === null);
ok("hari eksplisit terbaca", JSON.stringify(detectDays("KLB berjalan setiap hari Senin dan Kamis")) === JSON.stringify(["mon", "thu"]));
ok("days masuk ke dokumen", JSON.stringify(doc?.trips[0].days) === JSON.stringify(["mon", "thu"]));
let bad = 0;
for (const [n, v] of t) { console.log(`${v ? "PASS" : "FAIL"}  ${n}`); if (!v) bad++; }
console.log(`\n${t.length - bad}/${t.length} lulus`);
if (bad) process.exit(1);
