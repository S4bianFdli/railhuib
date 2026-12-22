import type { NextRequest } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { gapekaClient, gapekaDbError } from "@/lib/gapeka/api";

const body = z.object({
  name: z.string().min(3).max(200),
  fileName: z.string().max(300).optional(),
  url: z.string().max(500).optional(),
  license: z.string().max(200).default("ODbL 1.0"),
  attribution: z.string().max(500).default("© OpenStreetMap contributors"),
});

/** POST: membuat (atau memakai ulang menurut nama) sumber data + batch impor. Atribusi OSM wajib tersimpan. Khusus Admin. */
export async function POST(request: NextRequest) {
  try { await requireRole("admin"); } catch (e) { return authErrorResponse(e); }
  const p = body.safeParse(await request.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Body tidak valid." }, { status: 400 });
  const sb = await gapekaClient();
  const found = await sb.from("geographic_data_sources").select("id").eq("name", p.data.name).maybeSingle();
  if (found.error) return gapekaDbError(found.error);
  let src = found.data;
  if (!src) {
    const ins = await sb.from("geographic_data_sources").insert({ name: p.data.name, url: p.data.url ?? null, license: p.data.license, attribution: p.data.attribution }).select("id").single();
    if (ins.error) return gapekaDbError(ins.error);
    src = ins.data;
  }
  const b = await sb.from("geographic_import_batches").insert({ source_id: src.id, status: "processing", file_name: p.data.fileName ?? null }).select("id").single();
  if (b.error) return gapekaDbError(b.error);
  return Response.json({ source: src.id, batch: b.data.id });
}
