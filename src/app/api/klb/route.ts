import type { NextRequest } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { createClient } from "@/lib/supabase/server";
import { parseKlb } from "@/lib/klb/parse";
import { resolveDraftStations } from "@/lib/klb/stations";

const body = z.object({ text: z.string().trim().min(10).max(20000), channel: z.string().trim().min(1).max(40).default("manual") }).strict();

/** POST /api/klb — kontributor ke atas. Pesan dibaca ULANG di server (klien tidak dipercaya); hasil selalu draf "needs_review". */
export async function POST(request: NextRequest) {
  let s;
  try { s = await requireRole("contributor"); } catch (err) { return authErrorResponse(err); }
  const p = body.safeParse(await request.json().catch(() => null));
  if (!p.success) return Response.json({ error: "Pesan tidak valid (10–20.000 karakter)." }, { status: 400 });
  const draft = parseKlb(p.data.text);
  if (!draft.trainNumber || draft.stops.length < 2) return Response.json({ error: "Pesan belum terbaca sebagai KLB (nomor KP atau minimal 2 stasiun tidak ditemukan).", warnings: draft.warnings }, { status: 422 });
  const supabase = await createClient();
  const stops = await resolveDraftStations(supabase as never, draft);
  const { data, error } = await supabase.from("klb_drafts" as never).insert({
    source_channel: p.data.channel, raw_text: p.data.text, parsed: { ...draft, resolved: stops }, warnings: draft.warnings,
    status: "needs_review", run_date: draft.runDate, train_number: draft.trainNumber, submitted_by: s.userId,
  } as never).select("id").single();
  if (error) return Response.json({ error: "Gagal menyimpan." }, { status: 500 });
  return Response.json({ ok: true, id: (data as { id: string }).id, warnings: draft.warnings });
}
