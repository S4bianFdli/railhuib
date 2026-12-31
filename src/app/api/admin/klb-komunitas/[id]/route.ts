import type { NextRequest } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { createClient } from "@/lib/supabase/server";
import { serviceClient } from "@/lib/inbox/service-client";

const body = z.object({
  decision: z.enum(["published", "rejected"]),
  run_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  note: z.string().trim().max(500).optional(),
}).strict();

/** POST /api/admin/klb-komunitas/:id — moderator/admin. Menerbitkan atau menolak draf KLB. Izin juga ditegakkan RLS. */
export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  let s;
  try { s = await requireRole("moderator"); } catch (err) { return authErrorResponse(err); }
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  const p = body.safeParse(await request.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Data tidak valid." }, { status: 400 });
  const supabase = await createClient();
  const { data: row } = await supabase.from("klb_drafts" as never).select("id, run_date, parsed, status").eq("id", id).maybeSingle();
  const cur = row as { run_date: string | null; parsed: { resolved?: { stationId: string | null }[] }; status: string } | null;
  if (!cur) return Response.json({ error: "Draf tidak ditemukan." }, { status: 404 });
  const runDate = p.data.run_date ?? cur.run_date;
  if (p.data.decision === "published") {
    if (!runDate) return Response.json({ error: "Tanggal jalan wajib diisi sebelum terbit." }, { status: 400 });
    if ((cur.parsed.resolved ?? []).filter((x) => x.stationId).length < 2) return Response.json({ error: "Minimal 2 stasiun harus dikenali sebelum terbit." }, { status: 400 });
  }
  const { error } = await supabase.from("klb_drafts" as never).update({
    status: p.data.decision, run_date: runDate, reviewed_by: s.userId, reviewed_at: new Date().toISOString(), review_note: p.data.note ?? null,
  } as never).eq("id", id);
  if (error) return Response.json({ error: "Gagal menyimpan." }, { status: 500 });
  await (serviceClient() ?? supabase).from("audit_logs").insert({ actor_id: s.userId, action: `klb_draft.${p.data.decision}`, entity_type: "klb_drafts", entity_id: id, metadata: { run_date: runDate } } as never);
  return Response.json({ ok: true });
}
