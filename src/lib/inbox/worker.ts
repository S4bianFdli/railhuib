import type { SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { buildPrompt, buildUserText, DEFAULT_MODEL, MAX_INLINE_IMAGE_CHARS, NIM_URL, parseExtraction, PROMPT_VERSION, scanBytes } from "./extract";

const BUCKET = "inbox-files";
type Job = { id: string; item_id: string; attachment_id: string | null; kind: "scan_attachment" | "extract"; attempts: number; max_attempts: number };
type Item = { id: string; title: string; body: string | null; external_url: string | null; category: string; status: string };
type Att = { id: string; storage_path: string; mime: string; sha256: string; scan_status: string };

export type RunSummary = { claimed: number; done: number; retried: number; dead: number; deferred: number };

async function download(sb: SupabaseClient, path: string): Promise<Uint8Array> {
  const { data, error } = await sb.storage.from(BUCKET).download(path);
  if (error || !data) throw new Error(`unduh gagal: ${error?.message ?? "kosong"}`);
  return new Uint8Array(await data.arrayBuffer());
}

async function scanJob(sb: SupabaseClient, job: Job) {
  if (!job.attachment_id) throw new Error("job scan tanpa lampiran");
  const { data: att } = await sb.from("inbox_attachments").select("id, storage_path, mime, sha256").eq("id", job.attachment_id).maybeSingle();
  if (!att) return; // lampiran sudah dihapus: tidak ada yang diperiksa
  const a = att as Att;
  const r = scanBytes(a.mime, await download(sb, a.storage_path), a.sha256);
  const { error } = await sb.from("inbox_attachments").update({ scan_status: r.ok ? "ok" : "rejected" }).eq("id", a.id);
  if (error) throw new Error(error.message);
}

async function shrinkForNim(bytes: Uint8Array): Promise<string | null> {
  for (const [edge, q] of [[1024, 70], [768, 60], [512, 55]] as const) {
    const out = await sharp(bytes).rotate().resize({ width: edge, height: edge, fit: "inside", withoutEnlargement: true }).jpeg({ quality: q }).toBuffer();
    const b64 = out.toString("base64");
    if (b64.length <= MAX_INLINE_IMAGE_CHARS) return `data:image/jpeg;base64,${b64}`;
  }
  return null;
}

async function pdfText(bytes: Uint8Array): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(pdf, { mergePages: true });
  return (Array.isArray(text) ? text.join("\n") : text).trim();
}

