import {
  ImportError,
  MAX_ROWS,
  type ImportRow,
  type ParseResult,
  type Rejected,
} from "@/lib/geo/import-stations";
import { ID_BOUNDS } from "@/lib/geo/stations";

/**
 * Format "TrackKA Master Stasiun": { nama_dataset, data: [{ id, nama_stasiun, kode_stasiun, provinsi,
 * daop_divre, status_operasi, sumber_url, status_koordinat, latitude?, longitude?, ... }] }.
 *
 * Kebijakan (tidak ada data yang dikarang):
 *  - Koordinat HANYA dipakai bila status_koordinat termasuk TRUSTED_COORD_STATUSES (nama cocok persis di beberapa
 *    sumber, atau diverifikasi silang antar sumber/peta). Status "kandidat", "satu sumber", "perlu verifikasi",
 *    "nama_mirip_perlu_verifikasi" / "ditemukan_perlu_pemeriksaan_sumber" TIDAK dijadikan titik peta;
 *    kandidatnya hanya dicatat pada source_reference untuk ditinjau. Stasiun diimpor dengan geom NULL.
 *  - Kode yang dipakai lebih dari satu stasiun dalam file dibuang untuk SEMUA stasiun terkait (tidak memilih sepihak).
 *  - Kode berformat "XXX [ a ]" (catatan kaki Wikipedia) dibersihkan; kode lain yang tidak valid diabaikan.
 *  - Semua baris diimpor "unverified".
 */

/** Kebijakan kepercayaan koordinat (diputuskan 2026-12-20; ubah di sini bila kebijakan berubah, lalu impor ulang). */
export const TRUSTED_COORD_STATUSES = new Set([
  "cocok_nama_tepat",
  "cocok_multi_sumber",
  "terverifikasi_silang_sumber",
  "terverifikasi_silang_kandidat",
  "terverifikasi_peta_dan_referensi",
  "koordinat_terverifikasi_klaster_kandidat",
]);

type Rec = Record<string, unknown>;
const CODE_RE = /^[A-Z0-9]{2,6}$/;
const FOOTNOTE_RE = /^([A-Z0-9]{2,6})\s*\[\s*[a-z0-9]{1,2}\s*\]$/i;

const s = (v: unknown): string | undefined => {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t && t !== "-" ? t : undefined;
};
const n = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

export function looksLikeTrackka(text: string): boolean {
  // Pemeriksaan murah sebelum parse penuh.
  return text.slice(0, 4000).includes('"nama_dataset"') || /"nama_stasiun"/.test(text.slice(0, 20000));
}

function cleanCode(raw: unknown): { code: string | null; invalid: boolean } {
  const v = s(raw)?.toUpperCase();
  if (!v) return { code: null, invalid: false };
  if (CODE_RE.test(v)) return { code: v, invalid: false };
  const m = FOOTNOTE_RE.exec(v);
  if (m) return { code: m[1].toUpperCase(), invalid: false };
  return { code: null, invalid: true };
}

export function parseTrackkaMaster(text: string): ParseResult {
  let doc: { data?: unknown };
  try {
    doc = JSON.parse(text);
  } catch {
    throw new ImportError("File bukan JSON yang valid.");
  }
  const data = doc?.data;
  if (!Array.isArray(data)) throw new ImportError("Format TrackKA: properti 'data' (array) tidak ditemukan.");
  if (data.length > MAX_ROWS) throw new ImportError(`Maksimal ${MAX_ROWS} baris per file.`);

  const rejected: Rejected[] = [];
  const rows: ImportRow[] = [];
  const seenId = new Set<string>();
  let invalidCodes = 0;
  let withoutCoordinates = 0;
  let coordinatesWithheld = 0;

  data.forEach((raw, index) => {
    const x = raw as Rec;
    if (!x || typeof x !== "object") return void rejected.push({ index, reason: "baris tidak valid" });
    const name = s(x.nama_stasiun);
    if (!name) return void rejected.push({ index, reason: "tanpa nama" });
    if (name.length < 2 || name.length > 120) return void rejected.push({ index, reason: "panjang nama tidak valid" });
    const id = s(x.id) ?? `baris-${index + 1}`;
    if (seenId.has(id)) return void rejected.push({ index, reason: "duplikat dalam file (ID sama)" });
    seenId.add(id);

    const { code, invalid } = cleanCode(x.kode_stasiun);
    if (invalid) invalidCodes++;

    const lat = n(x.latitude);
    const lng = n(x.longitude);
    const hasCoord =
      lat !== undefined && lng !== undefined &&
      lat >= ID_BOUNDS.minLat && lat <= ID_BOUNDS.maxLat && lng >= ID_BOUNDS.minLng && lng <= ID_BOUNDS.maxLng;
    const trusted = hasCoord && TRUSTED_COORD_STATUSES.has(String(x.status_koordinat));

    const parts = [id, s(x.sumber_url)];
    if (trusted) {
      const src = Array.isArray(x.sumber_koordinat) ? (x.sumber_koordinat as unknown[]).join("+") : s(x.sumber_koordinat);
      parts.push(`koordinat: ${src ?? "?"} (status: ${String(x.status_koordinat)})`);
    } else {
      if (lat !== undefined && lng !== undefined) {
        coordinatesWithheld++;
        parts.push(`koordinat-kandidat TIDAK dipakai (${x.status_koordinat}): ${lat},${lng} ${s(x.url_sumber_koordinat) ?? ""}`.trim());
      } else {
        const cand = Array.isArray(x.kandidat_nama_mirip) ? (x.kandidat_nama_mirip as Rec[])[0] : undefined;
        if (cand && n(cand.latitude) !== undefined) {
          coordinatesWithheld++;
          parts.push(`koordinat-kandidat TIDAK dipakai (nama mirip "${s(cand.nama_sumber)}"): ${cand.latitude},${cand.longitude}`);
        }
      }
      withoutCoordinates++;
    }
    const kode = s(x.kode_stasiun);
    if (kode && (!code || kode.toUpperCase() !== code)) parts.push(`kode-asli: ${kode}`);

    const detail = x.detail_koordinat as Rec | undefined;
    const srcName = trusted ? s(detail?.nama_sumber) : undefined;
    const alt = srcName && srcName.toLowerCase() !== name.toLowerCase() ? [srcName] : [];

    rows.push({
      idx: index,
      name,
      alt_names: alt,
      code,
      lat: trusted ? lat! : null,
      lng: trusted ? lng! : null,
      osm_type: null,
      osm_id: null,
      source_reference: parts.filter(Boolean).join(" | ").slice(0, 1000),
      province: s(x.provinsi) ?? null,
      daop_divre: s(x.daop_divre) ?? null,
      status: s(x.status_operasi) ?? null,
    });
  });

  // Kode ganda dalam file: buang dari semua stasiun terkait.
  const byCode = new Map<string, ImportRow[]>();
  for (const r of rows) if (r.code) byCode.set(r.code, [...(byCode.get(r.code) ?? []), r]);
  let duplicateCodesDropped = 0;
  for (const group of byCode.values()) {
    if (group.length < 2) continue;
    for (const r of group) {
      r.source_reference = `${r.source_reference} | kode-ganda-dibuang: ${r.code}`.slice(0, 1000);
      r.code = null;
      duplicateCodesDropped++;
    }
  }

  return {
    format: "trackka",
    totalInput: data.length,
    rows,
    rejected,
    warnings: { invalidCodes, duplicateCodesDropped, withoutCoordinates, coordinatesWithheld },
  };
}
