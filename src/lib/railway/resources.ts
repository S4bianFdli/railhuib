import type { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { sanitizeSearch, UUID_RE } from "@/lib/geo/stations";
import { createClient } from "@/lib/supabase/server";

/*
 * Database sarana (Phase 4a). Pembacaan publik, penulisan khusus Admin.
 * Klien Supabase di sini tak bertipe: validasi dijaga zod (input) + constraint/RLS database.
 */

const verification = z.enum(["unverified", "community_assessed", "verified", "unresolved"]);
const opStatus = z.enum(["active", "stored", "under_repair", "withdrawn", "preserved"]);
const text = (max: number, min = 1) => z.string().trim().min(min).max(max);
const year = z.number().int().min(1825).max(2100);

export const LIVERY_ID_RE = /^LIV-\d{4,}$/;
export const LOCO_ID_RE = /^LOC-\d{4,}$/;
export const RS_ID_RE = /^RS-\d{4,}$/;
export const FRM_ID_RE = /^FRM-\d{4,}$/;

type FkSpec = { table: string; idRe: RegExp; label: string };
type FieldMap = Record<string, { col: string; fk?: FkSpec }>;

export type ResourceConfig = {
  table: string;
  idRe: RegExp;
  searchColumns: string[];
  filters: Record<string, string>; // parameter query -> kolom
  create: z.ZodObject;
  fields: FieldMap;
  /** kolom FK uuid -> relasi untuk diperkaya pada keluaran */
  enrich?: { col: string; as: string; table: string }[];
};

const livery: FkSpec = { table: "liveries", idRe: LIVERY_ID_RE, label: "Livery" };
const loco: FkSpec = { table: "locomotives", idRe: LOCO_ID_RE, label: "Lokomotif" };

const sourceFields = {
  sourceReference: text(500).nullable().optional(),
  verificationStatus: verification.optional(),
};

export const RESOURCES = {
  locomotives: {
    table: "locomotives",
    idRe: LOCO_ID_RE,
    searchColumns: ["loco_number", "class", "depot"],
    filters: { type: "loco_type", class: "class", depot: "depot", verification: "verification_status" },
    create: z.object({
      locoNumber: text(40, 2),
      class: text(40).nullable().optional(),
      locoType: z.enum(["diesel_electric", "diesel_hydraulic", "electric", "steam", "other", "unknown"]).optional(),
      manufacturer: text(120).nullable().optional(),
      buildYear: year.nullable().optional(),
      depot: text(120).nullable().optional(),
      operationalStatus: opStatus.nullable().optional(),
      livery: z.string().regex(LIVERY_ID_RE).nullable().optional(),
      notes: text(4000).nullable().optional(),
      ...sourceFields,
    }),
    fields: {
      locoNumber: { col: "loco_number" }, class: { col: "class" }, locoType: { col: "loco_type" },
      manufacturer: { col: "manufacturer" }, buildYear: { col: "build_year" }, depot: { col: "depot" },
      operationalStatus: { col: "operational_status" }, livery: { col: "livery_id", fk: livery },
      notes: { col: "notes" }, sourceReference: { col: "source_reference" }, verificationStatus: { col: "verification_status" },
    },
    enrich: [{ col: "livery_id", as: "livery", table: "liveries" }],
  },
  rollingStock: {
    table: "rolling_stock_units",
    idRe: RS_ID_RE,
    searchColumns: ["unit_number", "class"],
    filters: { category: "category", class: "class", verification: "verification_status" },
    create: z.object({
      category: z.enum(["passenger", "dining", "generator", "baggage", "freight", "inspection", "special"]),
      unitNumber: text(40, 2),
      class: text(40).nullable().optional(),
      manufacturer: text(120).nullable().optional(),
      buildYear: year.nullable().optional(),
      operationalStatus: opStatus.nullable().optional(),
      livery: z.string().regex(LIVERY_ID_RE).nullable().optional(),
      notes: text(4000).nullable().optional(),
      ...sourceFields,
    }),
    fields: {
      category: { col: "category" }, unitNumber: { col: "unit_number" }, class: { col: "class" },
      manufacturer: { col: "manufacturer" }, buildYear: { col: "build_year" },
      operationalStatus: { col: "operational_status" }, livery: { col: "livery_id", fk: livery },
      notes: { col: "notes" }, sourceReference: { col: "source_reference" }, verificationStatus: { col: "verification_status" },
    },
    enrich: [{ col: "livery_id", as: "livery", table: "liveries" }],
  },
  liveries: {
    table: "liveries",
    idRe: LIVERY_ID_RE,
    searchColumns: ["name", "description"],
    filters: { verification: "verification_status" },
    create: z.object({
      name: text(120, 2),
      description: text(2000).nullable().optional(),
      periodStart: year.nullable().optional(),
      periodEnd: year.nullable().optional(),
      ...sourceFields,
    }),
    fields: {
      name: { col: "name" }, description: { col: "description" }, periodStart: { col: "period_start" },
      periodEnd: { col: "period_end" }, sourceReference: { col: "source_reference" }, verificationStatus: { col: "verification_status" },
    },
  },
  formations: {
    table: "train_formations",
    idRe: FRM_ID_RE,
    searchColumns: ["name", "service_name"],
    filters: { verification: "verification_status" },
    create: z.object({
      name: text(120, 2),
      serviceName: text(120).nullable().optional(),
      locomotive: z.string().regex(LOCO_ID_RE).nullable().optional(),
      validFrom: z.iso.date().nullable().optional(),
      validUntil: z.iso.date().nullable().optional(),
      sourceReference: text(500, 2), // wajib: formasi tanpa data pendukung tidak boleh dianggap aktual
      verificationStatus: verification.optional(),
      notes: text(4000).nullable().optional(),
    }),
    fields: {
      name: { col: "name" }, serviceName: { col: "service_name" }, locomotive: { col: "locomotive_id", fk: loco },
      validFrom: { col: "valid_from" }, validUntil: { col: "valid_until" }, sourceReference: { col: "source_reference" },
      verificationStatus: { col: "verification_status" }, notes: { col: "notes" },
    },
    enrich: [{ col: "locomotive_id", as: "locomotive", table: "locomotives" }],
  },
} satisfies Record<string, ResourceConfig>;

export type ResourceKey = keyof typeof RESOURCES;

function dbError(error: { code?: string }): Response {
  switch (error.code) {
    case "23505": return Response.json({ error: "Data dengan nomor/nama yang sama sudah ada." }, { status: 409 });
    case "23503": return Response.json({ error: "Data masih dirujuk atau rujukan tidak ada." }, { status: 409 });
    case "23502": return Response.json({ error: "Ada field wajib yang kosong." }, { status: 400 });
    case "23514": return Response.json({ error: "Data melanggar aturan validasi (mis. status operasional wajib bersumber)." }, { status: 400 });
    case "42501": return Response.json({ error: "Akses ditolak." }, { status: 403 });
    case "P0002": return Response.json({ error: "Data tidak ditemukan." }, { status: 404 });
    default: return Response.json({ error: "Terjadi kesalahan pada server." }, { status: 500 });
  }
}

async function db() {
  return (await createClient()) as unknown as SupabaseClient;
}

function badInput(err: z.ZodError) {
  return Response.json(
    { error: "Input tidak valid.", issues: err.issues.map((i) => ({ path: i.path, message: i.message })) },
    { status: 400 },
  );
}

/** Menambahkan objek ringkas {publicId, name/number} untuk kolom FK uuid. */
async function enrich(supabase: SupabaseClient, cfg: ResourceConfig, rows: Record<string, unknown>[]) {
  for (const e of cfg.enrich ?? []) {
    const ids = [...new Set(rows.map((r) => r[e.col]).filter((v): v is string => typeof v === "string"))];
    const map = new Map<string, unknown>();
    if (ids.length) {
      const nameCol = e.table === "locomotives" ? "loco_number" : "name";
      const { data } = await supabase.from(e.table).select(`id, public_id, ${nameCol}`).in("id", ids);
      for (const d of (data ?? []) as unknown as Record<string, string>[]) {
        map.set(d.id, { publicId: d.public_id, name: d[nameCol] });
      }
    }
    for (const r of rows) r[e.as] = typeof r[e.col] === "string" ? (map.get(r[e.col] as string) ?? null) : null;
  }
  return rows;
}

/** Memetakan body (camelCase, FK memakai ID publik) ke baris database. */
async function toRow(supabase: SupabaseClient, cfg: ResourceConfig, body: Record<string, unknown>) {
  const row: Record<string, unknown> = {};
  for (const [key, spec] of Object.entries(cfg.fields)) {
    const v = body[key];
    if (v === undefined) continue;
    if (spec.fk && v !== null) {
      const { data, error } = await supabase.from(spec.fk.table).select("id").eq("public_id", v as string).maybeSingle();
      if (error) return { error: dbError(error) };
      if (!data) return { error: Response.json({ error: `${spec.fk.label} ${String(v)} tidak ditemukan.` }, { status: 404 }) };
      row[spec.col] = (data as { id: string }).id;
    } else row[spec.col] = v;
  }
  return { row };
}

export async function listHandler(request: NextRequest, cfg: ResourceConfig) {
  const sp = request.nextUrl.searchParams;
  const q = sanitizeSearch(sp.get("q") ?? "");
  const limit = Math.min(Math.max(Number(sp.get("limit") ?? 50) || 50, 1), 100);
  const offset = Math.max(Number(sp.get("offset") ?? 0) || 0, 0);
  const supabase = await db();
  let query = supabase.from(cfg.table).select("*", { count: "exact" }).order("public_id", { ascending: true }).range(offset, offset + limit - 1);
  if (q) query = query.or(cfg.searchColumns.map((c) => `${c}.ilike.%${q}%`).join(","));
  for (const [param, col] of Object.entries(cfg.filters)) {
    const v = sanitizeSearch(sp.get(param) ?? "");
    if (v) query = query.eq(col, v);
  }
  const { data, error, count } = await query;
  if (error) return dbError(error);
  const rows = await enrich(supabase, cfg, (data ?? []) as Record<string, unknown>[]);
  return Response.json({ data: rows, total: count ?? 0, limit, offset });
}

export async function getHandler(cfg: ResourceConfig, id: string) {
  const col = UUID_RE.test(id) ? "id" : cfg.idRe.test(id) ? "public_id" : null;
  if (!col) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  const supabase = await db();
  const { data, error } = await supabase.from(cfg.table).select("*").eq(col, id).maybeSingle();
  if (error) return dbError(error);
  if (!data) return Response.json({ error: "Data tidak ditemukan." }, { status: 404 });
  const [row] = await enrich(supabase, cfg, [data as Record<string, unknown>]);
  return Response.json(row);
}

export async function createHandler(request: NextRequest, cfg: ResourceConfig) {
  try {
    await requireRole("admin");
  } catch (err) {
    return authErrorResponse(err);
  }
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return Response.json({ error: "Body harus berupa JSON." }, { status: 400 });
  }
  const parsed = cfg.create.strict().safeParse(json);
  if (!parsed.success) return badInput(parsed.error);
  const supabase = await db();
  const mapped = await toRow(supabase, cfg, parsed.data as Record<string, unknown>);
  if (mapped.error) return mapped.error;
  const { data, error } = await supabase.from(cfg.table).insert(mapped.row).select("id, public_id").single();
  if (error) return dbError(error);
  return Response.json(data, { status: 201 });
}

