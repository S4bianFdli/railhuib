/*
 * Parser teks "DAFTAR WAKTU" (PDF KAI) -> perjalanan mentah.
 * Masukan: teks hasil `pdftotext -layout`. Tidak menebak: baris yang tidak dikenal DICATAT, bukan dibuang diam-diam.
 */
export type RawStop = {
  seq: number;
  name: string;
  code: string;
  speed: number | null;
  arrive: string | null; // "HH:MM:SS" bila ada
  pass: boolean; // kolom Datang = "Ls" (arti: dugaan "langsung"; belum dikonfirmasi sumber)
  flag: string | null; // token non-waktu mentah: "Berh" (Datang) / "Sb" (Berangkat); artinya tidak ditafsirkan
  depart: string | null;
  note: string | null;
};
export type RawTrip = {
  trainNumber: string;
  trainName: string;
  kind: "Relasi" | "Lintas Pelayanan";
  route: string;
  page: number;
  stops: RawStop[];
};
export type CoverInfo = { effectiveDates: Set<string>; categoryByTrain: Map<string, string> };
export type ParseIssue = { page: number; kind: string; line: string; trainNumber?: string };

const TITLE_RE = /^KA\s+(\S+)\s+\((.*?)\)\s+(Relasi|Lintas Pelayanan)\s+(.+?)\s*$/;
const ROW_RE =
  /^\s*(\d{1,3})\s+(.+?)\s+\(([A-Z0-9]{1,6})\)\s+(\d+|-)\s+(Ls|Berh|-|\d\d:\d\d:\d\d)\s+(-|Sb|\d\d:\d\d:\d\d)(?:\s+(.*?))?\s*$/;
// baris tabel tanpa nama stasiun: nama stasiun dipecah ke baris di atas/bawah (nama panjang)
const NAMELESS_RE = /^\s*(\d{1,3})\s{3,}(\d+|-)\s+(Ls|Berh|-|\d\d:\d\d:\d\d)\s+(-|Sb|\d\d:\d\d:\d\d)(?:\s+(.*?))?\s*$/;
const HEADER_LINE_RE = /^\s*(Kecepatan|No\.|Maksimum|\(Km\/Jam\))/;

