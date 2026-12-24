import type { NextRequest } from "next/server";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { UUID_RE } from "@/lib/geo/stations";
import { dbError, untypedClient } from "@/lib/railway/resources";
import { attachmentInput, itemInput, itemPatch, safeFileName } from "./schemas";

const BUCKET = "inbox-files";
const SIGN_SECONDS = 900;
const INB_RE = /^INB-\d{4,}$/;
const LIST_COLS = "id, public_id, channel, category, title, status, review_message, created_at, updated_at";
const DETAIL_COLS = LIST_COLS + ", body, external_url, observed_on, related, contributor_name, reviewed_at";

function inboxError(error: { code?: string; message?: string }): Response {
  const m = error.message ?? "";
  if (error.code === "23505") return Response.json({ error: "Kiriman dengan isi yang sama sudah ada.", code: "duplicate_content" }, { status: 409 });
  if (error.code === "54000") return Response.json({ error: m || "Batas harian tercapai.", code: "quota" }, { status: 429 });
  if (error.code === "22023") return Response.json({ error: m || "Tidak dapat diproses dari kondisi sekarang." }, { status: 409 });
  if (error.code === "42501") return Response.json({ error: /terkunci|Transisi|tidak dapat/.test(m) ? "Kiriman tidak dapat diubah dari kondisi sekarang." : "Akses ditolak." }, { status: /terkunci|Transisi|tidak dapat/.test(m) ? 409 : 403 });
  if (error.code === "23514") return Response.json({ error: "Data melanggar batas yang diizinkan." }, { status: 400 });
  return dbError(error);
}
const badInput = (issues: unknown) => Response.json({ error: "Input tidak valid.", issues }, { status: 400 });
const issuesOf = (e: { issues: { path: PropertyKey[]; message: string }[] }) => e.issues.map((i) => ({ path: i.path.map(String), message: i.message }));
async function readJson(request: NextRequest) { try { return { v: (await request.json()) as unknown }; } catch { return { err: Response.json({ error: "Body harus berupa JSON." }, { status: 400 }) }; } }
const idCol = (id: string) => (UUID_RE.test(id) ? "id" : INB_RE.test(id) ? "public_id" : null);
const toRelated = (r: { type: string; ref: string }[]) => r.map((x) => ({ type: x.type, ref: x.ref }));

export async function createItem(request: NextRequest) {
  let s;
  try { s = await requireRole("user"); } catch (e) { return authErrorResponse(e); }
  const key = request.headers.get("idempotency-key")?.trim() ?? "";
  if (key.length < 8 || key.length > 100) return Response.json({ error: "Header Idempotency-Key (8–100 karakter) wajib." }, { status: 400 });
  const b = await readJson(request); if ("err" in b) return b.err;
  const p = itemInput.safeParse(b.v); if (!p.success) return badInput(issuesOf(p.error));
  const supabase = await untypedClient();
  const { data, error } = await supabase.from("inbox_items").insert({
    title: p.data.title, body: p.data.body ?? null, category: p.data.category, external_url: p.data.externalUrl ?? null,
    observed_on: p.data.observedOn ?? null, related: toRelated(p.data.related), idempotency_key: key,
    channel: s.role === "admin" ? "admin" : "web",
  }).select("id, public_id, status").single();
  if (error) {
    if (error.code === "23505" && /inbox_idem_key/.test(error.message ?? "")) {
      const { data: prev } = await supabase.from("inbox_items").select("id, public_id, status").eq("submitted_by", s.userId).eq("idempotency_key", key).maybeSingle();
      if (prev) return Response.json({ ...prev, replayed: true });
    }
    return inboxError(error);
  }
  return Response.json(data, { status: 201 });
}

/** Daftar kiriman milik sendiri (Admin: ?all=1 untuk semua). Paginasi keyset, 20 per halaman. */
export async function listItems(request: NextRequest) {
  let s;
  try { s = await requireRole("user"); } catch (e) { return authErrorResponse(e); }
  const sp = request.nextUrl.searchParams;
  const limit = Math.min(Math.max(Number(sp.get("limit") ?? 20) || 20, 1), 50);
  const supabase = await untypedClient();
  let q = supabase.from("inbox_items").select(LIST_COLS).order("created_at", { ascending: false }).limit(limit);
  if (!(sp.get("all") === "1" && s.role === "admin")) q = q.eq("submitted_by", s.userId);
  const st = sp.get("status"); if (st) q = q.eq("status", st);
  const cat = sp.get("category"); if (cat) q = q.eq("category", cat);
  const before = sp.get("before");
  if (before) { if (Number.isNaN(Date.parse(before))) return Response.json({ error: "Parameter before tidak valid." }, { status: 400 }); q = q.lt("created_at", before); }
  const { data, error } = await q;
  if (error) return inboxError(error);
  const rows = (data ?? []) as unknown as { created_at: string }[];
  return Response.json({ data: rows, next: rows.length === limit ? rows[rows.length - 1].created_at : null });
}

