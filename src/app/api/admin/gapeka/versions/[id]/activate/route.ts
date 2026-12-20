import type { NextRequest } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { gapekaClient, gapekaDbError } from "@/lib/gapeka/api";
import { UUID_RE } from "@/lib/geo/stations";

const bodySchema = z.object({ note: z.string().trim().max(1000).optional() }).strict();

/**
 * POST /api/admin/gapeka/versions/[id]/activate — Admin.
 * Satu transaksi: versi aktif lama diarsipkan, penunjuk dataset aktif berpindah, log dicatat.
 * Versi arsip dapat diaktifkan kembali (rollback). Versi dengan kesalahan validasi ditolak.
 */
export async function POST(request: NextRequest, ctx: RouteContext<"/api/admin/gapeka/versions/[id]/activate">) {
  try {
    await requireRole("admin");
  } catch (err) {
    return authErrorResponse(err);
  }
  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return Response.json({ error: "ID versi harus berupa UUID." }, { status: 400 });
  let body: unknown = {};
  try {
    const text = await request.text();
    if (text) body = JSON.parse(text);
  } catch {
    return Response.json({ error: "Body harus berupa JSON." }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Input tidak valid." }, { status: 400 });
  const supabase = await gapekaClient();
  const { data, error } = await supabase.rpc("activate_gapeka_version", { p_version: id, p_note: parsed.data.note ?? null });
  if (error) return gapekaDbError(error);
  return Response.json(data);
}