export function parseText(text: string) {
  const pages = text.split("\f");
  const trips: RawTrip[] = [];
  const issues: ParseIssue[] = [];
  let cur: RawTrip | null = null;
  let rowsSeen = 0;
  const cover: CoverInfo = { effectiveDates: new Set(), categoryByTrain: new Map() };
  const MONTHS: Record<string, string> = { januari: "01", februari: "02", maret: "03", april: "04", mei: "05", juni: "06", juli: "07", agustus: "08", september: "09", oktober: "10", november: "11", desember: "12" };
  let coverTitles = 0;

  pages.forEach((p, pi) => {
    const page = pi + 1;
    const lines = p.split("\n");
    // halaman sampul: tanggal berlaku + kategori ("KA ARGO" dst.) untuk KA yang tercantum
    if (/DAFTAR WAKTU/.test(p) && /ISI:/.test(p)) {
      const d = /Berlaku Mulai Tanggal\s+(\d{1,2})\s+(\w+)\s+(\d{4})/.exec(p);
      if (d && MONTHS[d[2].toLowerCase()]) cover.effectiveDates.add(`${d[3]}-${MONTHS[d[2].toLowerCase()]}-${d[1].padStart(2, "0")}`);
      const nums: string[] = [];
      let lastIdx = -1;
      lines.forEach((l, i) => { const m = /^\s*(?:\d+\.\s*)?KA\s+(\S+)\s+\(.*?\)\s+(?:Relasi|Lintas Pelayanan)/.exec(l) ?? /^\s*(\d+[A-Z]?)\s+\(.*?\)\s+(?:Relasi|Lintas Pelayanan)/.exec(l); if (m) { nums.push(m[1]); lastIdx = i; } });
      const cl = lines.slice(lastIdx + 1, lastIdx + 3).map((l) => /^\s*(?:\d+\.\s*)?(KA\s+[A-Z][A-Z .()]+?)\s*$/.exec(l)?.[1]).find(Boolean);
      if (cl) for (const n of nums) cover.categoryByTrain.set(n, cl.trim());
    }
    // gabungkan nama stasiun yang terpecah (mis. "Yogyakarta International" / baris data / "Airport (YIA)")
    for (let li = 1; li < lines.length - 1; li++) {
      if (!NAMELESS_RE.test(lines[li])) continue;
      const before = lines[li - 1].trim();
      const after = lines[li + 1].trim();
      const looksText = (x: string) => x !== "" && !/\d\d:\d\d:\d\d/.test(x) && !/^\d+\s/.test(x) && !/Kecepatan|Maksimum|^KA\s/.test(x);
      const parts = [looksText(before) ? before : "", looksText(after) ? after : ""].filter(Boolean);
      const name = parts.join(" ");
      if (!/\(([A-Z0-9]{1,6})\)$/.test(name)) continue;
      const m = NAMELESS_RE.exec(lines[li])!;
      lines[li] = `${m[1]} ${name} ${m[2]} ${m[3]} ${m[4]}${m[5] ? " " + m[5] : ""}`;
      if (looksText(before)) lines[li - 1] = "";
      if (looksText(after)) lines[li + 1] = "";
    }
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      if (!line.trim()) continue;
      const t = TITLE_RE.exec(line);
      if (t) {
        // Judul tabel asli diikuti baris header "Kecepatan" dalam 3 baris; selain itu = daftar isi sampul.
        const isTable = lines.slice(li + 1, li + 4).some((l) => /Kecepatan/.test(l));
        if (!isTable) { coverTitles++; continue; }
        cur = { trainNumber: t[1], trainName: t[2], kind: t[3] as RawTrip["kind"], route: t[4], page, stops: [] };
        trips.push(cur);
        continue;
      }
      const r = ROW_RE.exec(line);
      if (r) {
        if (!cur) { issues.push({ page, kind: "ROW_WITHOUT_TRIP", line: line.trim() }); continue; }
        rowsSeen++;
        const note = r[7]?.trim() || null;
        cur.stops.push({
          seq: Number(r[1]),
          name: r[2].trim(),
          code: r[3],
          speed: r[4] === "-" ? null : Number(r[4]),
          arrive: /\d/.test(r[5]) ? r[5] : null,
          pass: r[5] === "Ls",
          flag: [r[5] === "Berh" ? "Berh" : null, r[6] === "Sb" ? "Sb" : null].filter(Boolean).join(",") || null,
          depart: /\d/.test(r[6]) ? r[6] : null,
          note,
        });
        continue;
      }
      // baris bernomor yang tak cocok pola baris tabel = kemungkinan baris hilang -> laporkan
      if (/^\s*\d{1,3}\s+\S/.test(line) && cur && !HEADER_LINE_RE.test(line) && !/Relasi|Lintas Pelayanan/.test(line) && /\d\d:\d\d:\d\d/.test(line)) {
        issues.push({ page, kind: "UNPARSED_ROW", line: line.trim(), trainNumber: cur.trainNumber });
      }
    }
  });
  return { trips, issues, cover, rowsSeen, coverTitles, pageCount: pages.length };
}

const toS = (t: string) => Number(t.slice(0, 2)) * 3600 + Number(t.slice(3, 5)) * 60 + Number(t.slice(6, 8));
export function fmt(s: number) {
  const day = s >= 86400 ? "+1" : "";
  const r = s % 86400;
  const h = String(Math.floor(r / 3600)).padStart(2, "0");
  const m = String(Math.floor((r % 3600) / 60)).padStart(2, "0");
  const sec = r % 60;
  return `${h}:${m}${sec ? ":" + String(sec).padStart(2, "0") : ""}${day}`;
}

/**
 * Menyusun detik absolut berurutan. Waktu yang mundur > 12 jam dianggap lewat tengah malam (+24 jam).
 * Mundur kecil (<= 12 jam) TIDAK dibetulkan: ditandai sebagai anomali untuk ditinjau.
 */
export function absoluteTimes(stops: RawStop[]) {
  const out: { arrive: number | null; depart: number | null }[] = [];
  const anomalies: { seq: number; reason: string }[] = [];
  let offset = 0;
  let prev = -1;
  for (const s of stops) {
    const seqTimes: (number | null)[] = [s.arrive ? toS(s.arrive) : null, s.depart ? toS(s.depart) : null];
    const res: (number | null)[] = [];
    for (const raw of seqTimes) {
      if (raw === null) { res.push(null); continue; }
      let v = raw + offset;
      if (prev >= 0 && v < prev) {
        if (prev - v > 43200) { offset += 86400; v = raw + offset; }
        else anomalies.push({ seq: s.seq, reason: `waktu mundur ${fmt(prev % 172800)} -> ${fmt(v % 172800)}` });
      }
      if (v >= 172800) anomalies.push({ seq: s.seq, reason: "melebihi 48 jam" });
      prev = Math.max(prev, v);
      res.push(v);
    }
    out.push({ arrive: res[0], depart: res[1] });
  }
  return { times: out, anomalies };
}
