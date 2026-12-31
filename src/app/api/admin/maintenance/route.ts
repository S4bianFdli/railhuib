import type { NextRequest } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { createClient } from "@/lib/supabase/server";
import { serviceClient } from "@/lib/inbox/service-client";

const body = z.object({ enabled: z.boolean(), message: z.string().trim().max(300).default("") }).strict();

export async function GET() {
  try { await requireRole("admin"); } catch (err) { return authErrorResponse(err); }
  const supabase = await createClient();
  const { data } = await supabase.from("site_settings" as never).select("value").eq("key", "maintenance").maybeSingle();
  return Response.json((data as { value?: unknown } | null)?.value ?? { enabled: false, message: "" });
}

/** POST /api/admin/maintenance — hanya Admin. Mengaktifkan/menonaktifkan mode maintenance. */
export async function POST(request: NextRequest) {
  let s;
  try { s = await requireRole("admin"); } catch (err) { return authErrorResponse(err); }
  const p = body.safeParse(await request.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Data tidak valid." }, { status: 400 });
  const supabase = await createClient();
  const { error } = await supabase.from("site_settings" as never).upsert({ key: "maintenance", value: p.data, updated_by: s.userId, updated_at: new Date().toISOString() } as never);
  if (error) return Response.json({ error: "Gagal menyimpan." }, { status: 500 });
  await (serviceClient() ?? supabase).from("audit_logs").insert({ actor_id: s.userId, action: p.data.enabled ? "maintenance.on" : "maintenance.off", entity_type: "site_settings", entity_id: "maintenance", metadata: { message: p.data.message } } as never);
  return Response.json({ ok: true, ...p.data });
}
