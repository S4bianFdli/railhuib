/**
 * Parser KLB v1 — mengubah pesan teks (gaya grup WhatsApp/Telegram) menjadi DRAF terstruktur.
 * Murni (tanpa jaringan/AI). Hasil selalu draf: tidak pernah terbit otomatis; semua keraguan masuk `warnings`.
 * Format yang dikenal (dari contoh nyata pengguna):
 *  - "Pengaturan Perjalanan KLB …" + `KP/10004 (GMR - YK)` + tanggal + "KODE jam[ - jam]" + "Sarana : 1Lok - 3T1 …"
 *  - "KP/10306 Kirim Rangkaian LPN - SBI" + "KODE [Ls] jam [jam]" + "Rangkaian : …"
 */
export type KlbStop = { code: string; arrive: string | null; depart: string | null; pass: boolean; meets: { symbol: string; train: string }[]; note: string | null; dayOffset: number };
export type KlbDraft = {
  kind: "klb" | "kirim_rangkaian";
  trainNumber: string | null;
  title: string | null;
  origin: string | null;
  destination: string | null;
  runDate: string | null; // YYYY-MM-DD
  stops: KlbStop[];
  composition: { raw: string; parts: { count: number; code: string }[] | null };
  warnings: string[];
};

const MONTHS: Record<string, number> = { januari: 1, februari: 2, maret: 3, april: 4, mei: 5, juni: 6, juli: 7, agustus: 8, september: 9, oktober: 10, november: 11, desember: 12 };
const DAYS = ["minggu", "senin", "selasa", "rabu", "kamis", "jumat", "sabtu"];
const T = String.raw`(\d{1,2})[.:](\d{2})`;
const STOP_RE = new RegExp(String.raw`^([A-Z]{1,5})\s*:?\s+(Ls\s+)?${T}(?:\s*[-–]?\s+${T}|\s*[-–]\s*${T})?\s*(.*)$`);

const hhmm = (h: string, m: string) => `${h.padStart(2, "0")}:${m}`;

