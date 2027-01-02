import type { NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { z } from "zod";
import { authErrorResponse, requireRole } from "@/lib/auth/rbac";
import { untypedClient } from "@/lib/railway/resources";
import { DEFAULT_MODEL, NIM_URL } from "@/lib/sensus/ai";
import { buildWaPrompt, parseWaAiOutput, WA_PROMPT_VERSION } from "@/lib/wa-ai";

export const maxDuration = 45;

const input = z.object({ text: z.string().min(5).max(6000) }).strict();

/**
 * POST /api/admin/wa/ai-extract — ekstraksi KANDIDAT sensus dari teks WhatsApp tempelan (NVIDIA NIM).
 * Khusus Admin. Tidak menulis ke tabel sensus; hasil harus ditinjau & disimpan admin. Kunci hanya di server.
 */
export async function POST(request: NextRequest) {
  let session;
  try { session = await requireRole("admin"); } catch (e) { return authErrorResponse(e); }
  const key = process.env.NVIDIA_API_KEY;
  if (!key) return Response.json({ error: "AI belum dikonfigurasi di server. Pakai ekstraksi biasa.", code: "ai_unavailable" }, { status: 503 });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "Body harus JSON." }, { status: 400 }); }
  const p = input.safeParse(body);
  if (!p.success) return Response.json({ error: "Teks 5–6000 karakter." }, { status: 400 });
  const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  const model = process.env.NVIDIA_NIM_TEXT_MODEL || process.env.NVIDIA_NIM_MODEL || DEFAULT_MODEL;
  const supabase = await untypedClient();
  const started = Date.now();
  let status: "ok" | "invalid" | "error" = "error";
  let output: unknown = null;
  let result: ReturnType<typeof parseWaAiOutput> = null;
  try {
    const res = await fetch(NIM_URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}`, accept: "application/json" },
      body: JSON.stringify({ model, temperature: 0, max_tokens: 1500, messages: [{ role: "user", content: buildWaPrompt(p.data.text, today) }] }),
      signal: AbortSignal.timeout(40_000),
    });
    if (res.ok) {
      const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      const text = j.choices?.[0]?.message?.content ?? "";
      result = parseWaAiOutput(text, p.data.text, today);
      status = result ? "ok" : "invalid";
      output = result ? { count: result.items.length, rejected: result.rejected } : { raw: text.slice(0, 2000) };
    } else output = { httpStatus: res.status };
  } catch { output = { error: "timeout/jaringan" }; }
  await supabase.from("sensus_ai_runs").insert({
    module: "locomotive", provider: "nvidia-nim", model, prompt_version: WA_PROMPT_VERSION,
    input_hash: createHash("sha256").update(p.data.text).digest("hex"), output, status, latency_ms: Date.now() - started,
  });
  void session;
  if (!result) return Response.json({ error: "AI gagal membaca teks ini. Pakai ekstraksi biasa.", code: "ai_failed" }, { status: 502 });
  return Response.json({ items: result.items, rejected: result.rejected, model, note: "Kandidat AI — tinjau sebelum disimpan; bukan data resmi." });
}
