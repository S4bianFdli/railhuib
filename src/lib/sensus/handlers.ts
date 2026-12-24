import type { NextRequest } from "next/server";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { UUID_RE } from "@/lib/geo/stations";
import { dbError, untypedClient } from "@/lib/railway/resources";
import { parseSubmission, SENSUS_MODULES } from "./schemas";

const PUBLIC_COLS =
  "id, public_id, module, action, target_entity_type, target_entity_id, payload, unknown_fields, observed_on, observed_location, source_reference, evidence_note, status, contributor_name, resulting_entity_type, resulting_entity_id, submitted_at, created_at, updated_at";
const SNS_RE = /^SNS-\d{4,}$/;
const STATUSES = ["draft", "submitted", "needs_info", "accepted", "rejected", "merged", "withdrawn"];

function sensusError(error: { code?: string; message?: string }): Response {
  const m = error.message ?? "";
  if (error.code === "23505") return Response.json({ error: "Pengajuan dengan isi yang sama sudah ada (kiriman ganda).", code: "duplicate_content" }, { status: 409 });
  if (error.code === "54000") return Response.json({ error: "Batas pengajuan harian tercapai. Coba lagi besok.", code: "quota" }, { status: 429 });
  if (error.code === "42501" && /Transisi|terkunci/.test(m)) return Response.json({ error: "Status/isi pengajuan tidak dapat diubah dari kondisi sekarang." }, { status: 409 });
  return dbError(error);
}

type Valid = Extract<ReturnType<typeof parseSubmission>, { ok: true }>["value"];
function toRow(v: Valid) {
  return {
    module: v.module, action: v.action,
    target_entity_type: v.targetEntityType ?? null, target_entity_id: v.targetEntityId ?? null,
    payload: v.payload, unknown_fields: v.unknownFields ?? [],
    observed_on: v.observedOn ?? null, observed_location: v.observedLocation ?? null,
    source_reference: v.sourceReference, evidence_note: v.evidenceNote ?? null,
  };
}

async function readJson(request: NextRequest) {
  try { return { json: await request.json() as unknown }; } catch { return { error: Response.json({ error: "Body harus berupa JSON." }, { status: 400 }) }; }
}
const badInput = (issues: unknown) => Response.json({ error: "Input tidak valid.", issues }, { status: 400 });

/** POST /api/sensus/submissions — wajib login; header Idempotency-Key (8–100 karakter). */
export async function createSubmission(request: NextRequest) {
  let session;
  try { session = await requireRole("user"); } catch (e) { return authErrorResponse(e); }
  const key = request.headers.get("idempotency-key")?.trim() ?? "";
  if (key.length < 8 || key.length > 100) return Response.json({ error: "Header Idempotency-Key (8–100 karakter) wajib." }, { status: 400 });
  const body = await readJson(request);
  if (body.error) return body.error;
  const parsed = parseSubmission(body.json);
  if (!parsed.ok) return badInput(parsed.issues);
  const v = parsed.value;
  const supabase = await untypedClient();
  const { data, error } = await supabase
    .from("sensus_submissions")
    .insert({ ...toRow(v), status: v.submit ? "submitted" : "draft", idempotency_key: key })
    .select("id, public_id, status")
    .single();
  if (error) {
    if (error.code === "23505" && /sensus_idem_key/.test(error.message ?? "")) {
      const { data: prev } = await supabase.from("sensus_submissions").select("id, public_id, status")
        .eq("submitted_by", session.userId).eq("idempotency_key", key).maybeSingle();
      if (prev) return Response.json({ ...prev, replayed: true }, { status: 200 });
    }
    return sensusError(error);
  }
  return Response.json(data, { status: 201 });
}

/** GET /api/sensus/submissions?mine=1&module=&status=&q=&limit=&before= — publik: hanya yang diterima. */
export async function listSubmissions(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const mine = sp.get("mine") === "1";
  let session = null;
  if (mine) { try { session = await requireRole("user"); } catch (e) { return authErrorResponse(e); } }
  const limit = Math.min(Math.max(Number(sp.get("limit") ?? 30) || 30, 1), 50);
  const supabase = await untypedClient();
  let q = supabase.from("sensus_submissions").select(PUBLIC_COLS).order("created_at", { ascending: false }).limit(limit);
  if (mine && session) q = q.eq("submitted_by", session.userId);
  else q = q.eq("status", "accepted");
  const mod = sp.get("module");
  if (mod) { if (!(SENSUS_MODULES as readonly string[]).includes(mod)) return Response.json({ error: "Modul tidak dikenal." }, { status: 400 }); q = q.eq("module", mod); }
  const status = sp.get("status");
  if (status && mine) { if (!STATUSES.includes(status)) return Response.json({ error: "Status tidak dikenal." }, { status: 400 }); q = q.eq("status", status); }
  const before = sp.get("before");
  if (before) { if (Number.isNaN(Date.parse(before))) return Response.json({ error: "Parameter before tidak valid." }, { status: 400 }); q = q.lt("created_at", before); }
  const { data, error } = await q;
  if (error) return sensusError(error);
  const rows = (data ?? []) as unknown as { created_at: string }[];
  return Response.json({ data: rows, next: rows.length === limit ? rows[rows.length - 1].created_at : null });
}

