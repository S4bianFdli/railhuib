import type { NextRequest } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { UUID_RE } from "@/lib/geo/stations";
import { dbError, untypedClient } from "@/lib/railway/resources";

const SNS_RE = /^SNS-\d{4,}$/;

function sensusDbError(error: { code?: string; message?: string }): Response {
  const m = error.message ?? "";
  if (error.code === "54000") return Response.json({ error: "Batas harian tercapai. Coba lagi besok.", code: "quota" }, { status: 429 });
  if (error.code === "22023") return Response.json({ error: m || "Permintaan tidak valid untuk kondisi saat ini." }, { status: 409 });
  if (error.code === "42501") return Response.json({ error: /sendiri/.test(m) ? "Anda tidak dapat menilai pengajuan sendiri." : "Akses ditolak." }, { status: 403 });
  if (error.code === "23505") return Response.json({ error: "Sudah dilakukan sebelumnya." }, { status: 409 });
  return dbError(error);
}

async function resolveId(id: string): Promise<string | Response> {
  if (UUID_RE.test(id)) return id;
  if (!SNS_RE.test(id)) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  const supabase = await untypedClient();
  const { data, error } = await supabase.from("sensus_submissions").select("id").eq("public_id", id).maybeSingle();
  if (error) return sensusDbError(error);
  if (!data) return Response.json({ error: "Data tidak ditemukan." }, { status: 404 });
  return (data as { id: string }).id;
}

async function json(request: NextRequest): Promise<{ v: unknown } | { err: Response }> {
  try { return { v: await request.json() }; } catch { return { err: Response.json({ error: "Body harus berupa JSON." }, { status: 400 }) }; }
}
const bad = (e: z.ZodError) => Response.json({ error: "Input tidak valid.", issues: e.issues.map((i) => ({ path: i.path, message: i.message })) }, { status: 400 });

const assessInput = z.object({
  verdict: z.enum(["correct", "incorrect", "additional"]),
  comment: z.string().trim().max(1000).optional(),
  additional: z.record(z.string(), z.unknown()).optional(),
}).strict().superRefine((v, ctx) => {
  if (v.verdict === "incorrect" && !v.comment) ctx.addIssue({ code: "custom", path: ["comment"], message: "Alasan wajib untuk penilaian 'incorrect'." });
  if (v.verdict === "additional" && !v.comment && !v.additional) ctx.addIssue({ code: "custom", path: ["comment"], message: "Isi komentar atau data tambahan." });
});

/** POST: satu penilaian aktif per akun (upsert). Aturan (hanya accepted, bukan milik sendiri, kuota) dijaga trigger database. */
export async function assess(request: NextRequest, rawId: string) {
  let s;
  try { s = await requireRole("user"); } catch (e) { return authErrorResponse(e); }
  const id = await resolveId(rawId); if (typeof id !== "string") return id;
  const b = await json(request); if ("err" in b) return b.err;
  const p = assessInput.safeParse(b.v); if (!p.success) return bad(p.error);
  const supabase = await untypedClient();
  const row = { submission_id: id, user_id: s.userId, verdict: p.data.verdict, comment: p.data.comment ?? null, additional: p.data.additional ?? null };
  const { data, error } = await supabase.from("sensus_assessments").upsert(row, { onConflict: "submission_id,user_id" }).select("id, verdict").single();
  if (error) return sensusDbError(error);
  return Response.json(data);
}

/** GET: ringkasan angka (publik) + penilaian milik sendiri bila login. */
export async function assessmentSummary(rawId: string) {
  const id = await resolveId(rawId); if (typeof id !== "string") return id;
  const supabase = await untypedClient();
  const { data, error } = await supabase.rpc("sensus_assessment_summary", { p_submission: id });
  if (error) return sensusDbError(error);
  const sm = (Array.isArray(data) ? data[0] : data) ?? null;
  let mine = null;
  const { data: auth } = await supabase.auth.getUser();
  if (auth.user) {
    const r = await supabase.from("sensus_assessments").select("verdict, comment, updated_at").eq("submission_id", id).eq("user_id", auth.user.id).maybeSingle();
    mine = r.data ?? null;
  }
  return Response.json({
    summary: sm,
    label: sm?.meets_threshold ? "Memenuhi ambang penilaian komunitas (bukan verifikasi resmi)" : null,
    mine,
  });
}

const reportInput = z.object({ reason: z.string().trim().min(5).max(1000), assessmentId: z.uuid().optional() }).strict();
export async function report(request: NextRequest, rawId: string) {
  try { await requireRole("user"); } catch (e) { return authErrorResponse(e); }
  const id = await resolveId(rawId); if (typeof id !== "string") return id;
  const b = await json(request); if ("err" in b) return b.err;
  const p = reportInput.safeParse(b.v); if (!p.success) return bad(p.error);
  const supabase = await untypedClient();
  const { data, error } = await supabase.from("sensus_reports").insert({ submission_id: id, assessment_id: p.data.assessmentId ?? null, reason: p.data.reason }).select("id, status").single();
  if (error) return sensusDbError(error);
  return Response.json(data, { status: 201 });
}

