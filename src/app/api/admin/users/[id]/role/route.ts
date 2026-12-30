import type { NextRequest } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireRole, ROLES } from "@/lib/auth/rbac";
import { createClient } from "@/lib/supabase/server";

const paramsSchema = z.object({ id: z.uuid() });
const bodySchema = z.object({ role: z.enum(ROLES) }).strict();

/**
 * Mengubah role pengguna. Hanya Admin.
 * Lapisan pertahanan: (1) requireRole di sini, (2) RLS + grant kolom,
 * (3) trigger guard (admin terakhir) dan (4) trigger audit di database.
 */
export async function PATCH(
  request: NextRequest,
  ctx: RouteContext<"/api/admin/users/[id]/role">,
) {
  try {
    await requireRole("admin");
  } catch (err) {
    return authErrorResponse(err);
  }

  const params = paramsSchema.safeParse(await ctx.params);
  if (!params.success) {
    return Response.json({ error: "ID pengguna tidak valid." }, { status: 400 });
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return Response.json({ error: "Body harus berupa JSON." }, { status: 400 });
  }
  const body = bodySchema.safeParse(json);
  if (!body.success) {
    return Response.json(
      { error: "Role harus salah satu dari: user, contributor, moderator, admin." },
      { status: 400 },
    );
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("user_roles")
    .update({ role: body.data.role })
    .eq("user_id", params.data.id)
    .select("user_id, role, updated_at")
    .maybeSingle();

  if (error) {
    // Pesan dari trigger guard (mis. admin terakhir) aman ditampilkan; error lain disamarkan.
    if (error.message.includes("admin terakhir")) {
      return Response.json({ error: "Tidak dapat menurunkan admin terakhir." }, { status: 409 });
    }
    return Response.json({ error: "Gagal mengubah role." }, { status: 500 });
  }
  if (!data) {
    return Response.json({ error: "Pengguna tidak ditemukan." }, { status: 404 });
  }
  return Response.json({ userId: data.user_id, role: data.role, updatedAt: data.updated_at });
}
