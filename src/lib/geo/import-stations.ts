import { ID_BOUNDS } from "@/lib/geo/stations";
import { looksLikeTrackka, parseTrackkaMaster } from "@/lib/geo/import-trackka";

/** Baris yang lolos validasi dan siap dikirim ke fungsi database import_stations. */
export type ImportRow = {
  idx: number;
  name: string;
  alt_names: string[];
  code: string | null;
  lat: number | null;
  lng: number | null;
  osm_type: "node" | "way" | "relation" | null;
  osm_id: number | null;
  source_reference: string;
  province?: string | null;
  daop_divre?: string | null;
  status?: string | null;
};

export type Rejected = { index: number; reason: string };

export type ParseResult = {
  format: "geojson" | "csv" | "trackka";
  totalInput: number;
  rows: ImportRow[];
  rejected: Rejected[];
  warnings: { invalidCodes: number; duplicateCodesDropped?: number; withoutCoordinates?: number; coordinatesWithheld?: number };
};

export const MAX_ROWS = 20000;
export const MAX_FILE_BYTES = 4 * 1024 * 1024; // batas body fungsi Vercel ~4,5 MB

const CODE_RE = /^[A-Z0-9]{2,6}$/;
const OSM_ID_RE = /^(node|way|relation)\/(\d+)$/;
const STATION_TAGS = new Set(["station", "halt"]);

type Props = Record<string, unknown>;

function str(v: unknown): string | undefined {
  if (typeof v === "string") {
    const t = v.trim();
    return t.length ? t : undefined;
  }
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return undefined;
}

function inBounds(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= ID_BOUNDS.minLat &&
    lat <= ID_BOUNDS.maxLat &&
    lng >= ID_BOUNDS.minLng &&
    lng <= ID_BOUNDS.maxLng
  );
}

function parseOsmId(featureId: unknown, props: Props) {
  const candidates = [featureId, props["@id"], props["id"]];
  for (const c of candidates) {
    const s = str(c);
    const m = s ? OSM_ID_RE.exec(s) : null;
    if (m) {
      const id = Number(m[2]);
      if (Number.isSafeInteger(id) && id > 0) return { type: m[1] as "node" | "way" | "relation", id };
    }
  }
  return null;
}

function splitList(v: unknown, sep: RegExp): string[] {
  const s = str(v);
  return s ? s.split(sep).map((x) => x.trim()).filter(Boolean) : [];
}

function buildAltNames(name: string, extra: string[]): string[] {
  const seen = new Set<string>([name.toLowerCase()]);
  const out: string[] = [];
  for (const a of extra) {
    const k = a.toLowerCase();
    if (a.length >= 1 && a.length <= 120 && !seen.has(k)) {
      seen.add(k);
      out.push(a);
    }
    if (out.length >= 20) break;
  }
  return out;
}

/** Titik tengah poligon = rata-rata simpul cincin luar (aproksimasi; ditandai pada source_reference). */
function ringCentroid(ring: unknown): [number, number] | null {
  if (!Array.isArray(ring) || ring.length < 3) return null;
  let sx = 0, sy = 0, n = 0;
  for (const p of ring) {
    if (!Array.isArray(p) || typeof p[0] !== "number" || typeof p[1] !== "number") return null;
    sx += p[0];
    sy += p[1];
    n++;
  }
  return n ? [sx / n, sy / n] : null;
}

function extractPoint(geometry: unknown): { lng: number; lat: number; approx: boolean } | null {
  const g = geometry as { type?: string; coordinates?: unknown } | null;
  if (!g || typeof g.type !== "string") return null;
  if (g.type === "Point" && Array.isArray(g.coordinates)) {
    const [lng, lat] = g.coordinates as number[];
    if (typeof lng === "number" && typeof lat === "number") return { lng, lat, approx: false };
    return null;
  }
  if (g.type === "Polygon" && Array.isArray(g.coordinates)) {
    const c = ringCentroid((g.coordinates as unknown[])[0]);
    return c ? { lng: c[0], lat: c[1], approx: true } : null;
  }
  if (g.type === "MultiPolygon" && Array.isArray(g.coordinates)) {
    const first = (g.coordinates as unknown[][])[0];
    const c = first ? ringCentroid(first[0]) : null;
    return c ? { lng: c[0], lat: c[1], approx: true } : null;
  }
  return null;
}

