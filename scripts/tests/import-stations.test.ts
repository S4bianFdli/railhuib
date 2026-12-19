import { parseStationFile, parseCsvRecords, ImportError } from "../../src/lib/geo/import-stations";
const t: [string, boolean][] = []; const ok = (n: string, c: boolean) => t.push([n, c]);
const pt = (lng: number, lat: number) => ({ type: "Point", coordinates: [lng, lat] });
const fc = (features: unknown[]) => JSON.stringify({ type: "FeatureCollection", features });

const geo = fc([
  { type: "Feature", id: "node/1001", properties: { "@id": "node/1001", name: "Stasiun Uji A", railway: "station", "railway:ref": "uja", alt_name: "A Lama;Uji Alfa", "name:en": "Uji A Station" }, geometry: pt(107.6, -6.9) },
  { type: "Feature", id: "node/1002", properties: { name: "Halte Uji B", railway: "halt" }, geometry: pt(107.7, -6.95) },
  { type: "Feature", id: "node/1003", properties: { name: "Tram Uji", railway: "tram_stop" }, geometry: pt(107.8, -6.9) },
  { type: "Feature", id: "node/1004", properties: { railway: "station" }, geometry: pt(107.9, -6.9) },
  { type: "Feature", id: "node/1005", properties: { name: "Luar Negeri", railway: "station" }, geometry: pt(10, 50) },
  { type: "Feature", id: "node/1006", properties: { name: "Tertukar", railway: "station" }, geometry: pt(-6.9, 107.6) },
  { type: "Feature", id: "way/2001", properties: { name: "Stasiun Poligon", railway: "station" }, geometry: { type: "Polygon", coordinates: [[[107.0, -6.0], [107.2, -6.0], [107.2, -6.2], [107.0, -6.2], [107.0, -6.0]]] } },
  { type: "Feature", id: "way/2002", properties: { name: "Jalur", railway: "station" }, geometry: { type: "LineString", coordinates: [[107, -6], [108, -6]] } },
  { type: "Feature", id: "node/1001", properties: { name: "Stasiun Uji A", railway: "station" }, geometry: pt(107.6, -6.9) },
  { type: "Feature", id: "node/1008", properties: { name: "Kode Jelek", railway: "station", ref: "terlalu-panjang-sekali" }, geometry: pt(108.0, -7.0) },
  { type: "Feature", id: "node/1009", properties: { name: "Mati", railway: "station", disused: "yes" }, geometry: pt(108.1, -7.0) },
  { type: "Feature", id: "node/1010", properties: { name: "Kode Kembar 1", railway: "station", ref: "KKM" }, geometry: pt(109.0, -7.0) },
  { type: "Feature", id: "node/1011", properties: { name: "Kode Kembar 2", railway: "station", ref: "KKM" }, geometry: pt(109.5, -7.0) },
  { type: "Feature", id: "node/1012", properties: { name: "Stasiun Uji A" }, geometry: pt(107.6003, -6.9003) },
]);
const g = parseStationFile(geo, "overpass.geojson");
const reasons = g.rejected.map((r) => r.reason).join(" | ");
const a = g.rows.find((r) => r.osm_id === 1001);
ok("geojson: kode huruf kecil dinormalkan ke UJA", a?.code === "UJA");
ok("geojson: alt_names digabung tanpa nama utama", JSON.stringify(a?.alt_names) === JSON.stringify(["A Lama", "Uji Alfa", "Uji A Station"]));
ok("geojson: osm type/id & sumber URL OSM", a?.osm_type === "node" && a?.osm_id === 1001 && a?.source_reference === "https://www.openstreetmap.org/node/1001");
ok("geojson: halt diterima", g.rows.some((r) => r.name === "Halte Uji B"));
ok("geojson: tram_stop ditolak", reasons.includes("bukan stasiun (railway=tram_stop)"));
ok("geojson: tanpa nama ditolak", reasons.includes("tanpa nama"));
ok("geojson: luar Indonesia + lat/lng tertukar ditolak", g.rejected.filter((r) => r.reason === "koordinat di luar Indonesia").length === 2);
const poly = g.rows.find((r) => r.name === "Stasiun Poligon");
ok("geojson: poligon -> titik tengah & ditandai perkiraan", !!poly && Math.abs(poly.lat! - -6.08) < 0.2 && poly.source_reference.includes("perkiraan"));
ok("geojson: LineString ditolak", reasons.includes("geometri bukan titik/poligon"));
ok("geojson: duplikat OSM ID dalam file ditolak", reasons.includes("duplikat dalam file (OSM ID sama)"));
ok("geojson: nama+lokasi sama (tanpa osm id) ditolak", reasons.includes("duplikat dalam file (nama & lokasi sama)"));
ok("geojson: kode kembar ditolak", reasons.includes("duplikat dalam file (kode sama)"));
ok("geojson: disused ditolak", reasons.includes("stasiun nonaktif (disused/abandoned)"));
const kj = g.rows.find((r) => r.name === "Kode Jelek");
ok("geojson: kode tak valid -> stasiun tetap masuk, kode null, warning", kj?.code === null && g.warnings.invalidCodes === 1);
ok("geojson: idx = nomor fitur asli", a?.idx === 0 && poly?.idx === 6);
ok("geojson: totalInput = 14, valid+rejected = 14", g.totalInput === 14 && g.rows.length + g.rejected.length === 14);

