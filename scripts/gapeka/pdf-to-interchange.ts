/*
 * Mengubah teks DAFTAR WAKTU (pdftotext -layout) menjadi dokumen "railhub-gapeka/1" (dipecah per ukuran) + laporan.
 * Pemakaian: npx tsx scripts/gapeka/pdf-to-interchange.ts <teks.txt> <folder-keluaran> [namaVersi]
 * Aturan: tidak ada data yang dikarang. Hal yang tidak ada di sumber (hari operasi, wilayah) dilaporkan, bukan diisi diam-diam.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { absoluteTimes, fmt, parseText } from "./parse-daftar-waktu";

const [input, outDir, nameArg] = process.argv.slice(2);
if (!input || !outDir) { console.error("pemakaian: <teks.txt> <folder-keluaran> [namaVersi]"); process.exit(1); }
const text = readFileSync(input, "utf8");
const { trips, issues, cover, rowsSeen } = parseText(text);

// kelas dari DAFTAR ISI (hanya bagian lokal/commuter)
const isiClass = new Map<string, string>();
const ISI_RE = /^\s*\d+\s+(\S+)\s{2,}(.+?)\s{2,}(.+?)\s{2,}[A-Z0-9]+-[A-Z0-9]+\s+\d\d:\d\d\s+\d\d:\d\d\s*$/;
for (const l of text.split("\n")) { const m = ISI_RE.exec(l); if (m) isiClass.set(m[1], m[2]); }

if (cover.effectiveDates.size !== 1) { console.error("Tanggal berlaku tidak tunggal:", [...cover.effectiveDates]); process.exit(2); }
const effectiveFrom = [...cover.effectiveDates][0];

type OutTrip = { stops: { station: string }[] } & Record<string, unknown>;
const docs: OutTrip[][] = [];
const cats = new Set<string>();
const MAX_BYTES = 3_000_000;
let chunk: OutTrip[] = [];
let size = 0;
const flush = () => { if (chunk.length) docs.push(chunk); chunk = []; size = 0; };
let noCategory = 0, anomalies = 0;
for (const t of trips) {
  const { times, anomalies: an } = absoluteTimes(t.stops);
  if (an.length) { anomalies++; continue; }
  const category = isiClass.get(t.trainNumber) ?? cover.categoryByTrain.get(t.trainNumber);
  if (!category) noCategory++; else cats.add(category);
  const trip = {
    trainNumber: t.trainNumber,
    trainName: t.trainName,
    ...(category ? { category, serviceType: category } : {}),
    sourceRef: `DAFTAR WAKTU hal. ${t.page}`,
    stops: t.stops.map((s, i) => ({
      station: `code:${s.code}`,
      ...(times[i].arrive !== null ? { arrive: fmt(times[i].arrive!) } : {}),
      ...(times[i].depart !== null ? { depart: fmt(times[i].depart!) } : {}),
    })),
  };
  const b = JSON.stringify(trip).length;
  if (size + b > MAX_BYTES) flush();
  chunk.push(trip); size += b;
}
flush();

const codes = new Map<string, string>();
for (const t of trips) for (const s of t.stops) codes.set(s.code, s.name);
mkdirSync(outDir, { recursive: true });
const name = nameArg ?? `GAPEKA berlaku ${effectiveFrom}`;
const coverage = [...cats].sort().map((value) => ({ type: "category", value, required: true }));
// Seluruh perjalanan masuk SATU versi; dokumen ke-1 membuat versi, dokumen berikutnya (bila ada) ditambahkan ke draft yang sama.
docs.forEach((trs, i) => {
  const doc = {
    format: "railhub-gapeka/1",
    version: {
      name, gapekaLabel: `GAPEKA ${effectiveFrom.slice(0, 4)}`, mode: "full", effectiveFrom,
      notes: "Sumber: PDF DAFTAR WAKTU. Hari operasi TIDAK tercantum di sumber; semua perjalanan diperlakukan berlaku setiap hari (belum diverifikasi). Wilayah tidak tercantum.",
    },
    coverage,
    stationNames: Object.fromEntries(
      [...new Set(trs.flatMap((t) => t.stops.map((x) => x.station)))].map((k) => [k, codes.get(k.slice(5))!]),
    ),
    trips: trs,
  };
  writeFileSync(`${outDir}/gapeka-part-${String(i + 1).padStart(2, "0")}.json`, JSON.stringify(doc));
});

writeFileSync(`${outDir}/stations-in-source.csv`, "code,name\n" + [...codes].sort().map(([c, n]) => `${c},"${n.replace(/"/g, '""')}"`).join("\n"));
const report = {
  effectiveFrom, tripsParsed: trips.length, rowsParsed: rowsSeen, parseIssues: issues.length, tripsSkippedTimeAnomaly: anomalies,
  tripsWithoutCategory: noCategory, categories: cats.size, parts: docs.length, uniqueStationCodes: codes.size,
  notInSource: ["hari operasi", "wilayah"],
};
writeFileSync(`${outDir}/report.json`, JSON.stringify(report, null, 2));
console.log(report);
