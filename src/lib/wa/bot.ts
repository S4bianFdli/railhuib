import { parseWaText } from "@/lib/wa-parse";
import { delayText, describe, wib, type Override, type Stop } from "@/lib/train-status";

export const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://railhuib.vercel.app";

export type Command =
  | { kind: "train"; number: string }
  | { kind: "sensus"; count: number }
  | { kind: "help" };

const TRAIN_ONLY = /^(?:ka|kereta|jadwal|posisi|cek)?\s*\.?\s*(\d{1,5}[A-Za-z]?)\s*$/i;

/** Ekstrak kandidat sensus dari pesan (sama persis dengan yang dipakai parseCommand). */
export function extractSensus(text: string, todayWib: string) {
  const t = text.trim();
  return parseWaText(t.replace(/^sensus\s*[:\-]?\s*/i, (m) => (/^sensus/i.test(m) && !/\bka\b/i.test(t) ? "KA " : "")), todayWib);
}

/** Daftar pengirim tepercaya dari env WA_TRUSTED_SENDERS (nomor, dipisah koma; hanya angka yang dibandingkan). Kosong = tidak ada. */
export function trustedSenders(env: string | undefined): Set<string> {
  return new Set((env ?? "").split(",").map((x) => x.replace(/\D/g, "")).filter((x) => x.length >= 8));
}

/** Mengenali perintah dari teks pengguna. Pesan berisi nomor KA + nomor lokomotif dianggap sensus (mis. teruskan dari Saluran). */
export function parseCommand(text: string, todayWib: string): Command {
  const t = text.trim();
  if (!t) return { kind: "help" };
  const asSensus = extractSensus(t, todayWib);
  if (asSensus.length) return { kind: "sensus", count: asSensus.length };
  const m = TRAIN_ONLY.exec(t);
  if (m) return { kind: "train", number: m[1].toUpperCase() };
  return { kind: "help" };
}

export const HELP_TEXT =
  `*RailHub Bot* 🚆\n\n` +
  `• Ketik *nomor KA* (mis. \`181\` atau \`KA 181\`) → status, jam stasiun berikutnya, dan kartu.\n` +
  `• Kirim *sensus*: \`SENSUS 181 CC 206 13 63 YK\` (nomor KA + seri/nomor lokomotif). Diteruskan ke tinjauan admin, bukan langsung terverifikasi.\n` +
  `• Teks dari Saluran juga boleh diteruskan ke sini.\n\n` +
  `Posisi dihitung dari jadwal GAPEKA, bukan GPS. Peta: ${SITE}/map`;

export type TripRow = { trip_id: string; train_number: string; train_name: string | null; category: string | null; operating_days: number; valid_from: string | null; valid_until: string | null; seq: number; station_public_id: string; station_name: string; station_code: string | null; arrival_s: number | null; departure_s: number | null; is_pass: boolean };

export type TrainSummary = { number: string; name: string | null; from: string; to: string; label: string; next: { name: string; time: string } | null; delay: string | null; url: string };

/** Pilih perjalanan yang beroperasi hari ini (jika ada), lalu susun ringkasan status. */
export function summarize(rows: TripRow[], ov: Override, nowMs: number): TrainSummary | null {
  if (!rows.length) return null;
  const w = wib(nowMs);
  const trips = new Map<string, TripRow[]>();
  for (const r of rows) trips.set(r.trip_id, [...(trips.get(r.trip_id) ?? []), r]);
  const runs = (r: TripRow) => (r.operating_days & (1 << w.dow)) !== 0 && (!r.valid_from || w.date >= r.valid_from) && (!r.valid_until || w.date <= r.valid_until);
  const list = [...trips.values()];
  const pick = list.find((rs) => runs(rs[0])) ?? list[0];
  const h = pick[0];
  const stops: Stop[] = pick.map((r) => ({ id: r.station_public_id, name: r.station_name, code: r.station_code, arr: r.arrival_s, dep: r.departure_s, pass: r.is_pass }));
  const d = describe(stops, w.s, ov, runs(h));
  return { number: h.train_number, name: h.train_name, from: stops[0].name, to: stops[stops.length - 1].name, label: d.label, next: d.next, delay: delayText(ov), url: `${SITE}/kereta/${encodeURIComponent(h.train_number)}` };
}

export function formatSummary(s: TrainSummary): string {
  return [
    `*KA ${s.number}${s.name ? ` ${s.name}` : ""}*`,
    `${s.from} → ${s.to}`,
    `Status: ${s.label}`,
    s.next ? `Berikutnya: ${s.next.name} (${s.next.time})` : null,
    s.delay ? `⚠️ ${s.delay}` : null,
    `Posisi dari jadwal GAPEKA, bukan GPS.`,
    `Jadwal lengkap: ${s.url}`,
  ].filter(Boolean).join("\n");
}
