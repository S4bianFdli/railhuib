import { z } from "zod";

export const INBOX_CATEGORIES = ["schedule", "disruption", "service", "infrastructure", "fleet", "event", "other"] as const;
export type InboxCategory = (typeof INBOX_CATEGORIES)[number];
export const CATEGORY_LABEL: Record<InboxCategory, string> = {
  schedule: "Jadwal/GAPEKA", disruption: "Gangguan/keterlambatan", service: "Layanan/tarif", infrastructure: "Prasarana/stasiun",
  fleet: "Sarana/armada", event: "Acara/komunitas", other: "Lainnya",
};
export const INBOX_STATUS_LABEL: Record<string, string> = {
  received: "Diterima", processing: "Diproses", needs_review: "Menunggu peninjauan", needs_more_information: "Perlu informasi tambahan",
  under_verification: "Sedang diverifikasi", approved: "Disetujui", rejected: "Ditolak", published: "Diterbitkan", archived: "Diarsipkan",
};

const text = (max: number, min = 1) => z.string().trim().min(min).max(max);
const relatedRef = z.object({
  type: z.enum(["station", "locomotive", "rolling_stock", "livery", "formation", "train_number"]),
  ref: text(80),
}).strict();

export const itemInput = z.object({
  title: text(160, 3),
  body: text(8000).optional(),
  category: z.enum(INBOX_CATEGORIES).default("other"),
  externalUrl: z.url({ protocol: /^https$/, hostname: z.regexes.domain }).max(500).optional(),
  observedOn: z.iso.date().optional(),
  related: z.array(relatedRef).max(10).default([]),
}).strict().refine((v) => v.body || v.externalUrl, { path: ["body"], message: "Isi teks atau tautan sumber wajib diisi." });

export const itemPatch = z.object({
  title: text(160, 3).optional(),
  body: text(8000).optional(),
  category: z.enum(INBOX_CATEGORIES).optional(),
  externalUrl: z.url({ protocol: /^https$/, hostname: z.regexes.domain }).max(500).optional(),
  observedOn: z.iso.date().optional(),
  related: z.array(relatedRef).max(10).optional(),
}).strict();

export const ATTACH_MIME = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
export const attachmentInput = z.object({
  path: z.string().min(10).max(300),
  originalName: z.string().trim().max(120).optional(),
  mime: z.enum(ATTACH_MIME),
  bytes: z.number().int().min(1).max(10_485_760),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
}).strict();

/** Nama berkas aman untuk disimpan/ditampilkan: tanpa path, kontrol, atau karakter berbahaya. */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "berkas";
  return base.replace(/[^\p{L}\p{N} ._-]/gu, "_").slice(0, 120) || "berkas";
}

/** Pemeriksaan magic bytes: isi berkas harus sesuai tipe yang diklaim. */
export function sniffMime(head: Uint8Array): (typeof ATTACH_MIME)[number] | null {
  const b = (i: number) => head[i];
  if (head.length >= 3 && b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return "image/jpeg";
  if (head.length >= 8 && b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47 && b(4) === 0x0d && b(5) === 0x0a && b(6) === 0x1a && b(7) === 0x0a) return "image/png";
  if (head.length >= 12 && b(0) === 0x52 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x46 && b(8) === 0x57 && b(9) === 0x45 && b(10) === 0x42 && b(11) === 0x50) return "image/webp";
  if (head.length >= 5 && b(0) === 0x25 && b(1) === 0x50 && b(2) === 0x44 && b(3) === 0x46 && b(4) === 0x2d) return "application/pdf";
  return null;
}
