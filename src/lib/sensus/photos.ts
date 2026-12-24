import type { NextRequest } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { UUID_RE } from "@/lib/geo/stations";
import { dbError, untypedClient } from "@/lib/railway/resources";

const BUCKET = "sensus-photos";
const SIGN_SECONDS = 3600;

const registerInput = z.object({
  path: z.string().min(10).max(300),
  thumbPath: z.string().min(10).max(300).optional(),
  mime: z.enum(["image/jpeg", "image/webp", "image/png"]),
  bytes: z.number().int().min(1).max(3_145_728),
  width: z.number().int().min(1).max(8000).optional(),
  height: z.number().int().min(1).max(8000).optional(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  photographer: z.string().trim().max(80).optional(),
  rights: z.enum(["own", "licensed", "permission", "unknown"]).default("unknown"),
}).strict();

function photoError(error: { code?: string; message?: string }): Response {
  if (error.code === "54000") return Response.json({ error: error.message ?? "Batas foto tercapai.", code: "quota" }, { status: 429 });
  if (error.code === "22023") return Response.json({ error: error.message ?? "Tidak dapat diproses." }, { status: 409 });
  if (error.code === "23505") return Response.json({ error: "Foto yang sama sudah dilampirkan pada pengajuan ini." }, { status: 409 });
  if (error.code === "23514") return Response.json({ error: "Berkas melanggar batas (tipe/ukuran)." }, { status: 400 });
  if (error.code === "42501") return Response.json({ error: "Akses ditolak." }, { status: 403 });
  return dbError(error);
}

/** Mendaftarkan foto yang SUDAH diunggah klien ke Storage (server memeriksa objek benar-benar ada di folder pemilik). */
export async function registerPhoto(request: NextRequest, submissionId: string) {
  let session;
  try { session = await requireRole("user"); } catch (e) { return authErrorResponse(e); }
  if (!UUID_RE.test(submissionId)) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "Body harus berupa JSON." }, { status: 400 }); }
  const p = registerInput.safeParse(body);
  if (!p.success) return Response.json({ error: "Input tidak valid.", issues: p.error.issues.map((i) => ({ path: i.path, message: i.message })) }, { status: 400 });
  const prefix = `${session.userId}/${submissionId}/`;
  if (!p.data.path.startsWith(prefix) || (p.data.thumbPath && !p.data.thumbPath.startsWith(prefix))) {
    return Response.json({ error: "Path tidak sesuai pemilik/pengajuan." }, { status: 400 });
  }
  const supabase = await untypedClient();
  for (const path of [p.data.path, p.data.thumbPath].filter(Boolean) as string[]) {
    const name = path.slice(prefix.length);
    const { data, error } = await supabase.storage.from(BUCKET).list(`${session.userId}/${submissionId}`, { search: name, limit: 5 });
    if (error || !data?.some((o) => o.name === name)) return Response.json({ error: "Berkas belum ditemukan di penyimpanan." }, { status: 400 });
  }
  const { data, error } = await supabase.from("sensus_attachments").insert({
    submission_id: submissionId, uploaded_by: session.userId, storage_path: p.data.path, thumb_path: p.data.thumbPath ?? null,
    mime: p.data.mime, bytes: p.data.bytes, width: p.data.width ?? null, height: p.data.height ?? null, sha256: p.data.sha256,
    photographer: p.data.photographer ?? null, rights: p.data.rights,
  }).select("id, visible").single();
  if (error) return photoError(error);
  return Response.json(data, { status: 201 });
}

/** Daftar foto + signed URL (1 jam). Publik hanya melihat yang visible; pemilik/Admin melihat semuanya (RLS). */
export async function listPhotos(submissionId: string) {
  if (!UUID_RE.test(submissionId)) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  const supabase = await untypedClient();
  const { data, error } = await supabase.from("sensus_attachments").select("id, mime, width, height, photographer, rights, visible, storage_path, thumb_path").eq("submission_id", submissionId).order("created_at");
  if (error) return photoError(error);
  const rows = (data ?? []) as unknown as Record<string, unknown>[];
  const out = [];
  for (const r of rows) {
    const sign = async (path: unknown) => {
      if (typeof path !== "string") return null;
      const s = await supabase.storage.from(BUCKET).createSignedUrl(path, SIGN_SECONDS);
      return s.data?.signedUrl ?? null;
    };
    const { storage_path, thumb_path, ...rest } = r;
    out.push({ ...rest, url: await sign(storage_path), thumbUrl: await sign(thumb_path ?? storage_path) });
  }
  return Response.json({ data: out, expiresInSeconds: SIGN_SECONDS });
}

/** Admin: tampilkan/sembunyikan foto (hanya untuk pengajuan diterima — dijaga trigger). */
export async function setPhotoVisible(request: NextRequest, aid: string) {
  try { await requireRole("admin"); } catch (e) { return authErrorResponse(e); }
  if (!UUID_RE.test(aid)) return Response.json({ error: "ID tidak valid." }, { status: 400 });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "Body harus berupa JSON." }, { status: 400 }); }
  const p = z.object({ visible: z.boolean() }).strict().safeParse(body);
  if (!p.success) return Response.json({ error: "Input tidak valid." }, { status: 400 });
  const supabase = await untypedClient();
  const { data, error } = await supabase.from("sensus_attachments").update({ visible: p.data.visible }).eq("id", aid).select("id, visible").maybeSingle();
  if (error) return photoError(error);
  if (!data) return Response.json({ error: "Foto tidak ditemukan." }, { status: 404 });
  return Response.json(data);
}