/** Detail + riwayat (yang boleh dilihat) + lampiran dengan signed URL 15 menit (dibuat sesuai permintaan, bukan di daftar). */
export async function getItem(rawId: string) {
  try { await requireRole("user"); } catch (e) { return authErrorResponse(e); }
  const col = idCol(rawId); if (!col) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  const supabase = await untypedClient();
  const { data: item, error } = await supabase.from("inbox_items").select(DETAIL_COLS).eq(col, rawId).maybeSingle();
  if (error) return inboxError(error);
  if (!item) return Response.json({ error: "Data tidak ditemukan." }, { status: 404 });
  const id = (item as unknown as { id: string }).id;
  const [ev, at] = await Promise.all([
    supabase.from("inbox_events").select("id, kind, from_status, to_status, message, visibility, created_at").eq("item_id", id).order("created_at").limit(200),
    supabase.from("inbox_attachments").select("id, original_name, mime, bytes, storage_path, scan_status, created_at").eq("item_id", id).order("created_at"),
  ]);
  const attachments = [];
  for (const a of (at.data ?? []) as unknown as { storage_path: string; scan_status: string }[]) {
    const { storage_path, ...rest } = a as unknown as Record<string, unknown> & { storage_path: string; scan_status: string };
    let url: string | null = null;
    if (rest.scan_status !== "rejected") url = (await supabase.storage.from(BUCKET).createSignedUrl(storage_path, SIGN_SECONDS)).data?.signedUrl ?? null;
    attachments.push({ ...rest, url });
  }
  return Response.json({ item, events: ev.data ?? [], attachments, expiresInSeconds: SIGN_SECONDS });
}

/** Pengirim menyunting selama received/needs_more_information (dijaga trigger database). */
export async function patchItem(request: NextRequest, rawId: string) {
  try { await requireRole("user"); } catch (e) { return authErrorResponse(e); }
  const col = idCol(rawId); if (!col) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  const b = await readJson(request); if ("err" in b) return b.err;
  const p = itemPatch.safeParse(b.v); if (!p.success) return badInput(issuesOf(p.error));
  const u: Record<string, unknown> = {};
  if (p.data.title !== undefined) u.title = p.data.title;
  if (p.data.body !== undefined) u.body = p.data.body;
  if (p.data.category !== undefined) u.category = p.data.category;
  if (p.data.externalUrl !== undefined) u.external_url = p.data.externalUrl;
  if (p.data.observedOn !== undefined) u.observed_on = p.data.observedOn;
  if (p.data.related !== undefined) u.related = toRelated(p.data.related);
  if (!Object.keys(u).length) return Response.json({ error: "Tidak ada field yang diubah." }, { status: 400 });
  const supabase = await untypedClient();
  const { data, error } = await supabase.from("inbox_items").update(u).eq(col, rawId).select("id, public_id, status").maybeSingle();
  if (error) return inboxError(error);
  if (!data) return Response.json({ error: "Data tidak ditemukan." }, { status: 404 });
  return Response.json(data);
}

/** Kirim ulang setelah melengkapi (needs_more_information -> received). */
export async function resubmitItem(rawId: string) {
  try { await requireRole("user"); } catch (e) { return authErrorResponse(e); }
  const col = idCol(rawId); if (!col) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  const supabase = await untypedClient();
  const { data, error } = await supabase.from("inbox_items").update({ status: "received" }).eq(col, rawId).eq("status", "needs_more_information").select("id, public_id, status").maybeSingle();
  if (error) return inboxError(error);
  if (!data) return Response.json({ error: "Kiriman tidak ditemukan atau tidak sedang meminta informasi tambahan." }, { status: 409 });
  return Response.json(data);
}

export async function registerAttachment(request: NextRequest, itemId: string) {
  let s;
  try { s = await requireRole("user"); } catch (e) { return authErrorResponse(e); }
  if (!UUID_RE.test(itemId)) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  const b = await readJson(request); if ("err" in b) return b.err;
  const p = attachmentInput.safeParse(b.v); if (!p.success) return badInput(issuesOf(p.error));
  const prefix = `${s.userId}/${itemId}/`;
  if (!p.data.path.startsWith(prefix) || p.data.path.includes("..")) return Response.json({ error: "Path tidak sesuai pemilik/kiriman." }, { status: 400 });
  const supabase = await untypedClient();
  const name = p.data.path.slice(prefix.length);
  const { data: found, error: le } = await supabase.storage.from(BUCKET).list(`${s.userId}/${itemId}`, { search: name, limit: 5 });
  if (le || !found?.some((o) => o.name === name)) return Response.json({ error: "Berkas belum ditemukan di penyimpanan." }, { status: 400 });
  const { data, error } = await supabase.from("inbox_attachments").insert({
    item_id: itemId, uploaded_by: s.userId, storage_path: p.data.path, original_name: p.data.originalName ? safeFileName(p.data.originalName) : null,
    mime: p.data.mime, bytes: p.data.bytes, sha256: p.data.sha256,
  }).select("id, scan_status").single();
  if (error) return inboxError(error);
  return Response.json(data, { status: 201 });
}

export async function deleteAttachment(rawItem: string, aid: string) {
  try { await requireRole("user"); } catch (e) { return authErrorResponse(e); }
  if (!UUID_RE.test(rawItem) || !UUID_RE.test(aid)) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  const supabase = await untypedClient();
  const { data: row } = await supabase.from("inbox_attachments").select("storage_path").eq("id", aid).eq("item_id", rawItem).maybeSingle();
  if (!row) return Response.json({ error: "Lampiran tidak ditemukan." }, { status: 404 });
  const { data, error } = await supabase.from("inbox_attachments").delete().eq("id", aid).select("id");
  if (error) return inboxError(error);
  if (!data?.length) return Response.json({ error: "Lampiran tidak dapat dihapus pada kondisi sekarang." }, { status: 409 });
  await supabase.storage.from(BUCKET).remove([(row as { storage_path: string }).storage_path]);
  return Response.json({ deleted: true });
}