export async function patchHandler(request: NextRequest, cfg: ResourceConfig, id: string) {
  try {
    await requireRole("admin");
  } catch (err) {
    return authErrorResponse(err);
  }
  const col = UUID_RE.test(id) ? "id" : cfg.idRe.test(id) ? "public_id" : null;
  if (!col) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return Response.json({ error: "Body harus berupa JSON." }, { status: 400 });
  }
  const parsed = cfg.create.partial().strict().safeParse(json);
  if (!parsed.success) return badInput(parsed.error);
  if (Object.keys(parsed.data).length === 0) {
    return Response.json({ error: "Tidak ada field yang diubah." }, { status: 400 });
  }
  const supabase = await db();
  const mapped = await toRow(supabase, cfg, parsed.data as Record<string, unknown>);
  if (mapped.error) return mapped.error;
  const { data, error } = await supabase.from(cfg.table).update(mapped.row).eq(col, id).select("id, public_id, updated_at").maybeSingle();
  if (error) return dbError(error);
  if (!data) return Response.json({ error: "Data tidak ditemukan." }, { status: 404 });
  return Response.json(data);
}

export async function deleteHandler(cfg: ResourceConfig, id: string) {
  try {
    await requireRole("admin");
  } catch (err) {
    return authErrorResponse(err);
  }
  const col = UUID_RE.test(id) ? "id" : cfg.idRe.test(id) ? "public_id" : null;
  if (!col) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  const supabase = await db();
  const { data, error } = await supabase.from(cfg.table).delete().eq(col, id).select("id").maybeSingle();
  if (error) return dbError(error);
  if (!data) return Response.json({ error: "Data tidak ditemukan." }, { status: 404 });
  return new Response(null, { status: 204 });
}

export { dbError, db as untypedClient };