type Candidate = Omit<ImportRow, "idx" | "source_reference"> & { source_reference: string };

function finalize(
  format: ParseResult["format"],
  total: number,
  candidates: { index: number; row: Candidate }[],
  rejected: Rejected[],
  invalidCodes: number,
): ParseResult {
  // Dedupe di dalam file: kunci OSM, kode, atau (nama + sel ~220 m).
  const seenOsm = new Set<string>();
  const seenCode = new Set<string>();
  const seenCell = new Set<string>();
  const rows: ImportRow[] = [];
  for (const { index, row } of candidates) {
    const osmKey = row.osm_type && row.osm_id ? `${row.osm_type}/${row.osm_id}` : null;
    const nn = row.name.toLowerCase().replace(/^(stasiun|halte)\s+/, "");
    const cell =
      row.lat !== null && row.lng !== null
        ? `${nn}|${Math.round(row.lat * 500)}|${Math.round(row.lng * 500)}`
        : `${nn}|tanpa-koordinat|${index}`;
    if (osmKey && seenOsm.has(osmKey)) { rejected.push({ index, reason: "duplikat dalam file (OSM ID sama)" }); continue; }
    if (row.code && seenCode.has(row.code)) { rejected.push({ index, reason: "duplikat dalam file (kode sama)" }); continue; }
    if (seenCell.has(cell)) { rejected.push({ index, reason: "duplikat dalam file (nama & lokasi sama)" }); continue; }
    if (osmKey) seenOsm.add(osmKey);
    if (row.code) seenCode.add(row.code);
    seenCell.add(cell);
    rows.push({ idx: index, ...row });
  }
  return { format, totalInput: total, rows, rejected, warnings: { invalidCodes } };
}

export function parseGeoJson(text: string, fileName: string): ParseResult {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new ImportError("File bukan JSON yang valid.");
  }
  const d = doc as { type?: string; features?: unknown };
  const features: unknown[] | null =
    d && d.type === "FeatureCollection" && Array.isArray(d.features) ? d.features
    : Array.isArray(doc) ? (doc as unknown[])
    : null;
  if (!features) throw new ImportError("GeoJSON harus berupa FeatureCollection.");
  if (features.length > MAX_ROWS) throw new ImportError(`Maksimal ${MAX_ROWS} fitur per file.`);

  const candidates: { index: number; row: Candidate }[] = [];
  const rejected: Rejected[] = [];
  let invalidCodes = 0;

  features.forEach((f, index) => {
    const feat = f as { id?: unknown; properties?: Props; geometry?: unknown } | null;
    if (!feat || typeof feat !== "object") return void rejected.push({ index, reason: "fitur tidak valid" });
    const props: Props = feat.properties && typeof feat.properties === "object" ? feat.properties : {};

    const railway = str(props["railway"]);
    if (railway && !STATION_TAGS.has(railway)) return void rejected.push({ index, reason: `bukan stasiun (railway=${railway})` });
    if (str(props["disused"]) === "yes" || str(props["abandoned"]) === "yes") {
      return void rejected.push({ index, reason: "stasiun nonaktif (disused/abandoned)" });
    }

    const name = str(props["name"]) ?? str(props["name:id"]);
    if (!name) return void rejected.push({ index, reason: "tanpa nama" });
    if (name.length < 2 || name.length > 120) return void rejected.push({ index, reason: "panjang nama tidak valid" });

    const pt = extractPoint(feat.geometry);
    if (!pt) return void rejected.push({ index, reason: "geometri bukan titik/poligon" });
    if (!inBounds(pt.lat, pt.lng)) return void rejected.push({ index, reason: "koordinat di luar Indonesia" });

    const rawCode = (str(props["railway:ref"]) ?? str(props["ref"]) ?? str(props["code"]))?.toUpperCase();
    let code: string | null = null;
    if (rawCode) {
      if (CODE_RE.test(rawCode)) code = rawCode;
      else invalidCodes++;
    }

    const osm = parseOsmId(feat.id, props);
    const ref = osm
      ? `https://www.openstreetmap.org/${osm.type}/${osm.id}`
      : `${fileName}#fitur-${index}`;

    candidates.push({
      index,
      row: {
        name,
        alt_names: buildAltNames(name, [
          ...splitList(props["alt_name"], /;/),
          ...splitList(props["name:en"], /;/),
          ...splitList(props["official_name"], /;/),
        ]),
        code,
        lat: pt.lat,
        lng: pt.lng,
        osm_type: osm?.type ?? null,
        osm_id: osm?.id ?? null,
        source_reference: pt.approx ? `${ref} (titik tengah poligon, perkiraan)` : ref,
      },
    });
  });

  return finalize("geojson", features.length, candidates, rejected, invalidCodes);
}

