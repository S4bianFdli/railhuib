import { z } from "zod";
import { Constants } from "@/lib/supabase/database.types";

/** Batas wilayah Indonesia; sama dengan constraint di database (cegah lat/lng tertukar). */
export const ID_BOUNDS = { minLat: -11.5, maxLat: 6.5, minLng: 94.5, maxLng: 141.5 } as const;

const latitude = z.number().min(ID_BOUNDS.minLat).max(ID_BOUNDS.maxLat);
const longitude = z.number().min(ID_BOUNDS.minLng).max(ID_BOUNDS.maxLng);
const text = (max: number) => z.string().trim().min(1).max(max);

const stationFields = {
  name: z.string().trim().min(2).max(120),
  altNames: z.array(text(120)).max(20),
  code: z.string().regex(/^[A-Z0-9]{2,6}$/, "Kode: 2-6 huruf besar/angka"),
  latitude,
  longitude,
  daopDivre: text(120),
  province: text(120),
  status: text(60),
  osmElementType: z.enum(["node", "way", "relation"]),
  osmElementId: z.number().int().positive(),
  sourceReference: text(500),
  verificationStatus: z.enum(Constants.public.Enums.verification_status),
};

const refine = <T extends z.ZodType>(schema: T) =>
  schema.superRefine((v, ctx) => {
    const d = v as Record<string, unknown>;
    if ((d.latitude === undefined) !== (d.longitude === undefined)) {
      ctx.addIssue({ code: "custom", message: "latitude dan longitude harus diisi bersamaan." });
    }
    if ((d.osmElementType === undefined) !== (d.osmElementId === undefined)) {
      ctx.addIssue({ code: "custom", message: "osmElementType dan osmElementId harus diisi bersamaan." });
    }
  });

export const createStationSchema = refine(
  z
    .object({
      ...stationFields,
      name: stationFields.name,
      altNames: stationFields.altNames.optional(),
      code: stationFields.code.optional(),
      latitude: latitude.optional(),
      longitude: longitude.optional(),
      daopDivre: stationFields.daopDivre.optional(),
      province: stationFields.province.optional(),
      status: stationFields.status.optional(),
      osmElementType: stationFields.osmElementType.optional(),
      osmElementId: stationFields.osmElementId.optional(),
      sourceReference: stationFields.sourceReference.optional(),
      verificationStatus: stationFields.verificationStatus.optional(),
      /** Admin mengonfirmasi bahwa kandidat duplikat yang ditemukan bukan stasiun yang sama. */
      confirmNotDuplicate: z.boolean().optional(),
    })
    .strict(),
);

export const updateStationSchema = refine(
  z
    .object({
      name: stationFields.name.optional(),
      altNames: stationFields.altNames.optional(),
      code: stationFields.code.nullable().optional(),
      latitude: latitude.optional(),
      longitude: longitude.optional(),
      daopDivre: stationFields.daopDivre.nullable().optional(),
      province: stationFields.province.nullable().optional(),
      status: stationFields.status.nullable().optional(),
      sourceReference: stationFields.sourceReference.nullable().optional(),
      verificationStatus: stationFields.verificationStatus.optional(),
    })
    .strict()
    .refine((v) => Object.keys(v).length > 0, { message: "Tidak ada field yang diubah." }),
);

/** EWKT titik. Urutan WKT adalah (longitude latitude). */
export function toPointEwkt(latitude: number, longitude: number): string {
  return `SRID=4326;POINT(${longitude} ${latitude})`;
}

export const PUBLIC_ID_RE = /^STA-\d{4,}$/;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Membuang karakter wildcard LIKE agar input pencarian diperlakukan literal. */
export function sanitizeSearch(q: string): string {
  return q.replace(/[%_\\,()]/g, " ").trim().slice(0, 80);
}

/** Memetakan error Postgres ke respons yang aman (tidak membocorkan detail internal). */
export function dbErrorResponse(error: { code?: string; message: string }): Response {
  switch (error.code) {
    case "23505":
      return Response.json(
        { error: "Kode stasiun atau OSM element sudah dipakai stasiun lain." },
        { status: 409 },
      );
    case "23514":
      return Response.json({ error: "Data melanggar aturan validasi (mis. koordinat di luar Indonesia)." }, { status: 400 });
    case "42501":
      return Response.json({ error: "Akses ditolak." }, { status: 403 });
    default:
      return Response.json({ error: "Terjadi kesalahan pada server." }, { status: 500 });
  }
}
