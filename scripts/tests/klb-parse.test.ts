import { parseKlb, resolveStops } from "../../src/lib/klb/parse";

const A = `*Pengaturan Perjalanan KLB The Nusantara Eksplorer :*

\`KP/10004 (GMR - YK)\`
*Sabtu, 2 Januari 2027*

GMR : 08.35
GDD : 08.38
BKS : 09.02 - 09.03 (// KA 5524)
CKR : 09.19 (// KA 306)
CN : 11.15 - 11.19 (Normal)
PWT : 13.12 - 13.17 (Normal)
KA : 14.06
YK : 15.23

\`Sarana :\`
*1Lok - 3T1 - 3M1 (Nusantara Eksplorer) - 1P*

*#JI2K26 || ©Anggrek❤️*`;
const B = `*#Salah?RalatAja*,Rabu, 30 Desember 2026

*KP/10306 Kirim Rangkaian LPN - SBI*
LPN    10:00
MGW    Ls    10:08
SLO    10:56  11:01
SRD    Ls    12:57  // 2640F
KRN    14:44  15:08  = 112
SPJ   15:22  15:43  × 441
SBI    16:18

*Rangkaian : KRDI K3 3 11 09 - 12*`;

const t: [string, boolean][] = [];
const ok = (n: string, v: boolean) => t.push([n, v]);
const a = parseKlb(A), b = parseKlb(B);
ok("A: KP, rute, tanggal Sabtu 2 Jan 2027", a.trainNumber === "10004" && a.origin === "GMR" && a.destination === "YK" && a.runDate === "2027-01-02" && !a.warnings.some((w) => w.includes("tidak cocok")));
ok("A: 8 stasiun, jam henti & silang", a.stops.length === 8 && a.stops[2].arrive === "09:02" && a.stops[2].depart === "09:03" && a.stops[2].meets[0].train === "5524" && a.stops[4].note === "normal");
ok("A: 'KA' sebagai kode stasiun tidak tertukar dengan nomor KA", a.stops[6].code === "KA" && a.stops[6].meets.length === 0);
ok("A: komposisi 1Lok-3T1-3M1-1P", JSON.stringify(a.composition.parts) === JSON.stringify([{ count: 1, code: "Lok" }, { count: 3, code: "T1" }, { count: 3, code: "M1" }, { count: 1, code: "P" }]));
ok("A: judul memuat nama KLB", a.title === "KLB The Nusantara Eksplorer");
ok("B: kirim rangkaian, KP 10306, LPN-SBI, 30 Des 2026", b.kind === "kirim_rangkaian" && b.trainNumber === "10306" && b.origin === "LPN" && b.destination === "SBI" && b.runDate === "2026-12-30");
ok("B: 'Ls' = lewat langsung; tiba/berangkat; silang & papasan", b.stops[1].pass && b.stops[1].arrive === "10:08" && b.stops[2].arrive === "10:56" && b.stops[2].depart === "11:01" && b.stops[3].meets[0].symbol === "//" && b.stops[4].meets[0].symbol === "=" && b.stops[5].meets[0].symbol === "×" && b.stops[5].meets[0].train === "441");
ok("B: rangkaian disimpan apa adanya + peringatan", b.composition.raw.startsWith("KRDI K3") && b.composition.parts === null && b.warnings.some((w) => w.includes("apa adanya")));
ok("B: tanggal selalu diberi peringatan untuk moderator", b.warnings.some((w) => w.includes("tanggal jalan")));
const m = new Map([["LPN", ["1"]], ["MGW", ["2"]], ["SLO", []], ["SRD", ["3", "4"]]]);
const r = resolveStops(b, m);
ok("resolve: tak dikenal/ganda -> null + warning, tidak ditebak", r[2].stationId === null && r[3].stationId === null && b.warnings.some((w) => w.includes("SLO")) && b.warnings.some((w) => w.includes("ganda")));
const mid = parseKlb("KP/1 (AAA - BBB)\nSenin, 4 Januari 2027\nAAA 23.50\nCCC 00.20\nBBB 00.50\nSarana : 1Lok");
ok("lewat tengah malam -> dayOffset 1", mid.stops[1].dayOffset === 1 && mid.stops[2].dayOffset === 1);
let f = 0; for (const [n, v] of t) { console.log(`${v ? "PASS" : "FAIL"}  ${n}`); if (!v) f++; }
if (f) { console.log(`${f} GAGAL`); process.exit(1); }
console.log(`${t.length}/${t.length} lulus`);
