import { parseCandidate } from "../../src/lib/geo/candidates";
const t: [string, boolean][] = []; const ok = (n: string, c: boolean) => t.push([n, c]);
const a = parseCandidate('STN-3 | https://id.wikipedia.org/x | koordinat-kandidat TIDAK dipakai (nama mirip "Miripp (lama)"): -7,108');
ok("nama mirip dengan tanda kurung di nama", a?.lat === -7 && a?.lng === 108 && a.note.includes("Miripp"));
const b = parseCandidate("STN-4 | u | koordinat-kandidat TIDAK dipakai (ditemukan_perlu_pemeriksaan_sumber): -7.51344,110.74787 https://mapcarta.com/N1");
ok("kandidat desimal", b?.lat === -7.51344 && b?.lng === 110.74787);
ok("tanpa kandidat -> null", parseCandidate("STN-1 | u | koordinat: BIG (nama cocok persis)") === null);
ok("null/undefined -> null", parseCandidate(null) === null && parseCandidate(undefined) === null);
ok("di luar Indonesia -> null", parseCandidate("koordinat-kandidat TIDAK dipakai (x): 50,10") === null);
let f = 0; for (const [n, v] of t) { console.log((v ? "PASS " : "FAIL ") + n); if (!v) f++; }
console.log(f ? `${f} GAGAL` : `semua ${t.length} lulus`);
process.exit(f ? 1 : 0);
