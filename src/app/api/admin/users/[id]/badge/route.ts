import type { NextRequest } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { gapekaDbError } from "@/lib/gapeka/db-error";
import { createClient } from "@/lib/supabase/server";

const bodySchema = z.object({ title: z.string().trim().max(40).nullable(), verified: z.boolean() }).strict();

/** PATCH /api/admin/users/[id]/badge — Admin. Atur gelar & centang biru; dicatat di audit log. */
export async function PATCH(request: NextRequest, ctx: RouteContext<"/api/admin/users/[id]/badge">) {
  try { await requireRole("admin"); } catch (err) { return authErrorResponse(err); }
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return Response.json({ error: "ID pengguna tidak valid." }, { status: 400 });
  const b = bodySchema.safeParse(await request.json().catch(() => null));
  if (!b.success) return Response.json({ error: "Gelar maks. 40 karakter; verified true/false." }, { status: 400 });
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_set_profile_badge" as never, { p_user: id, p_title: b.data.title, p_verified: b.data.verified } as never);
  if (error) return gapekaDbError(error);
  return Response.json({ data });
}
