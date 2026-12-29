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

let bad = 0;
for (const [n, v] of t) { console.log(`${v ? "PASS" : "FAIL"}  ${n}`); if (!v) bad++; }
console.log(`\n${t.length - bad}/${t.length} lulus`);
if (bad) process.exit(1);
