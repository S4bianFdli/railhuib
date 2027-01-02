import type { WaCandidate } from "./wa-parse";

export const WA_PROMPT_VERSION = "wa-text-v1";

/** Prompt ketat: hanya yang tertulis di teks; keluaran JSON. */
export function buildWaPrompt(text: string, today: string): string {
  return [
    "Anda asisten ekstraksi data sensus lokomotif perkeretaapian Indonesia dari teks pesan WhatsApp (format bebas, bisa singkatan/typo).",
    "Ambil HANYA yang benar-benar tertulis. JANGAN menebak atau mengisi dari pengetahuan umum. Bila nomor KA atau nomor lokomotif tidak tertulis, lewati barisnya.",
    `Tanggal hari ini (WIB): ${today}. Bila teks memuat tanggal, pakai tanggal itu (format YYYY-MM-DD); bila tidak, pakai tanggal hari ini.`,
    "Nomor lokomotif berbentuk seri + 2 kelompok angka, mis. CC 206 13 29 (juga CC 201 83 48, CC 203 02 03, BB 303 ...). Depo = kode 2–4 huruf setelah nomor (mis. SLO, MN, JAT) bila ada.",
    "Posisi terakhir kereta (mis. baris 'Pcc : Merapat Walikukun') masuk ke 'position' bila ada.",
    'Balas HANYA JSON: {"items":[{"trainNumber":"<digit nomor KA>","unit":"<mis. CC 206 13 29>","depot":"<kode atau null>","observedOn":"YYYY-MM-DD","position":"<teks atau null>","evidence":"<kutipan baris asli>"}]}',
    "--- TEKS ---",
    text,
  ].join("\n");
}

function extractJson(text: string): unknown {
  const t = text.trim();
  const m = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = m ? m[1] : t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1);
  return JSON.parse(body);
}

const UNIT = /^(CC|BB|CD|DH)\s?-?(\d{3})\s?-?(\d{2})\s?-?(\d{2})$/i;
const digits = (s: string) => s.replace(/\D/g, "");

/**
 * Memvalidasi keluaran model. Item dibuang bila format tak valid ATAU nomor KA / nomor unit tidak ditemukan
 * pada teks sumber (mencegah halusinasi). Hasil tetap kandidat yang harus dikonfirmasi admin.
 */
export function parseWaAiOutput(modelText: string, sourceText: string, today: string): { items: WaCandidate[]; rejected: number } | null {
  let raw: unknown;
  try { raw = extractJson(modelText); } catch { return null; }
  const items = (raw as { items?: unknown })?.items;
  if (!Array.isArray(items)) return null;
  const srcDigits = digits(sourceText);
  const srcLines = sourceText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const out: WaCandidate[] = [];
  const seen = new Set<string>();
  let rejected = 0;
  for (const it of items.slice(0, 60)) {
    const o = (it ?? {}) as Record<string, unknown>;
    const train = typeof o.trainNumber === "string" || typeof o.trainNumber === "number" ? String(o.trainNumber).trim() : "";
    const um = typeof o.unit === "string" ? UNIT.exec(o.unit.trim()) : null;
    if (!/^\d{1,4}$/.test(train) || !um) { rejected++; continue; }
    const unit = `${um[1].toUpperCase()} ${um[2]} ${um[3]} ${um[4]}`;
    // nomor unit dan nomor KA harus benar-benar ada di teks sumber
    if (!srcDigits.includes(`${um[2]}${um[3]}${um[4]}`) || !new RegExp(`(^|\\D)${train}(\\D|$)`).test(sourceText)) { rejected++; continue; }
    const d = typeof o.observedOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(o.observedOn) && !Number.isNaN(Date.parse(o.observedOn)) ? o.observedOn : today;
    if (d > today) { rejected++; continue; } // sensus tidak boleh di masa depan
    const depotRaw = typeof o.depot === "string" ? o.depot.trim().toUpperCase() : "";
    const depot = /^[A-Z]{2,4}$/.test(depotRaw) ? depotRaw : null;
    const position = typeof o.position === "string" && o.position.trim() && o.position.trim().toLowerCase() !== "null" ? o.position.trim().slice(0, 120) : null;
    const key = `${train}|${unit}|${d}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const ev = typeof o.evidence === "string" ? o.evidence : "";
    const line = srcLines.find((l) => ev && l.includes(ev.slice(0, 20))) ?? srcLines.find((l) => l.replace(/\s/g, "").includes(`${um[2]}${um[3]}${um[4]}`)) ?? ev;
    out.push({ raw: line.slice(0, 200), trainNumber: train, unit, cls: `${um[1].toUpperCase()} ${um[2]}`, depot, observedOn: d, position });
  }
  return { items: out, rejected };
}
