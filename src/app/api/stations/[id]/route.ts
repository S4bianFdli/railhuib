import type { NextRequest } from "next/server";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import {
  dbErrorResponse,
  PUBLIC_ID_RE,
  toPointEwkt,
  updateStationSchema,
  UUID_RE,
} from "@/lib/geo/stations";
import type { Database } from "@/lib/supabase/database.types";
import { createClient } from "@/lib/supabase/server";

type StationUpdate = Database["public"]["Tables"]["railway_stations"]["Update"];

/** Param dapat berupa UUID internal atau ID publik (mis. STA-0001). */
function column(id: string): "id" | "public_id" | null {
  if (UUID_RE.test(id)) return "id";
  if (PUBLIC_ID_RE.test(id)) return "public_id";
  return null;
}

/** GET /api/stations/[id] — publik. */
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/stations/[id]">) {
  const { id } = await ctx.params;
  const col = column(id);
  if (!col) return Response.json({ error: "ID stasiun tidak valid." }, { status: 400 });

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("railway_stations_public")
    .select("*")
    .eq(col, id)
    .maybeSingle();

  if (error) return dbErrorResponse(error);
  if (!data) return Response.json({ error: "Stasiun tidak ditemukan." }, { status: 404 });
  return Response.json(data);
}

/**
 * PATCH /api/stations/[id] — hanya Admin.
 * Setiap perubahan otomatis tercatat di geographic_change_history dan audit_logs (trigger database).
 */
export async function PATCH(request: NextRequest, ctx: RouteContext<"/api/stations/[id]">) {
  try {
    await requireRole("admin");
  } catch (err) {
    return authErrorResponse(err);
  }

  const { id } = await ctx.params;
  const col = column(id);
  if (!col) return Response.json({ error: "ID stasiun tidak valid." }, { status: 400 });

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return Response.json({ error: "Body harus berupa JSON." }, { status: 400 });
  }
  const parsed = updateStationSchema.safeParse(json);
  if (!parsed.success) {
    return Response.json(
      { error: "Input tidak valid.", issues: parsed.error.issues.map((i) => ({ path: i.path, message: i.message })) },
      { status: 400 },
    );
  }
  const b = parsed.data;

  const patch: StationUpdate = {};
  if (b.name !== undefined) patch.name = b.name;
  if (b.altNames !== undefined) patch.alt_names = b.altNames;
  if (b.code !== undefined) patch.code = b.code;
  if (b.daopDivre !== undefined) patch.daop_divre = b.daopDivre;
  if (b.province !== undefined) patch.province = b.province;
  if (b.status !== undefined) patch.status = b.status;
  if (b.sourceReference !== undefined) patch.source_reference = b.sourceReference;
  if (b.verificationStatus !== undefined) patch.verification_status = b.verificationStatus;
  if (b.latitude !== undefined && b.longitude !== undefined) {
    patch.geom = toPointEwkt(b.latitude, b.longitude);
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("railway_stations")
    .update(patch)
    .eq(col, id)
    .select("id, public_id, name, updated_at")
    .maybeSingle();

  if (error) return dbErrorResponse(error);
  if (!data) return Response.json({ error: "Stasiun tidak ditemukan." }, { status: 404 });
  return Response.json(data);
}