async function callNim(content: unknown[]): Promise<string> {
  const res = await fetch(NIM_URL, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${process.env.NVIDIA_API_KEY}` },
    body: JSON.stringify({ model: process.env.NVIDIA_NIM_MODEL || DEFAULT_MODEL, temperature: 0, max_tokens: 900, messages: [{ role: "system", content: buildPrompt() }, { role: "user", content }] }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) throw new Error(`NIM ${res.status}`); // 429/5xx/4xx: dicoba ulang dengan backoff sampai batas, lalu manusia meninjau
  const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  return j.choices?.[0]?.message?.content ?? "";
}

async function toReview(sb: SupabaseClient, itemId: string) {
  await sb.from("inbox_items").update({ status: "needs_review" }).eq("id", itemId).in("status", ["received", "processing"]);
}

async function extractJob(sb: SupabaseClient, job: Job): Promise<"done" | "defer"> {
  const { data: it } = await sb.from("inbox_items").select("id, title, body, external_url, category, status").eq("id", job.item_id).maybeSingle();
  if (!it) return "done";
  const item = it as Item;
  if (!["received", "processing"].includes(item.status)) return "done";
  const { count: pending } = await sb.from("inbox_jobs").select("id", { count: "exact", head: true }).eq("item_id", item.id).eq("kind", "scan_attachment").in("status", ["queued", "running"]);
  if ((pending ?? 0) > 0) return "defer";
  if (item.status === "received") await sb.from("inbox_items").update({ status: "processing" }).eq("id", item.id).eq("status", "received");

  const save = async (status: "ok" | "error" | "manual_needed", output: object, note: string | null, model: string | null) => {
    const { error } = await sb.from("inbox_extractions").upsert({ job_id: job.id, item_id: item.id, prompt_version: PROMPT_VERSION, status, output, note, model }, { onConflict: "job_id" });
    if (error) throw new Error(error.message);
  };

  const { data: atts } = await sb.from("inbox_attachments").select("id, storage_path, mime, sha256, scan_status").eq("item_id", item.id).eq("scan_status", "ok").order("created_at");
  const list = (atts ?? []) as Att[];
  const notes: string[] = [];
  const content: unknown[] = [];
  let pdf = "";
  for (const a of list.filter((x) => x.mime.startsWith("image/")).slice(0, 3)) {
    const url = await shrinkForNim(await download(sb, a.storage_path));
    if (url) content.push({ type: "image_url", image_url: { url } }); else notes.push("Satu gambar terlalu besar untuk diproses AI — periksa manual.");
  }
  for (const a of list.filter((x) => x.mime === "application/pdf").slice(0, 2)) {
    const t = await pdfText(await download(sb, a.storage_path)).catch(() => "");
    if (t.length > 20) pdf += t + "\n"; else notes.push("PDF tanpa lapisan teks (kemungkinan pindaian) — perlu input manual; OCR PDF belum didukung.");
  }

  if (!process.env.NVIDIA_API_KEY) {
    await save("manual_needed", {}, "Ekstraksi AI belum dikonfigurasi (NVIDIA_API_KEY). Tinjau manual.", null);
    await toReview(sb, item.id);
    return "done";
  }
  content.unshift({ type: "text", text: buildUserText(item, pdf || undefined) });
  const model = process.env.NVIDIA_NIM_MODEL || DEFAULT_MODEL;
  const out = parseExtraction(await callNim(content));
  if (!out) await save("error", {}, ["Keluaran model tidak sesuai skema; tidak dipakai.", ...notes].join(" ").slice(0, 500), model);
  else await save("ok", out, notes.join(" ").slice(0, 500) || null, model);
  await toReview(sb, item.id);
  return "done";
}

/** Memproses satu batch job. Idempoten: job di-klaim atomik (skip locked), hasil di-upsert per job. */
export async function runJobs(sb: SupabaseClient, opts: { limit?: number; deadlineMs?: number } = {}): Promise<RunSummary> {
  const deadline = Date.now() + (opts.deadlineMs ?? 45_000);
  const sum: RunSummary = { claimed: 0, done: 0, retried: 0, dead: 0, deferred: 0 };
  const { data, error } = await sb.rpc("inbox_jobs_claim", { p_limit: opts.limit ?? 5 });
  if (error) throw new Error(error.message);
  const jobs = (data ?? []) as Job[];
  sum.claimed = jobs.length;
  for (const job of jobs) {
    if (Date.now() > deadline) { await sb.rpc("inbox_job_finish", { p_job: job.id, p_ok: false, p_error: "tenggat batch", p_defer_seconds: 30 }); sum.deferred++; continue; }
    try {
      let r: "done" | "defer" = "done";
      if (job.kind === "scan_attachment") await scanJob(sb, job); else r = await extractJob(sb, job);
      if (r === "defer") { await sb.rpc("inbox_job_finish", { p_job: job.id, p_ok: false, p_error: "menunggu pemeriksaan lampiran", p_defer_seconds: 30 }); sum.deferred++; }
      else { await sb.rpc("inbox_job_finish", { p_job: job.id, p_ok: true }); sum.done++; }
    } catch (e) {
      const { data: fin } = await sb.rpc("inbox_job_finish", { p_job: job.id, p_ok: false, p_error: e instanceof Error ? e.message : "galat" });
      if (fin === "dead") sum.dead++; else sum.retried++;
    }
  }
  return sum;
}