// ---------- Admin ----------
const ADMIN_COLS = "id, public_id, module, action, target_entity_type, target_entity_id, payload, unknown_fields, observed_on, observed_location, source_reference, evidence_note, status, contributor_name, submitted_by, review_message, reviewed_by, reviewed_at, resulting_entity_type, resulting_entity_id, submitted_at, created_at";

export async function adminQueue(request: NextRequest) {
  try { await requireRole("moderator"); } catch (e) { return authErrorResponse(e); }
  const sp = request.nextUrl.searchParams;
  const limit = Math.min(Math.max(Number(sp.get("limit") ?? 30) || 30, 1), 100);
  const supabase = await untypedClient();
  let q = supabase.from("sensus_submissions").select(ADMIN_COLS).order("created_at", { ascending: true }).limit(limit);
  const status = sp.get("status") ?? "submitted";
  if (status !== "all") q = q.eq("status", status);
  const mod = sp.get("module"); if (mod) q = q.eq("module", mod);
  const { data, error } = await q;
  if (error) return sensusDbError(error);
  return Response.json({ data: data ?? [] });
}

const adminAction = z.object({ targetEntityId: z.uuid().optional(), message: z.string().trim().max(1000).optional(), apply: z.boolean().optional() }).strict();

/** POST /api/admin/sensus/[id]/{accept|merge|reject|request-info|community}. Peran Admin dicek di server DAN di RPC/RLS. */
export async function adminAct(request: NextRequest, rawId: string, action: string) {
  // Moderator: hanya tolak / minta perbaikan. Terima, gabung, dan label komunitas tetap Admin (dicek juga di RLS/RPC).
  try { await requireRole(action === "reject" || action === "request-info" ? "moderator" : "admin"); } catch (e) { return authErrorResponse(e); }
  const id = await resolveId(rawId); if (typeof id !== "string") return id;
  let body: unknown = {};
  try { const t = await request.text(); body = t ? JSON.parse(t) : {}; } catch { return Response.json({ error: "Body harus berupa JSON." }, { status: 400 }); }
  const p = adminAction.safeParse(body); if (!p.success) return bad(p.error);
  const supabase = await untypedClient();
  if (action === "accept" || action === "merge") {
    if (action === "merge" && !p.data.targetEntityId) return Response.json({ error: "targetEntityId wajib untuk penggabungan." }, { status: 400 });
    const { data, error } = await supabase.rpc("sensus_accept", { p_submission: id, p_mode: action, p_target: p.data.targetEntityId ?? null, p_message: p.data.message ?? null });
    if (error) return sensusDbError(error);
    return Response.json(data);
  }
  if (action === "reject" || action === "request-info") {
    if (!p.data.message || p.data.message.length < 3) return Response.json({ error: "Pesan wajib (min. 3 karakter)." }, { status: 400 });
    const to = action === "reject" ? "rejected" : "needs_info";
    const { data, error } = await supabase.from("sensus_submissions").update({ status: to, review_message: p.data.message }).eq("id", id).eq("status", "submitted").select("id, public_id, status").maybeSingle();
    if (error) return sensusDbError(error);
    if (!data) return Response.json({ error: "Pengajuan tidak ditemukan atau bukan berstatus submitted." }, { status: 409 });
    return Response.json(data);
  }
  if (action === "community") {
    const { data, error } = await supabase.rpc("sensus_set_community_status", { p_submission: id, p_apply: p.data.apply ?? true });
    if (error) return sensusDbError(error);
    return Response.json(data);
  }
  return Response.json({ error: "Aksi tidak dikenal." }, { status: 404 });
}

export async function adminReports(request: NextRequest) {
  try { await requireRole("moderator"); } catch (e) { return authErrorResponse(e); }
  const status = request.nextUrl.searchParams.get("status") ?? "open";
  const supabase = await untypedClient();
  let q = supabase.from("sensus_reports").select("id, submission_id, assessment_id, reason, status, created_at").order("created_at", { ascending: true }).limit(100);
  if (status !== "all") q = q.eq("status", status);
  const { data, error } = await q;
  if (error) return sensusDbError(error);
  return Response.json({ data: data ?? [] });
}

export async function adminReportUpdate(request: NextRequest, rid: string) {
  try { await requireRole("moderator"); } catch (e) { return authErrorResponse(e); }
  if (!UUID_RE.test(rid)) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  const b = await json(request); if ("err" in b) return b.err;
  const p = z.object({ status: z.enum(["actioned", "dismissed"]) }).strict().safeParse(b.v); if (!p.success) return bad(p.error);
  const supabase = await untypedClient();
  const { data, error } = await supabase.from("sensus_reports").update({ status: p.data.status }).eq("id", rid).select("id, status").maybeSingle();
  if (error) return sensusDbError(error);
  if (!data) return Response.json({ error: "Laporan tidak ditemukan." }, { status: 404 });
  return Response.json(data);
}
