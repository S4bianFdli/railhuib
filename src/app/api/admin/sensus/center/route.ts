import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { untypedClient } from "@/lib/railway/resources";

type Sub = { id: string; public_id: string; module: string; action: string; payload: Record<string, unknown>; unknown_fields: string[]; status: string; contributor_name: string | null; observed_on: string | null; created_at: string; source_reference: string | null; evidence_note: string | null };
const COLS = "id, public_id, module, action, payload, unknown_fields, status, contributor_name, observed_on, created_at, source_reference, evidence_note";
const nameOf = (p: Record<string, unknown>) => String(p.number ?? p.name ?? p.title ?? "").trim();

/** GET /api/admin/sensus/center — Admin. Antrean turunan + kesehatan pemrosesan. Hanya membaca; aksi memakai endpoint sensus yang sudah ada. */
export async function GET() {
  let role: string;
  try { role = (await requireRole("moderator")).role; } catch (e) { return authErrorResponse(e); }
  const sb = await untypedClient();
  const [subs, dups, jobs, events, counts] = await Promise.all([
    sb.from("sensus_submissions").select(COLS).in("status", ["submitted", "needs_info", "accepted"]).order("created_at", { ascending: true }).limit(300),
    sb.from("sensus_duplicate_candidates").select("submission_id").is("decision", null).limit(500),
    sb.from("inbox_jobs").select("status, created_at, locked_at, attempts, max_attempts, last_error").in("status", ["queued", "dead", "running"]).order("created_at", { ascending: true }).limit(500),
    sb.from("sensus_events").select("id, submission_id, event, from_status, to_status, created_at").order("created_at", { ascending: false }).limit(25),
    sb.from("sensus_submissions").select("status"),
  ]);
  for (const r of [subs, dups, jobs, events, counts]) if (r.error) return Response.json({ error: "Gagal memuat data." }, { status: 500 });

  const dupSet = new Set(((dups.data ?? []) as { submission_id: string }[]).map((d) => d.submission_id));
  const rows = (subs.data ?? []) as unknown as Sub[];
  const now = Date.now();
  type Q = "needs_review" | "needs_identification" | "missing_info" | "duplicates" | "ready" | "needs_info";
  const queues: Record<Q, Sub[]> = { needs_review: [], needs_identification: [], missing_info: [], duplicates: [], ready: [], needs_info: [] };
  for (const r of rows) {
    if (r.status === "accepted") { queues.ready.push(r); continue; }
    if (r.status === "needs_info") { queues.needs_info.push(r); continue; }
    if (dupSet.has(r.id)) queues.duplicates.push(r);
    if (!nameOf(r.payload)) queues.needs_identification.push(r);
    else if (r.unknown_fields.length > 0 || !r.source_reference) queues.missing_info.push(r);
    else queues.needs_review.push(r);
  }

  // foto: satu thumbnail (signed 15 menit) per pengajuan yang tampil
  const shown = [...new Set(Object.values(queues).flat().slice(0, 200).map((r) => r.id))];
  const thumbs = new Map<string, string>();
  if (shown.length) {
    const { data: att } = await sb.from("sensus_attachments").select("submission_id, thumb_path, storage_path").in("submission_id", shown).order("created_at").limit(600);
    const first = new Map<string, string>();
    for (const a of (att ?? []) as { submission_id: string; thumb_path: string | null; storage_path: string }[]) if (!first.has(a.submission_id)) first.set(a.submission_id, a.thumb_path ?? a.storage_path);
    const paths = [...first.values()];
    if (paths.length) {
      const { data: signed } = await sb.storage.from("sensus-photos").createSignedUrls(paths, 900);
      const byPath = new Map((signed ?? []).filter((s) => s.path && s.signedUrl).map((s) => [s.path as string, s.signedUrl as string]));
      for (const [sid, p] of first) { const u = byPath.get(p); if (u) thumbs.set(sid, u); }
    }
  }

  const shape = (r: Sub) => ({ id: r.id, publicId: r.public_id, module: r.module, action: r.action, name: nameOf(r.payload) || null, contributor: r.contributor_name, status: r.status, ageH: Math.round((now - Date.parse(r.created_at)) / 3_600_000), photo: thumbs.get(r.id) ?? null, unknown: r.unknown_fields, dup: dupSet.has(r.id) });
  const out = Object.fromEntries(Object.entries(queues).map(([k, v]) => [k, v.map(shape)]));

  const js = (jobs.data ?? []) as { status: string; created_at: string; locked_at: string | null; attempts: number; max_attempts: number; last_error: string | null }[];
  const pend = js.filter((j) => j.status === "queued");
  const failed = js.filter((j) => j.status === "dead");
  const stuck = js.filter((j) => j.status === "running" && j.locked_at && now - Date.parse(j.locked_at) > 15 * 60_000);
  const statusCount: Record<string, number> = {};
  for (const r of (counts.data ?? []) as { status: string }[]) statusCount[r.status] = (statusCount[r.status] ?? 0) + 1;

  // laporan 24 jam terakhir (hanya hitungan)
  const since = new Date(now - 24 * 3_600_000).toISOString();
  const cnt = async (table: string, col: string, extra?: (q: any) => any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    let q = sb.from(table).select("id", { count: "exact", head: true }).gte(col, since);
    if (extra) q = extra(q);
    const { count } = await q;
    return count ?? 0;
  };
  const [rNew, rAcc, rRej, rInfo, rPhoto, rKlb] = await Promise.all([
    cnt("sensus_submissions", "created_at"),
    cnt("sensus_events", "created_at", (q) => q.eq("to_status", "accepted")),
    cnt("sensus_events", "created_at", (q) => q.eq("to_status", "rejected")),
    cnt("sensus_events", "created_at", (q) => q.eq("to_status", "needs_info")),
    cnt("gallery_photos", "created_at"),
    cnt("klb_drafts", "created_at"),
  ]);

  return Response.json({
    role,
    report: { sinceHours: 24, newSubmissions: rNew, accepted: rAcc, rejected: rRej, needsInfo: rInfo, galleryPhotos: rPhoto, klbDrafts: rKlb },
    queues: out,
    totals: { ...statusCount },
    health: role !== "admin" ? null : {
      jobsPending: pend.length, jobsFailed: failed.length, jobsStuck: stuck.length,
      oldestPendingMin: pend.length ? Math.round((now - Date.parse(pend[0].created_at)) / 60_000) : null,
      lastErrors: failed.slice(-3).map((j) => (j.last_error ?? "").slice(0, 160)),
    },
    history: events.data ?? [],
  });
}
