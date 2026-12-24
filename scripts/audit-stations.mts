// Audit read-only master stasiun (tanpa menyentuh DB). Pakai: npx tsx scripts/audit-stations.mts <file.json>
import { readFileSync } from "node:fs";
import { parseStationFile, countReasons } from "../src/lib/geo/import-stations";
const f = process.argv[2]; const text = readFileSync(f, "utf8");
const raw = JSON.parse(text); const data: any[] = raw.data;
const res = parseStationFile(text, "master.json");
const by = <T,>(a: T[], k: (x: T) => string) => a.reduce((m: Record<string, number>, x) => (m[k(x)] = (m[k(x)] ?? 0) + 1, m), {});
const dup = (k: (x: any) => string | null) => { const m = new Map<string, number[]>(); data.forEach((x, i) => { const v = k(x); if (v) m.set(v, [...(m.get(v) ?? []), i]); }); return [...m].filter(([, v]) => v.length > 1); };
const out = {
  versi: raw.versi, jumlah_deklarasi: raw.jumlah_data, jumlah_data: data.length,
  parser: { format: res.format, input: res.totalInput, lolos: res.rows.length, ditolak: res.rejected.length, alasan: countReasons(res.rejected), warnings: res.warnings },
  idDuplikat: dup((x) => x.id).length, kodeDuplikat: dup((x) => (x.kode_stasiun && x.kode_stasiun !== "-" ? x.kode_stasiun : null)).map(([k, v]) => [k, v.map((i) => data[i].nama_stasiun)]),
  namaDuplikat: dup((x) => `${x.nama_stasiun}|${x.provinsi}`).map(([k, v]) => [k, v.map((i) => data[i].id)]),
  tanpaKode: data.filter((x) => !x.kode_stasiun || x.kode_stasiun === "-").length,
  koordinat: { terisi: data.filter((x) => x.latitude != null && x.longitude != null).length, tanpa: data.filter((x) => x.latitude == null || x.longitude == null).length,
    luarIndonesia: data.filter((x) => x.latitude != null && (x.latitude < -11.5 || x.latitude > 6.5 || x.longitude < 94.5 || x.longitude > 141.5)).map((x) => x.id),
    nolNol: data.filter((x) => x.latitude === 0 || x.longitude === 0).map((x) => x.id),
    koordinatSama: dup((x) => (x.latitude != null ? `${x.latitude},${x.longitude}` : null)).map(([k, v]) => [k, v.map((i) => data[i].id + " " + data[i].nama_stasiun)]) },
  statusKoordinat: by(data, (x) => x.status_koordinat), statusOperasi: by(data, (x) => x.status_operasi),
  perProvinsi: by(data, (x) => x.provinsi ?? "?"),
  rowsStatusDiImport: by(res.rows, (r) => String(r.status)), koordinatDitahan: res.warnings.coordinatesWithheld,
};
console.log(JSON.stringify(out, null, 1));
