import { parseTracksGeoJson } from "../../src/lib/geo/import-tracks";
const t: [string, boolean][] = []; const ok = (n: string, c: boolean) => t.push([n, c]);
const ls = (c: number[][]) => ({ type: "LineString", coordinates: c });
const f = (id: string | undefined, props: Record<string, unknown>, geometry: unknown) => ({ type: "Feature", id, properties: props, geometry });
const doc = JSON.stringify({ type: "FeatureCollection", features: [
  f("way/1", { railway: "rail", tracks: "2" }, ls([[107.6, -6.9], [107.7, -6.95]])),
  f("way/2", { railway: "rail", tracks: "1" }, { type: "MultiLineString", coordinates: [[[110, -7], [110.1, -7.1]], [[110.2, -7.2], [110.3, -7.3]]] }),
  f("way/3", { railway: "rail", service: "siding" }, ls([[108, -7], [108.1, -7.1]])),
  f("way/4", { railway: "abandoned" }, ls([[108, -7], [108.1, -7.1]])),
  f("way/5", { railway: "rail", disused: "yes" }, ls([[108, -7], [108.1, -7.1]])),
  f("way/6", { highway: "residential" }, ls([[108, -7], [108.1, -7.1]])),
  f("way/7", { railway: "rail" }, ls([[10, 50], [10.1, 50.1]])),
  f("way/8", { railway: "rail" }, ls([[108, -7]])),
  f("way/9", { railway: "rail" }, { type: "Point", coordinates: [108, -7] }),
  f("way/1", { railway: "rail" }, ls([[107.6, -6.9], [107.7, -6.95]])),
  f(undefined, { railway: "rail", tracks: "4" }, ls([[109, -7], [109.1, -7.1]])),
  f("way/12", { railway: "light_rail" }, ls([[106.8, -6.2], [106.9, -6.25]])),
  f("way/13", { railway: "rail" }, ls([[107, "x" as unknown as number], [107.1, -6]])),
] });
const r = parseTracksGeoJson(doc, "jalur.geojson");
const w = (id: number) => r.rows.find((x) => x.osm_way_id === id);
ok("diterima: 1,2,3,tanpa-id,12 = 5 baris", r.rows.length === 5);
ok("tracks=2 -> double", w(1)?.track_type === "double");
ok("MultiLineString dua bagian dipertahankan", w(2)?.geometry.coordinates.length === 2 && w(2)?.track_type === "single");
ok("service=siding -> siding", w(3)?.track_type === "siding");
ok("tracks>=3 -> multiple, tanpa OSM id", r.rows.find((x) => x.osm_way_id === null)?.track_type === "multiple");
ok("light_rail diterima, tanpa tracks -> unknown", w(12)?.track_type === "unknown");
const why = r.rejected.map((x) => x.reason).join("|");
ok("abandoned ditolak", why.includes("railway=abandoned"));
ok("disused ditolak", why.includes("disused"));
ok("bukan railway ditolak", why.includes("tanpa tag railway"));
ok("di luar Indonesia ditolak", why.includes("di luar Indonesia"));
ok("garis 1 titik ditolak", why.includes("kurang dari 2 titik"));
ok("Point ditolak", why.includes("bukan garis"));
ok("way ganda dalam file ditolak", why.includes("OSM way sama"));
ok("koordinat non-angka ditolak", why.includes("koordinat tidak valid"));
ok("referensi sumber OSM", w(1)?.source_reference === "https://www.openstreetmap.org/way/1");
let thrown = false; try { parseTracksGeoJson('{"type":"Point"}', "x.json"); } catch { thrown = true; }
ok("bukan FeatureCollection ditolak", thrown);
let f2 = 0; for (const [n, v] of t) { console.log((v ? "PASS " : "FAIL ") + n); if (!v) f2++; }
console.log(f2 ? `${f2} GAGAL` : `semua ${t.length} lulus`);
process.exit(f2 ? 1 : 0);
