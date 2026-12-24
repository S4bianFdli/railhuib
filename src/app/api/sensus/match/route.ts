import type { NextRequest } from "next/server";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { dbError, untypedClient } from "@/lib/railway/resources";
import { SENSUS_MODULES } from "@/lib/sensus/schemas";

/**
 * GET /api/sensus/match?module=locomotive&q=CC 201 77 — kandidat duplikat (login).
 * Deterministik (nomor ternormalisasi, alias, pg_trgm). Hanya saran: tidak pernah menggabungkan otomatis.
 */
export async function GET(request: NextRequest) {
  try { await requireRole("user"); } catch (e) { return authErrorResponse(e); }
  const sp = request.nextUrl.searchParams;
  const mod = sp.get("module") ?? "";
  const q = (sp.get("q") ?? "").trim();
  if (!(SENSUS_MODULES as readonly string[]).includes(mod)) return Response.json({ error: "Modul tidak dikenal." }, { status: 400 });
  if (q.length < 2 || q.length > 120) return Response.json({ error: "Parameter q harus 2–120 karakter." }, { status: 400 });
  const supabase = await untypedClient();
  const { data, error } = await supabase.rpc("sensus_match", { p_module: mod, p_key: q, p_limit: 10 });
  if (error) return dbError(error);
  return Response.json({ data: data ?? [], note: "Saran otomatis; keputusan sama/berbeda ada pada peninjau." });
}
