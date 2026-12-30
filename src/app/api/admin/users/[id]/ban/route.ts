import type { NextRequest } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { serviceClient } from "@/lib/inbox/service-client";
import { createClient } from "@/lib/supabase/server";

const body = z.object({ banned: z.boolean(), reason: z.string().trim().max(300).optional() }).strict();

/**
 * POST /api/admin/users/[id]/ban — hanya Admin. Ban = blokir login di Supabase Auth + catatan user_bans
 * (trigger database juga menolak tulisan baru walau token lama masih berlaku) + audit log.
 */
export async function POST(request: NextRequest, ctx: RouteContext<"/api/admin/users/[id]/ban">) {
  let admin;
  try { admin = await requireRole("admin"); } catch (err) { return authErrorResponse(err); }
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  const p = body.safeParse(await request.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Data tidak valid." }, { status: 400 });
  if (id === admin.userId) return Response.json({ error: "Tidak dapat mem-ban akun sendiri." }, { status: 409 });

  const supabase = await createClient();
  const { data: target } = await supabase.from("user_roles").select("role").eq("user_id", id).maybeSingle();
  if (!target) return Response.json({ error: "Pengguna tidak ditemukan." }, { status: 404 });
  if (target.role === "admin") return Response.json({ error: "Admin tidak dapat di-ban. Turunkan role dulu." }, { status: 409 });

  const svc = serviceClient();
  if (!svc) return Response.json({ error: "Layanan ban belum dikonfigurasi di server." }, { status: 503 });

  const { error: aerr } = await svc.auth.admin.updateUserById(id, { ban_duration: p.data.banned ? "876000h" : "none" });
  if (aerr) return Response.json({ error: "Gagal mengubah status ban." }, { status: 500 });
  if (p.data.banned) {
    await svc.from("user_bans").upsert({ user_id: id, reason: p.data.reason ?? null, banned_by: admin.userId });
  } else {
    await svc.from("user_bans").delete().eq("user_id", id);
  }
  await svc.from("audit_logs").insert({ actor_id: admin.userId, action: p.data.banned ? "user.ban" : "user.unban", entity_type: "user", entity_id: id, metadata: { reason: p.data.reason ?? null } });
  return Response.json({ ok: true, banned: p.data.banned });
}