/** Parser CSV kecil (kutip ganda, pemisah koma/titik koma). */
export function parseCsvRecords(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const delim = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const out: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; } else q = false;
      } else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cur); cur = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cur); cur = "";
      if (row.some((c) => c.trim() !== "")) out.push(row);
      row = [];
    } else cur += ch;
  }
  row.push(cur);
  if (row.some((c) => c.trim() !== "")) out.push(row);
  return out;
}

const COL: Record<string, string> = {
  name: "name", nama: "name",
  latitude: "lat", lat: "lat",
  longitude: "lng", lng: "lng", lon: "lng", long: "lng",
  code: "code", kode: "code",
  alt_names: "alt", alt: "alt", nama_alternatif: "alt",
  osm_type: "osm_type", osm_id: "osm_id",
  source_reference: "ref", sumber: "ref",
};

export function parseCsv(text: string, fileName: string): ParseResult {
  const records = parseCsvRecords(text.replace(/^\uFEFF/, ""));
  if (records.length < 2) throw new ImportError("CSV harus memiliki header dan minimal satu baris.");
  const header = records[0].map((h) => COL[h.trim().toLowerCase()] ?? "");
  for (const need of ["name", "lat", "lng"]) {
    if (!header.includes(need)) throw new ImportError("CSV wajib memiliki kolom name, latitude, longitude.");
  }
  const data = records.slice(1);
  if (data.length > MAX_ROWS) throw new ImportError(`Maksimal ${MAX_ROWS} baris per file.`);

  const candidates: { index: number; row: Candidate }[] = [];
  const rejected: Rejected[] = [];
  let invalidCodes = 0;

  data.forEach((cells, index) => {
    const get = (k: string) => {
      const i = header.indexOf(k);
      return i >= 0 ? str(cells[i]) : undefined;
    };
    const name = get("name");
    if (!name) return void rejected.push({ index, reason: "tanpa nama" });
    if (name.length < 2 || name.length > 120) return void rejected.push({ index, reason: "panjang nama tidak valid" });
    const lat = Number(get("lat")?.replace(",", "."));
    const lng = Number(get("lng")?.replace(",", "."));
    if (get("lat") === undefined || get("lng") === undefined || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      return void rejected.push({ index, reason: "koordinat kosong/tidak valid" });
    }
    if (!inBounds(lat, lng)) return void rejected.push({ index, reason: "koordinat di luar Indonesia" });

    const rawCode = get("code")?.toUpperCase();
    let code: string | null = null;
    if (rawCode) {
      if (CODE_RE.test(rawCode)) code = rawCode;
      else invalidCodes++;
    }
    const t = get("osm_type");
    const idNum = Number(get("osm_id"));
    const osmValid = (t === "node" || t === "way" || t === "relation") && Number.isSafeInteger(idNum) && idNum > 0;

    candidates.push({
      index,
      row: {
        name,
        alt_names: buildAltNames(name, splitList(get("alt"), /[|;]/)),
        code,
        lat,
        lng,
        osm_type: osmValid ? (t as "node" | "way" | "relation") : null,
        osm_id: osmValid ? idNum : null,
        source_reference: get("ref") ?? `${fileName}#baris-${index + 2}`,
      },
    });
  });

  return finalize("csv", data.length, candidates, rejected, invalidCodes);
}

export class ImportError extends Error {}

export function parseStationFile(text: string, fileName: string): ParseResult {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".json") && looksLikeTrackka(text)) return parseTrackkaMaster(text);
  if (lower.endsWith(".csv")) return parseCsv(text, fileName);
  if (lower.endsWith(".geojson") || lower.endsWith(".json")) return parseGeoJson(text, fileName);
  throw new ImportError("Format file harus .geojson, .json, atau .csv.");
}

/** Ringkasan alasan penolakan: { alasan: jumlah }. */
export function countReasons(rejected: Rejected[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rejected) out[r.reason] = (out[r.reason] ?? 0) + 1;
  return out;
}
