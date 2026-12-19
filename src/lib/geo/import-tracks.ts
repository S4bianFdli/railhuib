import { ID_BOUNDS } from "@/lib/geo/stations";
import { ImportError, MAX_ROWS, type Rejected } from "@/lib/geo/import-stations";

export type TrackType = "single" | "double" | "multiple" | "siding" | "unknown";

export type TrackRow = {
  idx: number;
  geometry: { type: "MultiLineString"; coordinates: number[][][] };
  osm_way_id: number | null;
  track_type: TrackType;
  source_reference: string;
};

export type TrackParseResult = {
  format: "geojson";
  totalInput: number;
  rows: TrackRow[];
  rejected: Rejected[];
  warnings: { invalidCodes: number };
};

const ACCEPTED_RAILWAY = new Set(["rail", "narrow_gauge", "light_rail", "subway"]);
const MAX_POINTS_PER_FEATURE = 20000;
const OSM_ID_RE = /^way\/(\d+)$/;

type Props = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : undefined);

function inBounds(lng: number, lat: number) {
  return (
    Number.isFinite(lng) && Number.isFinite(lat) &&
    lat >= ID_BOUNDS.minLat && lat <= ID_BOUNDS.maxLat && lng >= ID_BOUNDS.minLng && lng <= ID_BOUNDS.maxLng
  );
}

/** Mengembalikan daftar garis valid, atau string alasan penolakan. */
function lines(geometry: unknown): number[][][] | string {
  const g = geometry as { type?: string; coordinates?: unknown } | null;
  if (!g || typeof g.type !== "string" || !Array.isArray(g.coordinates)) return "geometri bukan garis";
  let raw: unknown[];
  if (g.type === "LineString") raw = [g.coordinates];
  else if (g.type === "MultiLineString") raw = g.coordinates;
  else return "geometri bukan garis";
  const out: number[][][] = [];
  let points = 0;
  for (const line of raw) {
    if (!Array.isArray(line) || line.length < 2) return "garis kurang dari 2 titik";
    const pts: number[][] = [];
    for (const p of line) {
      if (!Array.isArray(p) || typeof p[0] !== "number" || typeof p[1] !== "number") return "koordinat tidak valid";
      if (!inBounds(p[0], p[1])) return "koordinat di luar Indonesia";
      pts.push([p[0], p[1]]);
    }
    points += pts.length;
    if (points > MAX_POINTS_PER_FEATURE) return "terlalu banyak titik";
    out.push(pts);
  }
  return out.length ? out : "garis kosong";
}

function trackType(props: Props): TrackType {
  const service = str(props["service"]);
  if (service && ["siding", "yard", "spur", "crossover"].includes(service)) return "siding";
  const tracks = Number(str(props["tracks"]));
  if (tracks === 1) return "single";
  if (tracks === 2) return "double";
  if (Number.isFinite(tracks) && tracks >= 3) return "multiple";
  return "unknown";
}

/**
 * GeoJSON jalur (mis. ekspor Overpass Turbo `way["railway"="rail"]`). Tiap fitur = satu potongan jalur.
 * Tidak ada geometri yang dibuat/digabung/ditebak; potongan diimpor apa adanya sebagai "incomplete".
 */
export function parseTracksGeoJson(text: string, fileName: string): TrackParseResult {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new ImportError("File bukan JSON yang valid.");
  }
  const d = doc as { type?: string; features?: unknown };
  if (!d || d.type !== "FeatureCollection" || !Array.isArray(d.features)) {
    throw new ImportError("GeoJSON harus berupa FeatureCollection.");
  }
  if (d.features.length > MAX_ROWS) throw new ImportError(`Maksimal ${MAX_ROWS} fitur per file.`);

  const rows: TrackRow[] = [];
  const rejected: Rejected[] = [];
  const seenWay = new Set<number>();

  d.features.forEach((f, index) => {
    const feat = f as { id?: unknown; properties?: Props; geometry?: unknown } | null;
    if (!feat || typeof feat !== "object") return void rejected.push({ index, reason: "fitur tidak valid" });
    const props: Props = feat.properties && typeof feat.properties === "object" ? feat.properties : {};

    const railway = str(props["railway"]);
    if (!railway) return void rejected.push({ index, reason: "tanpa tag railway" });
    if (!ACCEPTED_RAILWAY.has(railway)) return void rejected.push({ index, reason: `bukan jalur aktif (railway=${railway})` });
    if (str(props["disused"]) === "yes" || str(props["abandoned"]) === "yes") {
      return void rejected.push({ index, reason: "jalur nonaktif (disused/abandoned)" });
    }

    const ls = lines(feat.geometry);
    if (typeof ls === "string") return void rejected.push({ index, reason: ls });

    let wayId: number | null = null;
    for (const c of [feat.id, props["@id"], props["id"]]) {
      const m = OSM_ID_RE.exec(str(c) ?? "");
      if (m && Number.isSafeInteger(Number(m[1]))) { wayId = Number(m[1]); break; }
    }
    if (wayId !== null) {
      if (seenWay.has(wayId)) return void rejected.push({ index, reason: "duplikat dalam file (OSM way sama)" });
      seenWay.add(wayId);
    }

    rows.push({
      idx: index,
      geometry: { type: "MultiLineString", coordinates: ls },
      osm_way_id: wayId,
      track_type: trackType(props),
      source_reference: wayId ? `https://www.openstreetmap.org/way/${wayId}` : `${fileName}#fitur-${index}`,
    });
  });

  return { format: "geojson", totalInput: d.features.length, rows, rejected, warnings: { invalidCodes: 0 } };
}
