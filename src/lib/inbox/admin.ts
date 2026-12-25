import type { NextRequest } from "next/server";
import type { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { UUID_RE } from "@/lib/geo/stations";
import { dbError, untypedClient } from "@/lib/railway/resources";
import { pubRevise, pubWithdraw, REVIEW_ACTIONS, reviewBody, sourceInput, sourcePatch, type ReviewAction } from "./schemas";

const BUCKET = "inbox-files";
const SIGN_SECONDS = 900;
const INB_RE = /^INB-\d{4,}$/;
const ITEM_COLS = "id, public_id, channel, category, title, body, external_url, observed_on, related, status, review_message, reviewed_at, contributor_name, source_id, created_at, updated_at";
const LIST_COLS = "id, public_id, category, title, status, contributor_name, source_id, created_at, reviewed_at";

function adminError(error: { code?: string; message?: string }): Response {
  const m = error.message ?? "";
  if (error.code === "22023" || error.code === "P0002") return Response.json({ error: m || "Tidak dapat diproses dari kondisi sekarang." }, { status: error.code === "P0002" ? 404 : 409 });
  if (error.code === "42501") return Response.json({ error: /Transisi|tidak dapat|terkunci/.test(m) ? "Tidak dapat dilakukan dari status sekarang." : "Akses ditolak." }, { status: /Transisi|tidak dapat|terkunci/.test(m) ? 409 : 403 });
  if (error.code === "23514") return Response.json({ error: "Data melanggar aturan validasi (mis. pesan wajib untuk menolak/meminta info)." }, { status: 400 });
  return dbError(error);
}
const badInput = (issues: unknown) => Response.json({ error: "Input tidak valid.", issues }, { status: 400 });
const issuesOf = (e: { issues: { path: PropertyKey[]; message: string }[] }) => e.issues.map((i) => ({ path: i.path.map(String), message: i.message }));
async function readJson(request: NextRequest) { try { return { v: (await request.json()) as unknown }; } catch { return { err: Response.json({ error: "Body harus berupa JSON." }, { status: 400 }) }; } }
const idCol = (id: string) => (UUID_RE.test(id) ? "id" : INB_RE.test(id) ? "public_id" : null);
const likeSafe = (s: string) => s.replace(/[%_,()\\]/g, " ").trim().slice(0, 80);

/** GET /api/admin/inbox?status=&category=&q=&source=&from=&to=&before=&limit= — arsip & antrean (keyset by created_at). */
export async function adminList(request: NextRequest) {
  try { await requireRole("admin"); } catch (e) { return authErrorResponse(e); }
  const sp = request.nextUrl.searchParams;
  const limit = Math.min(Math.max(Number(sp.get("limit") ?? 30) || 30, 1), 50);
  const supabase = await untypedClient();
  let q = supabase.from("inbox_items").select(LIST_COLS).order("created_at", { ascending: false }).limit(limit);
  const st = sp.get("status"); if (st) q = q.in("status", st.split(",").slice(0, 9));
  const cat = sp.get("category"); if (cat) q = q.eq("category", cat);
  const src = sp.get("source"); if (src) { if (!UUID_RE.test(src)) return Response.json({ error: "Sumber tidak valid." }, { status: 400 }); q = q.eq("source_id", src); }
  const text = sp.get("q") ? likeSafe(sp.get("q")!) : ""; if (text) q = q.or(`title.ilike.%${text}%,public_id.ilike.%${text}%`);
  for (const [k, op] of [["from", "gte"], ["to", "lte"], ["before", "lt"]] as const) {
    const v = sp.get(k); if (!v) continue;
    if (Number.isNaN(Date.parse(v))) return Response.json({ error: `Parameter ${k} tidak valid.` }, { status: 400 });
    q = q[op]("created_at", v);
  }
  const { data, error } = await q;
  if (error) return adminError(error);
  const rows = (data ?? []) as unknown as { created_at: string }[];
  return Response.json({ data: rows, next: rows.length === limit ? rows[rows.length - 1].created_at : null });
}

/** Detail untuk peninjau: isi asli, riwayat lengkap (termasuk internal), lampiran (signed URL), usulan AI (ditandai tak terverifikasi), job, saran sumber. */
export async function adminGet(rawId: string) {
  try { await requireRole("admin"); } catch (e) { return authErrorResponse(e); }
  const col = idCol(rawId); if (!col) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  const supabase = await untypedClient();
  const { data: item, error } = await supabase.from("inbox_items").select(ITEM_COLS).eq(col, rawId).maybeSingle();
  if (error) return adminError(error);
  if (!item) return Response.json({ error: "Data tidak ditemukan." }, { status: 404 });
  const it = item as unknown as { id: string; external_url: string | null };
  const [ev, at, ex, jobs, pub] = await Promise.all([
    supabase.from("inbox_events").select("id, kind, from_status, to_status, message, visibility, actor_id, created_at").eq("item_id", it.id).order("created_at").limit(300),
    supabase.from("inbox_attachments").select("id, original_name, mime, bytes, storage_path, scan_status, created_at").eq("item_id", it.id).order("created_at"),
    supabase.from("inbox_extractions").select("id, attachment_id, model, prompt_version, status, output, note, created_at").eq("item_id", it.id).order("created_at", { ascending: false }).limit(5),
    supabase.from("inbox_jobs").select("id, kind, status, attempts, max_attempts, run_after, last_error, updated_at").eq("item_id", it.id).order("created_at"),
    supabase.from("inbox_publications").select("id, public_id, status, revision, published_at").eq("item_id", it.id).order("published_at", { ascending: false }).limit(3),
  ]);
  const attachments = [];
  for (const a of (at.data ?? []) as unknown as (Record<string, unknown> & { storage_path: string; scan_status: string })[]) {
    const { storage_path, ...rest } = a;
    const url = rest.scan_status === "rejected" ? null : (await supabase.storage.from(BUCKET).createSignedUrl(storage_path, SIGN_SECONDS)).data?.signedUrl ?? null;
    attachments.push({ ...rest, url });
  }
  let suggestedSources: unknown[] = [];
  if (it.external_url) {
    try {
      const host = new URL(it.external_url).hostname.replace(/^www\./, "");
      const { data } = await supabase.from("information_sources").select("id, public_id, name, reliability, url").ilike("url", `%${likeSafe(host)}%`).limit(5);
      suggestedSources = data ?? [];
    } catch { /* URL tidak valid: lewati */ }
  }
  return Response.json({
    item, events: ev.data ?? [], attachments, expiresInSeconds: SIGN_SECONDS, jobs: jobs.data ?? [], publications: pub.data ?? [], suggestedSources,
    aiSuggestions: { notice: "Usulan AI tidak terverifikasi dan tidak mengubah status/isi apa pun.", extractions: ex.data ?? [] },
  });
}

const NEXT: Record<string, { to: string; needsMessage?: boolean }> = {
  start: { to: "under_verification" }, approve: { to: "approved" }, reject: { to: "rejected", needsMessage: true },
  request_info: { to: "needs_more_information", needsMessage: true }, archive: { to: "archived" },
};

/** POST /api/admin/inbox/[id]/[action]. Seluruh aturan status dijaga trigger database; AI tidak punya jalur ke sini. */
export async function adminAction(request: NextRequest, rawId: string, rawAction: string) {
  let s;
  try { s = await requireRole("admin"); } catch (e) { return authErrorResponse(e); }
  if (!(REVIEW_ACTIONS as readonly string[]).includes(rawAction)) return Response.json({ error: "Aksi tidak dikenal." }, { status: 404 });
  const action = rawAction as ReviewAction;
  const col = idCol(rawId); if (!col) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  const b = await readJson(request); if ("err" in b) return b.err;
  const parsed = reviewBody[action].safeParse(b.v ?? {}); if (!parsed.success) return badInput(issuesOf(parsed.error));
  const supabase = await untypedClient();
  const { data: cur, error: ce } = await supabase.from("inbox_items").select("id, status").eq(col, rawId).maybeSingle();
  if (ce) return adminError(ce);
  if (!cur) return Response.json({ error: "Data tidak ditemukan." }, { status: 404 });
  const id = (cur as { id: string }).id;

  if (action === "note") {
    const v = parsed.data as z.infer<typeof reviewBody.note>;
    const { error } = await supabase.from("inbox_events").insert({ item_id: id, actor_id: s.userId, kind: "note", visibility: v.visibleToSubmitter ? "submitter" : "internal", message: v.message });
    if (error) return adminError(error);
    return Response.json({ ok: true }, { status: 201 });
  }
  if (action === "set_source") {
    const v = parsed.data as z.infer<typeof reviewBody.set_source>;
    const { error } = await supabase.from("inbox_items").update({ source_id: v.sourceId }).eq("id", id);
    if (error) return adminError(error);
    return Response.json({ ok: true });
  }
  if (action === "publish") {
    const v = parsed.data as z.infer<typeof reviewBody.publish>;
    const { data, error } = await supabase.rpc("inbox_publish", {
      p_item: id, p_title: v.title, p_summary: v.summary, p_body: v.body ?? null, p_basis: v.basis, p_valid_until: v.validUntil ?? null,
      p_source_name: v.sourceName ?? null, p_source_url: v.sourceUrl ?? null, p_related: v.related,
    });
    if (error) return adminError(error);
    return Response.json({ publicationId: data }, { status: 201 });
  }
  const step = NEXT[action];
  const message = (parsed.data as { message?: string }).message;
  const upd: Record<string, unknown> = { status: step.to };
  if (message) upd.review_message = message;
  const { data, error } = await supabase.from("inbox_items").update(upd).eq("id", id).select("id, public_id, status").maybeSingle();
  if (error) return adminError(error);
  if (!data) return Response.json({ error: "Data tidak ditemukan." }, { status: 404 });
  return Response.json(data);
}

export async function adminRetryJob(jobId: string) {
  try { await requireRole("admin"); } catch (e) { return authErrorResponse(e); }
  if (!UUID_RE.test(jobId)) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  const supabase = await untypedClient();
  const { error } = await supabase.rpc("inbox_job_retry", { p_job: jobId });
  if (error) return adminError(error);
  return Response.json({ ok: true });
}

/* ---------- sumber informasi ---------- */
const SRC_COLS = "id, public_id, name, kind, url, reliability, notes, active, created_at, updated_at";
export async function listSources(request: NextRequest) {
  try { await requireRole("admin"); } catch (e) { return authErrorResponse(e); }
  const text = request.nextUrl.searchParams.get("q") ? likeSafe(request.nextUrl.searchParams.get("q")!) : "";
  const supabase = await untypedClient();
  let q = supabase.from("information_sources").select(SRC_COLS).order("name").limit(100);
  if (text) q = q.or(`name.ilike.%${text}%,public_id.ilike.%${text}%`);
  const { data, error } = await q;
  if (error) return adminError(error);
  return Response.json({ data: data ?? [] });
}
export async function createSource(request: NextRequest) {
  try { await requireRole("admin"); } catch (e) { return authErrorResponse(e); }
  const b = await readJson(request); if ("err" in b) return b.err;
  const p = sourceInput.safeParse(b.v); if (!p.success) return badInput(issuesOf(p.error));
  const supabase = await untypedClient();
  const { data, error } = await supabase.from("information_sources").insert({ name: p.data.name, kind: p.data.kind, url: p.data.url ?? null, reliability: p.data.reliability, notes: p.data.notes ?? null }).select(SRC_COLS).single();
  if (error) return adminError(error);
  return Response.json(data, { status: 201 });
}
export async function patchSource(request: NextRequest, id: string) {
  try { await requireRole("admin"); } catch (e) { return authErrorResponse(e); }
  if (!UUID_RE.test(id)) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  const b = await readJson(request); if ("err" in b) return b.err;
  const p = sourcePatch.safeParse(b.v); if (!p.success) return badInput(issuesOf(p.error));
  if (!Object.keys(p.data).length) return Response.json({ error: "Tidak ada field yang diubah." }, { status: 400 });
  const supabase = await untypedClient();
  const { data, error } = await supabase.from("information_sources").update(p.data).eq("id", id).select(SRC_COLS).maybeSingle();
  if (error) return adminError(error);
  if (!data) return Response.json({ error: "Data tidak ditemukan." }, { status: 404 });
  return Response.json(data);
}

/* ---------- terbitan (sisi Admin) ---------- */
export async function adminPublications(request: NextRequest) {
  try { await requireRole("admin"); } catch (e) { return authErrorResponse(e); }
  const sp = request.nextUrl.searchParams;
  const supabase = await untypedClient();
  let q = supabase.from("inbox_publications").select("id, public_id, item_id, title, category, basis, status, revision, correction_note, withdrawn_reason, published_at, updated_at").order("published_at", { ascending: false }).limit(50);
  const st = sp.get("status"); if (st === "published" || st === "withdrawn") q = q.eq("status", st);
  const { data, error } = await q;
  if (error) return adminError(error);
  return Response.json({ data: data ?? [] });
}
export async function publicationAction(request: NextRequest, id: string, action: string) {
  try { await requireRole("admin"); } catch (e) { return authErrorResponse(e); }
  if (!UUID_RE.test(id)) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  const b = await readJson(request); if ("err" in b) return b.err;
  const supabase = await untypedClient();
  if (action === "revise") {
    const p = pubRevise.safeParse(b.v); if (!p.success) return badInput(issuesOf(p.error));
    const { data, error } = await supabase.rpc("inbox_publication_revise", { p_pub: id, p_title: p.data.title, p_summary: p.data.summary, p_body: p.data.body ?? null, p_correction: p.data.correction, p_valid_until: p.data.validUntil ?? null });
    if (error) return adminError(error);
    return Response.json({ revision: data });
  }
  if (action === "withdraw") {
    const p = pubWithdraw.safeParse(b.v); if (!p.success) return badInput(issuesOf(p.error));
    const { error } = await supabase.rpc("inbox_withdraw", { p_pub: id, p_reason: p.data.reason });
    if (error) return adminError(error);
    return Response.json({ ok: true });
  }
  return Response.json({ error: "Aksi tidak dikenal." }, { status: 404 });
}

/* ---------- publik: halaman Info ---------- */
const PUB_COLS = "public_id, title, summary, body, category, basis, source_name, source_url, related, valid_until, revision, correction_note, published_at, updated_at";
const PUB_RE = /^PUB-\d{4,}$/;
/** GET /api/info?category=&q=&entity=type:ref&before=&limit= — tanpa login. RLS: hanya status published; kolom aman. */
export async function infoList(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const limit = Math.min(Math.max(Number(sp.get("limit") ?? 20) || 20, 1), 50);
  const supabase = await untypedClient();
  let q = supabase.from("inbox_publications").select(PUB_COLS).eq("status", "published").order("published_at", { ascending: false }).limit(limit);
  const cat = sp.get("category"); if (cat) q = q.eq("category", cat);
  const text = sp.get("q") ? likeSafe(sp.get("q")!) : ""; if (text) q = q.or(`title.ilike.%${text}%,summary.ilike.%${text}%`);
  const ent = sp.get("entity");
  if (ent) {
    const [type, ...rest] = ent.split(":"); const ref = rest.join(":");
    if (!type || !ref || ref.length > 80) return Response.json({ error: "Parameter entity harus type:ref." }, { status: 400 });
    q = q.contains("related", [{ type, ref }]);
  }
  const before = sp.get("before");
  if (before) { if (Number.isNaN(Date.parse(before))) return Response.json({ error: "Parameter before tidak valid." }, { status: 400 }); q = q.lt("published_at", before); }
  const { data, error } = await q;
  if (error) return adminError(error);
  const rows = (data ?? []) as unknown as { published_at: string }[];
  return Response.json({ data: rows, next: rows.length === limit ? rows[rows.length - 1].published_at : null }, { headers: { "cache-control": "public, s-maxage=60, stale-while-revalidate=300" } });
}
export async function infoGet(id: string) {
  if (!PUB_RE.test(id)) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  const supabase = await untypedClient();
  const { data, error } = await supabase.from("inbox_publications").select(PUB_COLS).eq("public_id", id).eq("status", "published").maybeSingle();
  if (error) return adminError(error);
  if (!data) return Response.json({ error: "Data tidak ditemukan." }, { status: 404 });
  return Response.json(data);
}

/* ---------- notifikasi pengirim ---------- */
export async function listNotifications() {
  try { await requireRole("user"); } catch (e) { return authErrorResponse(e); }
  const supabase = await untypedClient();
  const { data, error } = await supabase.from("notifications").select("id, kind, item_id, title, body, read_at, created_at").order("created_at", { ascending: false }).limit(30);
  if (error) return adminError(error);
  const rows = (data ?? []) as unknown as { read_at: string | null }[];
  return Response.json({ data: rows, unread: rows.filter((r) => !r.read_at).length });
}
export async function markNotificationsRead() {
  try { await requireRole("user"); } catch (e) { return authErrorResponse(e); }
  const supabase = await untypedClient();
  const { error } = await supabase.from("notifications").update({ read_at: new Date().toISOString() }).is("read_at", null);
  if (error) return adminError(error);
  return Response.json({ ok: true });
}