function idColumn(id: string) { return UUID_RE.test(id) ? "id" : SNS_RE.test(id) ? "public_id" : null; }

export async function getSubmission(id: string) {
  const col = idColumn(id);
  if (!col) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  const supabase = await untypedClient();
  const { data, error } = await supabase.from("sensus_submissions").select(PUBLIC_COLS + ", review_message").eq(col, id).maybeSingle();
  if (error) {
    // anon tidak punya hak kolom review_message → ulangi hanya kolom publik
    const r = await supabase.from("sensus_submissions").select(PUBLIC_COLS).eq(col, id).maybeSingle();
    if (r.error) return sensusError(r.error);
    return r.data ? Response.json(r.data) : Response.json({ error: "Data tidak ditemukan." }, { status: 404 });
  }
  if (!data) return Response.json({ error: "Data tidak ditemukan." }, { status: 404 });
  return Response.json(data);
}

/** PATCH — hanya pemilik, hanya saat draft/needs_info (dijaga trigger database). */
export async function patchSubmission(request: NextRequest, id: string) {
  try { await requireRole("user"); } catch (e) { return authErrorResponse(e); }
  const col = idColumn(id);
  if (!col) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  const supabase = await untypedClient();
  const { data: cur, error: e0 } = await supabase.from("sensus_submissions").select("module, action, status, payload").eq(col, id).maybeSingle();
  if (e0) return sensusError(e0);
  if (!cur) return Response.json({ error: "Data tidak ditemukan." }, { status: 404 });
  const body = await readJson(request);
  if (body.error) return body.error;
  const c = cur as { module: string; action: string; payload: Record<string, unknown> };
  const merged = { module: c.module, action: c.action, ...(body.json as object) } as Record<string, unknown>;
  if ("module" in (body.json as object) || "action" in (body.json as object)) return badInput([{ path: ["module"], message: "Modul/aksi tidak dapat diubah." }]);
  const parsed = parseSubmission({ sourceReference: "xx", ...merged, payload: (merged.payload ?? c.payload) });
  if (!parsed.ok) return badInput(parsed.issues);
  const v = parsed.value;
  const upd: Record<string, unknown> = {};
  const b = body.json as Record<string, unknown>;
  if ("payload" in b) upd.payload = v.payload;
  if ("unknownFields" in b) upd.unknown_fields = v.unknownFields;
  if ("observedOn" in b) upd.observed_on = v.observedOn ?? null;
  if ("observedLocation" in b) upd.observed_location = v.observedLocation ?? null;
  if ("sourceReference" in b) upd.source_reference = v.sourceReference;
  if ("evidenceNote" in b) upd.evidence_note = v.evidenceNote ?? null;
  if (!Object.keys(upd).length) return Response.json({ error: "Tidak ada field yang diubah." }, { status: 400 });
  const { data, error } = await supabase.from("sensus_submissions").update(upd).eq(col, id).select("id, public_id, status").maybeSingle();
  if (error) return sensusError(error);
  if (!data) return Response.json({ error: "Data tidak ditemukan." }, { status: 404 });
  return Response.json(data);
}

async function transition(id: string, to: "submitted" | "withdrawn") {
  try { await requireRole("user"); } catch (e) { return authErrorResponse(e); }
  const col = idColumn(id);
  if (!col) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  const supabase = await untypedClient();
  const { data, error } = await supabase.from("sensus_submissions").update({ status: to }).eq(col, id).select("id, public_id, status").maybeSingle();
  if (error) return sensusError(error);
  if (!data) return Response.json({ error: "Data tidak ditemukan." }, { status: 404 });
  return Response.json(data);
}
export const submitSubmission = (id: string) => transition(id, "submitted");
export const withdrawSubmission = (id: string) => transition(id, "withdrawn");
