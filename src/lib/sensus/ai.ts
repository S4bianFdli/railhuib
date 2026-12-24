import { PAYLOAD, type SensusModule } from "./schemas";

export const PROMPT_VERSION = "sensus-extract-v1";
export const NIM_URL = "https://integrate.api.nvidia.com/v1/chat/completions";
export const DEFAULT_MODEL = "meta/llama-3.2-90b-vision-instruct";
export const CONFIDENCE_MIN = 0.6;

export type AiField = { value: unknown; confidence: number; evidence: string; needsConfirm: boolean };
export type AiProposal = { fields: Record<string, AiField>; unknown: string[]; ambiguities: string[]; rejected: string[] };

/** Prompt ketat: hanya yang terlihat, tidak menebak, keluaran JSON. */
export function buildPrompt(module: SensusModule): string {
  const keys = Object.keys(PAYLOAD[module].shape).join(", ");
  return [
    "Anda asisten ekstraksi data untuk database sarana perkeretaapian Indonesia.",
    "Dari FOTO, tulis HANYA informasi yang benar-benar terbaca/terlihat jelas (mis. nomor sarana di badan, tulisan seri/kelas).",
    "JANGAN menebak, JANGAN mengisi dari pengetahuan umum. Bila tidak terlihat jelas, taruh nama field di 'unknown'.",
    "Bila ada lebih dari satu kemungkinan bacaan, jelaskan di 'ambiguities' dan jangan pilih salah satu.",
    `Field yang boleh dipakai: ${keys}.`,
    'Balas HANYA JSON: {"fields":{"<field>":{"value":<nilai>,"confidence":<0..1>,"evidence":"<apa yang terlihat>"}},"unknown":["<field>"],"ambiguities":["<teks>"]}',
  ].join("\n");
}

function extractJson(text: string): unknown {
  const t = text.trim();
  const m = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = m ? m[1] : t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1);
  return JSON.parse(body);
}

/** Memvalidasi keluaran model. Field di luar skema modul / nilai tak valid DIBUANG (tercatat di rejected); tidak ada nilai yang dikarang. */
export function parseAiOutput(module: SensusModule, text: string): AiProposal | null {
  let raw: unknown;
  try { raw = extractJson(text); } catch { return null; }
  if (!raw || typeof raw !== "object") return null;
  const o = raw as { fields?: Record<string, { value?: unknown; confidence?: unknown; evidence?: unknown }>; unknown?: unknown; ambiguities?: unknown };
  const shape = PAYLOAD[module].shape as Record<string, { safeParse: (v: unknown) => { success: boolean; data?: unknown } }>;
  const out: AiProposal = { fields: {}, unknown: [], ambiguities: [], rejected: [] };
  for (const [k, f] of Object.entries(o.fields ?? {})) {
    if (!shape[k] || !f || typeof f !== "object") { out.rejected.push(k); continue; }
    const conf = typeof f.confidence === "number" ? Math.min(1, Math.max(0, f.confidence)) : 0;
    const r = shape[k].safeParse(f.value);
    if (!r.success) { out.rejected.push(k); continue; }
    out.fields[k] = { value: r.data, confidence: conf, evidence: typeof f.evidence === "string" ? f.evidence.slice(0, 300) : "", needsConfirm: true };
    if (conf < CONFIDENCE_MIN) out.ambiguities.push(`${k}: keyakinan rendah (${conf.toFixed(2)}) — periksa manual`);
  }
  if (Array.isArray(o.unknown)) out.unknown = o.unknown.filter((u): u is string => typeof u === "string" && !!shape[u] && !(u in out.fields)).slice(0, 40);
  if (Array.isArray(o.ambiguities)) out.ambiguities.push(...o.ambiguities.filter((a): a is string => typeof a === "string").map((a) => a.slice(0, 300)).slice(0, 10));
  return out;
}
