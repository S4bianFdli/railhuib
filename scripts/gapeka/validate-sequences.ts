/*
 * Uji integrasi data NYATA di luar database: dokumen GAPEKA (railhub-gapeka/1) × berkas master stasiun.
 * Pemakaian: npx tsx scripts/gapeka/validate-sequences.ts <gapeka.json> <master-stasiun.json>
 * Mengikuti aturan impor: koordinat hanya dari status tepercaya; kode ganda dibuang; nama harus kompatibel.
 */
import { readFileSync } from "node:fs";
import { parseStationFile } from "@/lib/geo/import-stations";
import { interchangeSchema, parseTimeToSeconds } from "@/lib/gapeka/interchange";
import { namesCompatible } from "@/lib/gapeka/station-match";
import { validateTripSequence, type VStop } from "@/lib/routes/trip-validation";

const [gfile, sfile] = process.argv.slice(2);
const doc = interchangeSchema.parse(JSON.parse(readFileSync(gfile, "utf8")));
const st = parseStationFile(readFileSync(sfile, "utf8"), "master.json");
const byCode = new Map<string, (typeof st.rows)[number]>();
for (const r of st.rows) if (r.code) byCode.set(r.code, r);

const status = new Map<string, "ok" | "no_code" | "name_mismatch">();
for (const [ref, name] of Object.entries(doc.stationNames ?? {})) {
  const row = byCode.get(ref.slice(5));
  if (!row) status.set(ref, "no_code");
  else status.set(ref, namesCompatible(name, [row.name, ...row.alt_names]) ? "ok" : "name_mismatch");
}
const count = (v: string) => [...status.values()].filter((x) => x === v).length;
let trips = 0, importable = 0, withCoordsAll = 0, legs = 0, legsNoCoords = 0;
const badPairs = new Map<string, { n: number; detail: string }>();
const issueCount = new Map<string, number>(); const examples: string[] = []; const flagged = new Set<string>();
for (const t of doc.trips) {
  trips++;
  if (!t.stops.every((s) => status.get(s.station) === "ok")) continue;
  importable++;
  const vs: VStop[] = t.stops.map((s) => {
    const r = byCode.get(s.station.slice(5))!;
    return { station: s.station, lng: r.lng, lat: r.lat, arr: s.arrive ? parseTimeToSeconds(s.arrive) : null, dep: s.depart ? parseTimeToSeconds(s.depart) : null };
  });
  const v = validateTripSequence(vs);
  legs += v.legs; legsNoCoords += v.legsWithoutCoords;
  if (v.legsWithoutCoords === 0) withCoordsAll++;
  for (const i of v.issues) { issueCount.set(i.code, (issueCount.get(i.code) ?? 0) + 1); flagged.add(`${i.code}:${t.trainNumber}`); if (i.code === "IMPLAUSIBLE_SPEED") { const k = i.detail.split(": ")[0]; const cur = badPairs.get(k) ?? { n: 0, detail: i.detail }; cur.n++; badPairs.set(k, cur); } }
}
console.log({
  stasiunDiGapeka: status.size, kodeCocok: count("ok"), kodeTidakAdaDiMaster: count("no_code"), namaTidakCocok: count("name_mismatch"),
  koordinatDipakaiDariMaster: st.rows.filter((r) => r.lat !== null).length,
  trips, tripsBisaDiimpor: importable, tripsSemuaStasiunBerkoordinat: withCoordsAll, legs, legsTanpaKoordinat: legsNoCoords,
  isu: Object.fromEntries(issueCount),
});
const nameOf = (ref: string) => `${ref.slice(5)} (${doc.stationNames?.[ref] ?? "?"})`;
console.log("pasangan stasiun berkecepatan mustahil (perlu cek koordinat/kode):");
for (const [k, v] of [...badPairs].sort((a, b) => b[1].n - a[1].n)) { const [x, y] = k.split("→"); console.log(`  ${nameOf(x)} → ${nameOf(y)} | ${v.n} KA | ${v.detail.split(": ")[1]}`); }
void examples;