export function parseKlb(input: string): KlbDraft {
  const warnings: string[] = [];
  const text = input.replace(/[*`_]/g, "").replace(/\r/g, "");
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);

  const kind: KlbDraft["kind"] = /kirim\s+rangkaian/i.test(text) ? "kirim_rangkaian" : "klb";
  const kp = /KP\s*\/\s*(\d+)/i.exec(text);
  if (!kp) warnings.push("Nomor KP tidak ditemukan.");
  const trainNumber = kp ? kp[1] : null;

  // rute: "(GMR - YK)" atau "… LPN - SBI" pada baris KP
  let origin: string | null = null, destination: string | null = null;
  const kpLine = lines.find((l) => /KP\s*\/\s*\d+/i.test(l)) ?? "";
  const rt = /\(\s*([A-Z]{1,5})\s*[-–]\s*([A-Z]{1,5})\s*\)/.exec(kpLine) ?? /\b([A-Z]{2,5})\s*[-–]\s*([A-Z]{2,5})\s*$/.exec(kpLine);
  if (rt) { origin = rt[1]; destination = rt[2]; } else warnings.push("Rute asal–tujuan tidak terbaca.");

  const titleLine = lines.find((l) => /pengaturan perjalanan/i.test(l));
  const title = titleLine ? titleLine.replace(/pengaturan perjalanan/i, "").replace(/:\s*$/, "").trim() || null : null;

  // tanggal
  let runDate: string | null = null;
  const dm = new RegExp(String.raw`(senin|selasa|rabu|kamis|jumat|jum'at|sabtu|minggu),?\s+(\d{1,2})\s+(${Object.keys(MONTHS).join("|")})\s+(\d{4})`, "i").exec(text);
  if (dm) {
    const d = Number(dm[2]), mo = MONTHS[dm[3].toLowerCase()], y = Number(dm[4]);
    const iso = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const dow = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
    if (DAYS[dow] !== dm[1].toLowerCase().replace("jum'at", "jumat")) warnings.push(`Nama hari "${dm[1]}" tidak cocok dengan tanggal ${iso}; periksa.`);
    runDate = iso;
    warnings.push("Tanggal diambil dari tanggal yang tertulis di pesan; moderator perlu memastikan itu tanggal jalan.");
  } else warnings.push("Tanggal jalan tidak ditemukan.");

  // jadwal
  const stops: KlbStop[] = [];
  let prev = -1, offset = 0;
  for (const l of lines) {
    const m = STOP_RE.exec(l);
    if (!m) continue;
    const [, code, ls, h1, m1, h2a, m2a, h2b, m2b, rest] = m;
    const h2 = h2a ?? h2b, m2 = m2a ?? m2b;
    const t1 = hhmm(h1, m1), t2 = h2 ? hhmm(h2, m2) : null;
    const meets: KlbStop["meets"] = [];
    for (const x of rest.matchAll(/(\/\/|=|×|x)\s*(?:KA\s*)?([0-9A-Z]+)/gi)) meets.push({ symbol: x[1] === "x" ? "×" : x[1], train: x[2] });
    const note = /\(\s*normal\s*\)/i.test(rest) ? "normal" : null;
    const first = Number(h1) * 60 + Number(m1);
    if (prev >= 0 && first < prev - 60) { offset += 1; warnings.push(`Jam turun di ${code} (${t1}); dianggap lewat tengah malam (+1 hari).`); }
    prev = t2 ? Number(h2) * 60 + Number(m2) : first;
    stops.push({ code, arrive: ls ? null : t1, depart: ls ? null : (t2 ?? t1), pass: !!ls, meets, note, dayOffset: offset });
    if (ls) { stops[stops.length - 1].arrive = t1; stops[stops.length - 1].depart = t1; }
  }
  if (stops.length < 2) warnings.push("Kurang dari 2 stasiun terbaca.");
  if (stops.length && origin && stops[0].code !== origin) warnings.push(`Stasiun pertama ${stops[0].code} ≠ asal ${origin}.`);
  if (stops.length && destination && stops[stops.length - 1].code !== destination) warnings.push(`Stasiun terakhir ${stops[stops.length - 1].code} ≠ tujuan ${destination}.`);

  // komposisi
  let raw = "";
  const ci = lines.findIndex((l) => /^(sarana|rangkaian)\s*:/i.test(l));
  if (ci >= 0) {
    const same = lines[ci].replace(/^(sarana|rangkaian)\s*:/i, "").trim();
    raw = same || (lines[ci + 1] ?? "");
  } else warnings.push("Komposisi sarana/rangkaian tidak ditemukan.");
  const label = /\(([^)]*)\)/.exec(raw);
  const bare = raw.replace(/\([^)]*\)/g, "").trim();
  const toks = bare.split(/\s+-\s+/).map((s) => s.trim()).filter(Boolean);
  let parts: { count: number; code: string }[] | null = null;
  if (toks.length && toks.every((s) => /^\d+\s*[A-Za-z][A-Za-z0-9]*$/.test(s))) {
    parts = toks.map((s) => { const q = /^(\d+)\s*([A-Za-z][A-Za-z0-9]*)$/.exec(s)!; return { count: Number(q[1]), code: q[2] }; });
  } else if (raw) warnings.push("Komposisi tidak berpola 'jumlah+kode'; disimpan apa adanya.");
  if (label && parts) warnings.push(`Label dalam kurung diabaikan dari komposisi: "${label[1]}".`);

  return { kind, trainNumber, title, origin, destination, runDate, stops, composition: { raw, parts }, warnings };
}

/** Cocokkan kode stasiun draf ke ID stasiun; kode tak dikenal/ganda -> warning, tidak ditebak. */
export function resolveStops(d: KlbDraft, byCode: Map<string, string[]>): { code: string; stationId: string | null }[] {
  return d.stops.map((s) => {
    const ids = byCode.get(s.code) ?? [];
    if (ids.length !== 1) d.warnings.push(ids.length === 0 ? `Kode stasiun ${s.code} tidak dikenal.` : `Kode stasiun ${s.code} ganda (${ids.length}).`);
    return { code: s.code, stationId: ids.length === 1 ? ids[0] : null };
  });
}
