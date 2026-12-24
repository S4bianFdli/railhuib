import type { NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { untypedClient } from "@/lib/railway/resources";
import { buildPrompt, DEFAULT_MODEL, NIM_URL, parseAiOutput, PROMPT_VERSION } from "@/lib/sensus/ai";
import { SENSUS_MODULES } from "@/lib/sensus/schemas";

export const maxDuration = 30;

const input = z.object({
  module: z.enum(SENSUS_MODULES),
  imageBase64: z.string().min(100).max(700_000).regex(/^[A-Za-z0-9+/=]+$/),
}).strict();

/**
 * POST /api/sensus/ai/extract — usulan isian dari foto (NVIDIA NIM). Kunci hanya di server (NVIDIA_API_KEY).
 * Hasil SELALU usulan yang harus dikonfirmasi pengguna; tidak menulis ke tabel entitas atau status apa pun.
 */
export async function POST(request: NextRequest) {
  let session;
  try { session = await requireRole("user"); } catch (e) { return authErrorResponse(e); }
  const key = process.env.NVIDIA_API_KEY;
  if (!key) return Response.json({ error: "Fitur AI belum dikonfigurasi di server. Isi data secara manual.", code: "ai_unavailable" }, { status: 503 });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "Body harus berupa JSON." }, { status: 400 }); }
  const p = input.safeParse(body);
  if (!p.success) return Response.json({ error: "Input tidak valid (gambar JPEG ≤ ~500 KB, base64)." }, { status: 400 });
  const model = process.env.NVIDIA_NIM_MODEL || DEFAULT_MODEL;
  const inputHash = createHash("sha256").update(p.data.imageBase64).digest("hex");
  const supabase = await untypedClient();

  // Kuota dicek lebih dulu lewat insert catatan 'error' sementara? Tidak: catat setelah panggilan, tetapi cek hitungan dulu.
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { count } = await supabase.from("sensus_ai_runs").select("id", { count: "exact", head: true }).eq("requested_by", session.userId).gte("created_at", since);
  if ((count ?? 0) >= 20 && session.role !== "admin") return Response.json({ error: "Batas 20 pemakaian AI per 24 jam tercapai.", code: "quota" }, { status: 429 });

  const started = Date.now();
  let status: "ok" | "invalid" | "error" = "error";
  let output: unknown = null;
  let proposal = null;
  try {
    const res = await fetch(NIM_URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}`, accept: "application/json" },
      body: JSON.stringify({
        model, temperature: 0, max_tokens: 700,
        messages: [{ role: "user", content: [
          { type: "text", text: buildPrompt(p.data.module) },
          { type: "image_url", image_url: { url: `data:image/jpeg;base64,${p.data.imageBase64}` } },
        ] }],
      }),
      signal: AbortSignal.timeout(25_000),
    });
    if (res.ok) {
      const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      const text = j.choices?.[0]?.message?.content ?? "";
      proposal = parseAiOutput(p.data.module, text);
      status = proposal ? "ok" : "invalid";
      output = proposal ?? { raw: text.slice(0, 2000) };
    } else output = { httpStatus: res.status };
  } catch {
    output = { error: "timeout/jaringan" };
  }
  // Catatan proses (tanpa gambar). Kegagalan mencatat tidak menggagalkan jawaban.
  await supabase.from("sensus_ai_runs").insert({
    module: p.data.module, provider: "nvidia-nim", model, prompt_version: PROMPT_VERSION, input_hash: inputHash,
    output, status, latency_ms: Date.now() - started,
  });
  if (!proposal) return Response.json({ error: "AI tidak dapat membaca foto ini dengan andal. Isi data secara manual.", code: "ai_failed" }, { status: 502 });
  return Response.json({ proposal, model, promptVersion: PROMPT_VERSION, note: "Usulan AI — wajib dikonfirmasi; bukan data resmi." });
}
