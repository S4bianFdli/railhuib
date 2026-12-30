import type { NextRequest } from "next/server";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { gapekaDbError } from "@/lib/gapeka/db-error";
import { createClient } from "@/lib/supabase/server";

/** GET /api/admin/users/list?q= — Admin. Daftar pengguna (email hanya terlihat Admin; ditegakkan di fungsi DB). */
export async function GET(request: NextRequest) {
  try { await requireRole("admin"); } catch (err) { return authErrorResponse(err); }
  const q = (request.nextUrl.searchParams.get("q") ?? "").slice(0, 80);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_list_users" as never, { p_q: q || null, p_limit: 100 } as never);
  if (error) return gapekaDbError(error);
  const { data: ids } = await supabase.rpc("admin_banned_ids" as never);
  const banned = new Set((ids as unknown as string[] | null) ?? []);
  const rows = ((data as unknown as { id: string }[] | null) ?? []).map((u) => ({ ...u, banned: banned.has(u.id) }));
  return Response.json({ data: rows }, { headers: { "Cache-Control": "no-store" } });
}
