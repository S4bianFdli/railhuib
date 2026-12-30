import type { NextRequest } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { gapekaDbError } from "@/lib/gapeka/db-error";
import { createClient } from "@/lib/supabase/server";

const body = z.object({
  train_number: z.string().trim().regex(/^[A-Za-z0-9\-\/]{1,12}$/),
  service_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  kind: z.enum(["delayed", "early", "cancelled"]),
  minutes: z.number().int().min(0).max(720).default(0),
  note: z.string().trim().max(300).optional(),
}).refine((v) => (v.kind === "cancelled" ? v.minutes === 0 : v.minutes > 0), { message: "Menit wajib > 0 untuk terlambat/lebih awal, dan 0 untuk batal." });

/** POST /api/admin/trip-status — Admin. Upsert status KA per tanggal. Izin ditegakkan juga oleh RLS. */
export async function POST(request: NextRequest) {
  try { await requireRole("moderator"); } catch (err) { return authErrorResponse(err); }
  const p = body.safeParse(await request.json().catch(() => null));
  if (!p.success) return Response.json({ error: p.error.issues[0]?.message ?? "Data tidak valid." }, { status: 400 });
  const supabase = await createClient();
  const { error } = await supabase.from("trip_status_overrides" as never).upsert({ ...p.data, note: p.data.note ?? null } as never, { onConflict: "train_number,service_date" });
  if (error) return gapekaDbError(error);
  return Response.json({ ok: true });
}

/** DELETE /api/admin/trip-status?train=&date= — Admin. Hapus status (kembali normal). */
export async function DELETE(request: NextRequest) {
  try { await requireRole("moderator"); } catch (err) { return authErrorResponse(err); }
  const train = request.nextUrl.searchParams.get("train") ?? "", date = request.nextUrl.searchParams.get("date") ?? "";
  if (!/^[A-Za-z0-9\-\/]{1,12}$/.test(train) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ error: "Parameter tidak valid." }, { status: 400 });
  const supabase = await createClient();
  const { error } = await supabase.from("trip_status_overrides" as never).delete().eq("train_number", train).eq("service_date", date);
  if (error) return gapekaDbError(error);
  return Response.json({ ok: true });
}
