import { readFileSync } from "node:fs";
import { parseStationFile } from "../../src/lib/geo/import-stations";
const t: [string, boolean][] = []; const ok = (n: string, c: boolean) => t.push([n, c]);
const mk = (o: Record<string, unknown>) => ({ sumber_url: "https://id.wikipedia.org/x", status_operasi: "Beroperasi", provinsi: "Jawa Barat", daop_divre: "Daop 2", ...o });
const doc = JSON.stringify({ nama_dataset: "TrackKA - Master", data: [
  mk({ id: "STN-1", nama_stasiun: "Cocok", kode_stasiun: "CCK", latitude: -6.9, longitude: 107.6, status_koordinat: "cocok_nama_tepat", sumber_koordinat: ["BIG_SATUPETA", "BNPB"], detail_koordinat: { nama_sumber: "Cocok Baru" } }),
  mk({ id: "STN-2", nama_stasiun: "Tanpa Koordinat", kode_stasiun: "-", status_koordinat: "belum_ditemukan" }),
  mk({ id: "STN-3", nama_stasiun: "Mirip", kode_stasiun: "MRP", status_koordinat: "nama_mirip_perlu_verifikasi", kandidat_nama_mirip: [{ nama_sumber: "Miripp", latitude: -7, longitude: 108 }] }),
  mk({ id: "STN-4", nama_stasiun: "Perlu Cek", kode_stasiun: "PCK", latitude: -7.5, longitude: 110.7, status_koordinat: "ditemukan_perlu_pemeriksaan_sumber", url_sumber_koordinat: "https://mapcarta.com/N1" }),
  mk({ id: "STN-5", nama_stasiun: "Catatan Kaki", kode_stasiun: "JMS [ a ]", status_koordinat: "belum_ditemukan" }),
  mk({ id: "STN-6", nama_stasiun: "Kode Jelek", kode_stasiun: "PBM X5", status_koordinat: "belum_ditemukan" }),
  mk({ id: "STN-7", nama_stasiun: "Kembar Satu", kode_stasiun: "KMB", status_koordinat: "belum_ditemukan" }),
  mk({ id: "STN-8", nama_stasiun: "Kembar Dua", kode_stasiun: "KMB", status_koordinat: "belum_ditemukan" }),
  mk({ id: "STN-1", nama_stasiun: "ID Ganda", status_koordinat: "belum_ditemukan" }),
  mk({ id: "STN-10", nama_stasiun: "Terverifikasi Peta", kode_stasiun: "TVP", latitude: -7.2, longitude: 108.1, status_koordinat: "terverifikasi_peta_dan_referensi" }),
  mk({ id: "STN-9", nama_stasiun: "Luar Negeri", latitude: 10, longitude: 50, status_koordinat: "cocok_nama_tepat" }),
] });
const r = parseStationFile(doc, "master.json");
const by = (id: string) => r.rows.find((x) => x.source_reference.startsWith(id));
ok("format terdeteksi trackka", r.format === "trackka");
ok("koordinat cocok persis dipakai", by("STN-1")?.lat === -6.9 && by("STN-1")?.lng === 107.6);
ok("nama sumber berbeda jadi nama alternatif", by("STN-1")?.alt_names[0] === "Cocok Baru");
ok("tanpa koordinat -> null", by("STN-2")?.lat === null);
ok("nama mirip: koordinat tidak dipakai, kandidat dicatat", by("STN-3")?.lat === null && by("STN-3")!.source_reference.includes("-7,108"));
ok("perlu pemeriksaan: tidak dipakai, dicatat", by("STN-4")?.lat === null && by("STN-4")!.source_reference.includes("mapcarta"));
ok("kode catatan kaki dibersihkan", by("STN-5")?.code === "JMS");
ok("kode tak valid diabaikan", by("STN-6")?.code === null && r.warnings.invalidCodes === 1);
ok("kode ganda dibuang untuk semuanya", by("STN-7")?.code === null && by("STN-8")?.code === null && r.warnings.duplicateCodesDropped === 2);
ok("ID ganda ditolak", r.rejected.some((x) => x.reason.includes("ID sama")));
ok("koordinat luar Indonesia tidak dipakai", by("STN-9")?.lat === null);
ok("atribut provinsi/daop/status terbawa", by("STN-1")?.province === "Jawa Barat" && by("STN-1")?.daop_divre === "Daop 2" && by("STN-1")?.status === "Beroperasi");
ok("status terverifikasi silang dipakai sebagai titik", by("STN-10")?.lat === -7.2 && by("STN-10")!.source_reference.includes("terverifikasi_peta_dan_referensi"));
ok("hitungan peringatan", r.warnings.coordinatesWithheld === 3 && r.rows.length === 10);

const real = process.env.TRACKKA_FILE;
if (real) {
  const p = parseStationFile(readFileSync(real, "utf8"), "master.json");
  const withGeo = p.rows.filter((x) => x.lat !== null).length;
  console.log("FILE ASLI:", JSON.stringify({ total: p.totalInput, rows: p.rows.length, rejected: p.rejected.length, withGeo, warnings: p.warnings }));
  ok("file asli: 1070 baris, >=604 bertitik", p.rows.length === 1070 && withGeo >= 604);
}
let f = 0; for (const [n, v] of t) { console.log((v ? "PASS " : "FAIL ") + n); if (!v) f++; }
console.log(f ? `${f} GAGAL` : `semua ${t.length} lulus`);
process.exit(f ? 1 : 0);
