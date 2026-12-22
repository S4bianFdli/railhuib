import type { NextRequest } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { gapekaClient, gapekaDbError } from "@/lib/gapeka/api";

const q = z.object({ source: z.uuid(), batch: z.uuid().optional() });

/** GET: progres impor (potongan selesai/gagal) + ringkasan staging per kelompok/validasi/routing. Khusus Admin. */
export async function GET(request: NextRequest) {
  try { await requireRole("admin"); } catch (e) { return authErrorResponse(e); }
  const p = q.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!p.success) return Response.json({ error: "Parameter source (uuid) wajib." }, { status: 400 });
  const sb = await gapekaClient();
  const chunks = p.data.batch
    ? await sb.from("railway_track_import_chunks").select("chunk_no,status,received,inserted,updated,unchanged,rejected,error").eq("batch_id", p.data.batch).order("chunk_no")
    : { data: [], error: null };
  if (chunks.error) return gapekaDbError(chunks.error);
  const rows = await sb.rpc("track_staging_summary", { p_source: p.data.source });
  if (rows.error) return gapekaDbError(rows.error);
  return Response.json({ chunks: chunks.data, summary: rows.data });
}
