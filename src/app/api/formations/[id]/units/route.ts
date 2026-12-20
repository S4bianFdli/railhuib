import type { NextRequest } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { UUID_RE } from "@/lib/geo/stations";
import { dbError, FRM_ID_RE, RS_ID_RE, untypedClient } from "@/lib/railway/resources";

type Ctx = RouteContext<"/api/formations/[id]/units">;

async function resolveFormation(id: string) {
  const col = UUID_RE.test(id) ? "id" : FRM_ID_RE.test(id) ? "public_id" : null;
  if (!col) return { res: Response.json({ error: "ID tidak valid." }, { status: 400 }) };
  const supabase = await untypedClient();
  const { data, error } = await supabase.from("train_formations").select("id, public_id").eq(col, id).maybeSingle();
  if (error) return { res: dbError(error) };
  if (!data) return { res: Response.json({ error: "Formasi tidak ditemukan." }, { status: 404 }) };
  return { supabase, formation: data as { id: string; public_id: string } };
}

/** GET /api/formations/[id]/units — publik. Urutan sarana dalam rangkaian. */
export async function GET(_req: NextRequest, ctx: Ctx) {
  const r = await resolveFormation((await ctx.params).id);
  if (!r.formation) return r.res;
  const { data: units, error } = await r.supabase
    .from("train_formation_units").select("position, rolling_stock_id").eq("formation_id", r.formation.id).order("position");
  if (error) return dbError(error);
  const ids = (units ?? []).map((u: { rolling_stock_id: string }) => u.rolling_stock_id);
  const stock = new Map<string, Record<string, unknown>>();
  if (ids.length) {
    const { data } = await r.supabase.from("rolling_stock_units").select("id, public_id, category, unit_number, class").in("id", ids);
    for (const s of (data ?? []) as { id: string }[]) stock.set(s.id, s);
  }
  return Response.json({
    formation: r.formation.public_id,
    units: (units ?? []).map((u: { position: number; rolling_stock_id: string }) => {
      const s = stock.get(u.rolling_stock_id) ?? {};
      return { position: u.position, publicId: s.public_id, category: s.category, unitNumber: s.unit_number, class: s.class };
    }),
  });
}

const putSchema = z
  .object({
    units: z
      .array(z.object({ position: z.number().int().min(1).max(60), rollingStock: z.string().regex(RS_ID_RE) }).strict())
      .max(60),
  })
  .strict();

/** PUT /api/formations/[id]/units — Admin. Mengganti seluruh urutan sarana secara atomik. */
export async function PUT(request: NextRequest, ctx: Ctx) {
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
  const parsed = putSchema.safeParse(json);
  if (!parsed.success) {
    return Response.json({ error: "Input tidak valid.", issues: parsed.error.issues.map((i) => ({ path: i.path, message: i.message })) }, { status: 400 });
  }
  const positions = parsed.data.units.map((u) => u.position);
  if (new Set(positions).size !== positions.length) {
    return Response.json({ error: "Posisi sarana tidak boleh sama." }, { status: 400 });
  }
  const r = await resolveFormation((await ctx.params).id);
  if (!r.formation) return r.res;

  const publicIds = [...new Set(parsed.data.units.map((u) => u.rollingStock))];
  const idMap = new Map<string, string>();
  if (publicIds.length) {
    const { data, error } = await r.supabase.from("rolling_stock_units").select("id, public_id").in("public_id", publicIds);
    if (error) return dbError(error);
    for (const s of (data ?? []) as { id: string; public_id: string }[]) idMap.set(s.public_id, s.id);
    const missing = publicIds.filter((p) => !idMap.has(p));
    if (missing.length) return Response.json({ error: `Sarana tidak ditemukan: ${missing.join(", ")}` }, { status: 404 });
  }
  const { data: n, error } = await r.supabase.rpc("set_formation_units", {
    p_formation: r.formation.id,
    p_units: parsed.data.units.map((u) => ({ position: u.position, rolling_stock_id: idMap.get(u.rollingStock) })),
  });
  if (error) return dbError(error);
  return Response.json({ formation: r.formation.public_id, count: n });
}
