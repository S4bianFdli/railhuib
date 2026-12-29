/**
 * Pengurai pengumuman KLB (kereta luar biasa) dari teks WhatsApp -> perjalanan format "railhub-gapeka/1".
 * Hanya mengekstrak yang tertulis. "Ls" = langsung (melintas, tidak berhenti). Hasil dipratinjau admin; tidak otomatis aktif.
 */
export type KlbStop = { station: string; arrive?: string; depart?: string; note?: string; pass: boolean };
export type KlbParsed = {
  purpose: string | null; validFrom: string | null; validUntil: string | null;
  trainNumber: string; orderRef: string | null; kind: string; origin: string; destination: string;
  stops: KlbStop[]; formation: string | null; warnings: string[];
};

const MONTHS: Record<string, number> = { januari: 1, februari: 2, maret: 3, april: 4, mei: 5, juni: 6, juli: 7, agustus: 8, september: 9, oktober: 10, november: 11, desember: 12 };
const clean = (l: string) => l.replace(/[*_~]/g, "").replace(/\u00a0/g, " ").trim();
const pad = (n: number) => String(n).padStart(2, "0");
const isoDate = (d: number, m: number, y: number) => `${y}-${pad(m)}-${pad(d)}`;

function parseDates(line: string): { from: string; until: string } | null {
  const re = /(\d{1,2})\s+([A-Za-z]+)(?:\s+(\d{4}))?/g;
  const found: { d: number; m: number; y: number | null }[] = [];
  for (const m of line.matchAll(re)) { const mo = MONTHS[m[2].toLowerCase()]; if (mo) found.push({ d: Number(m[1]), m: mo, y: m[3] ? Number(m[3]) : null }); }
  if (!found.length) return null;
  const year = found.find((f) => f.y)?.y;
  if (!year) return null;
  const a = found[0], b = found[found.length - 1];
  return { from: isoDate(a.d, a.m, a.y ?? year), until: isoDate(b.d, b.m, b.y ?? year) };
}

export function parseKlb(text: string): KlbParsed | null {
  const lines = text.split(/\r?\n/).map(clean).filter(Boolean);
  const warnings: string[] = [];
  let purpose: string | null = null, from: string | null = null, until: string | null = null;
  let head: RegExpExecArray | null = null, headIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const h = /^(?:([A-Z]\d*)\/)?(\d{3,6}[A-Z]?)\s+KLB\s+(.+?)\s+([A-Z]{1,4})\s*-\s*([A-Z]{1,4})\s*$/.exec(lines[i]);
    if (h) { head = h; headIdx = i; break; }
  }
  if (!head) return null;
  for (let i = 0; i < headIdx; i++) {
    const d = parseDates(lines[i]);
    if (d && /\b(s\.?d\.?|sampai|hari|senin|selasa|rabu|kamis|jumat|jum'at|sabtu|minggu)\b/i.test(lines[i])) { from = d.from; until = d.until; }
    else if (!purpose && !/^#/.test(lines[i])) purpose = lines[i];
  }
  if (!from) warnings.push("Tanggal berlaku tidak terbaca (butuh tahun, mis. “19 Desember s.d 31 Desember 2026”).");

  const stops: KlbStop[] = [];
  let formation: string | null = null, prevS = -1, dayAdd = 0;
  for (const l of lines.slice(headIdx + 1)) {
    const f = /^rangkaian\s*:\s*(.+)$/i.exec(l);
    if (f) { formation = f[1].trim(); continue; }
    const m = /^([A-Z]{1,4})\s+(?:(Ls|Lsg|Langsung)\s+)?(\d{1,2})[.:](\d{2})(?:\s+(.*))?$/i.exec(l);
    if (!m) continue;
    let s = Number(m[3]) * 3600 + Number(m[4]) * 60;
    if (s + dayAdd * 86400 < prevS) dayAdd++;
    s += dayAdd * 86400;
    prevS = s;
    const hh = pad(Math.floor((s % 86400) / 3600)), mm = pad(Math.floor((s % 3600) / 60));
    const t = `${hh}:${mm}${s >= 86400 ? "+1" : ""}`;
    stops.push({ station: m[1].toUpperCase(), arrive: t, depart: t, note: m[5]?.trim() || undefined, pass: !!m[2] });
  }
  if (stops.length < 2) { warnings.push("Kurang dari 2 stasiun terbaca."); }
  if (stops.length) { delete stops[0].arrive; delete stops[stops.length - 1].depart; }
  if (stops[0] && stops[0].station !== head[4]) warnings.push(`Stasiun awal (${stops[0].station}) ≠ judul (${head[4]}).`);
  if (stops.length && stops[stops.length - 1].station !== head[5]) warnings.push(`Stasiun akhir (${stops[stops.length - 1].station}) ≠ judul (${head[5]}).`);
  return { purpose, validFrom: from, validUntil: until, trainNumber: head[2], orderRef: head[1] ? `${head[1]}/${head[2]}` : null, kind: head[3].trim(), origin: head[4], destination: head[5], stops, formation, warnings };
}

/** Dokumen "railhub-gapeka/1" (mode partial) dari satu KLB. */
export type Dow = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
const DOW_ID: Record<string, Dow> = { senin: "mon", selasa: "tue", rabu: "wed", kamis: "thu", jumat: "fri", "jum'at": "fri", sabtu: "sat", minggu: "sun" };
/** Hari berjalan HANYA bila teks menyebut eksplisit ("setiap/tiap/hanya hari Senin, Kamis"). Rentang "Sabtu … s.d Kamis …" adalah tanggal berlaku, bukan hari berjalan. */
export function detectDays(text: string): Dow[] | null {
  const m = /\b(?:setiap|tiap|hanya)\s+(?:hari\s+)?((?:senin|selasa|rabu|kamis|jum'?at|sabtu|minggu)(?:\s*(?:,|dan|&|\/)\s*(?:senin|selasa|rabu|kamis|jum'?at|sabtu|minggu))*)/i.exec(text);
  if (!m) return null;
  const out = [...m[1].toLowerCase().matchAll(/senin|selasa|rabu|kamis|jum'?at|sabtu|minggu/g)].map((x) => DOW_ID[x[0].replace("jumat", "jumat")]);
  return [...new Set(out)];
}

export function klbToInterchange(k: KlbParsed, versionName: string, days: Dow[]) {
  const notes = [k.purpose, k.formation ? `Rangkaian: ${k.formation}` : null, ...k.stops.filter((s) => s.note).map((s) => `${s.station}: ${s.note}`)].filter(Boolean).join(" | ").slice(0, 3900);
  return {
    format: "railhub-gapeka/1" as const,
    version: { name: versionName.slice(0, 120), mode: "partial" as const, effectiveFrom: k.validFrom!, effectiveUntil: k.validUntil ?? undefined, notes: notes || undefined },
    coverage: [{ type: "category" as const, value: "KLB", required: true }],
    trips: [{
      trainNumber: k.trainNumber.slice(0, 20),
      trainName: `KLB ${k.kind}${k.formation ? ` (${k.formation})` : ""}`.slice(0, 120),
      serviceType: `KLB ${k.kind}`.slice(0, 80),
      category: "KLB",
      days,
      validFrom: k.validFrom ?? undefined,
      validUntil: k.validUntil ?? undefined,
      sourceRef: `${k.orderRef ?? k.trainNumber} · WhatsApp DJKA`.slice(0, 300),
      stops: k.stops.map((s) => ({ station: `code:${s.station}`, ...(s.arrive ? { arrive: s.arrive } : {}), ...(s.depart ? { depart: s.depart } : {}) })),
    }],
  };
}