const csv = "\uFEFFNama;Latitude;Longitude;Kode;Alt_Names;osm_type;osm_id\r\n" +
  '"Stasiun Koma, Uji";-6,9;107,6;KOM;Alt Satu|Alt Dua;node;5001\r\n' +
  "Tanpa Koordinat;;;;;;\r\n" +
  "Di Luar;50;10;;;;\r\n" +
  "Baris Ketiga;-7.1;107.9;;;way;abc\r\n";
const c = parseStationFile(csv, "stasiun.csv");
ok("csv: BOM, delimiter ';', kutip, desimal koma", c.rows[0]?.name === "Stasiun Koma, Uji" && c.rows[0].lat === -6.9 && c.rows[0].lng === 107.6);
ok("csv: alt_names dipisah |", JSON.stringify(c.rows[0]?.alt_names) === JSON.stringify(["Alt Satu", "Alt Dua"]));
ok("csv: koordinat kosong & luar Indonesia ditolak", c.rejected.length === 2);
ok("csv: osm_id tidak valid -> null (bukan ditebak)", c.rows[1]?.osm_id === null && c.rows[1]?.osm_type === null);
ok("csv: source_reference default menyebut nomor baris", c.rows[1]?.source_reference === "stasiun.csv#baris-5");
ok("csv: parser kutip ganda escaped", parseCsvRecords('a,b\n"x ""q"" y",2\n')[1][0] === 'x "q" y');

const thrown = (f: () => unknown) => { try { f(); return null; } catch (e) { return e instanceof ImportError ? e.message : "bukan ImportError"; } };
ok("JSON rusak ditolak", thrown(() => parseStationFile("{bad", "x.geojson")) === "File bukan JSON yang valid.");
ok("bukan FeatureCollection ditolak", thrown(() => parseStationFile('{"type":"Point"}', "x.geojson")) !== null);
ok("ekstensi tak dikenal ditolak", thrown(() => parseStationFile("a", "x.xlsx")) !== null);
ok("CSV tanpa kolom wajib ditolak", thrown(() => parseStationFile("a,b\n1,2\n", "x.csv")) !== null);
ok("CSV tanpa baris data ditolak", thrown(() => parseStationFile("name,lat,lng\n", "x.csv")) !== null);

let f = 0; for (const [n, v] of t) { console.log((v ? "PASS " : "FAIL ") + n); if (!v) f++; }
console.log(f ? `${f} GAGAL` : `semua ${t.length} lulus`);
process.exit(f ? 1 : 0);
