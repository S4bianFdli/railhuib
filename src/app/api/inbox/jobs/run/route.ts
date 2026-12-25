import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { serviceClient } from "@/lib/inbox/service-client";
import { runJobs } from "@/lib/inbox/worker";

export const maxDuration = 60;

function secretOk(given: string | null): boolean {
  const want = process.env.INBOX_JOB_SECRET;
  if (!want || want.length < 32 || !given) return false;
  const a = Buffer.from(given), b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** POST /api/inbox/jobs/run — dipanggil pg_cron/pg_net dengan header x-job-secret. Bukan untuk pengguna. */
export async function POST(request: NextRequest) {
  if (!process.env.INBOX_JOB_SECRET || process.env.INBOX_JOB_SECRET.length < 32) return Response.json({ error: "Pekerja latar belum dikonfigurasi." }, { status: 503 });
  if (!secretOk(request.headers.get("x-job-secret"))) return Response.json({ error: "Tidak diizinkan." }, { status: 401 });
  const sb = serviceClient();
  if (!sb) return Response.json({ error: "Pekerja latar belum dikonfigurasi." }, { status: 503 });
  try {
    return Response.json(await runJobs(sb, { limit: 5, deadlineMs: 45_000 }));
  } catch {
    return Response.json({ error: "Terjadi kesalahan pada server." }, { status: 500 });
  }
}
