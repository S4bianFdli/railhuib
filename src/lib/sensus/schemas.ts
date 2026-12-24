import { z } from "zod";

/*
 * Skema pengajuan Sensus (Phase 7.2). Semua field data bersifat opsional kecuali identitas
 * (nomor/nama): nilai yang tidak diketahui DIKOSONGKAN dan boleh dicatat di unknownFields
 * ("belum diketahui"), tidak boleh ditebak.
 */

export const SENSUS_MODULES = [
  "locomotive", "passenger", "dining", "generator", "baggage", "freight",
  "inspection_special", "trainset", "formation", "livery",
] as const;
export type SensusModule = (typeof SENSUS_MODULES)[number];

export const MODULE_LABEL: Record<SensusModule, string> = {
  locomotive: "Lokomotif", passenger: "Kereta penumpang", dining: "Kereta makan", generator: "Kereta pembangkit",
  baggage: "Kereta bagasi", freight: "Gerbong barang", inspection_special: "Kereta inspeksi/khusus",
  trainset: "Trainset (KRL/KRD/dll.)", formation: "Formasi rangkaian", livery: "Livery",
};

const text = (max: number, min = 1) => z.string().trim().min(min).max(max);
const year = z.number().int().min(1825).max(2100);
const opStatus = z.enum(["active", "stored", "under_repair", "withdrawn", "preserved"]);

const unit = {
  number: text(40, 2),
  class: text(40).optional(),
  manufacturer: text(120).optional(),
  buildYear: year.optional(),
  operator: text(120).optional(),
  operationalStatus: opStatus.optional(),
  livery: text(120).optional(),
  notes: text(2000).optional(),
};

export const PAYLOAD: Record<SensusModule, z.ZodObject> = {
  locomotive: z.object({
    ...unit,
    locoType: z.enum(["diesel_electric", "diesel_hydraulic", "electric", "steam", "other", "unknown"]).optional(),
    depot: text(120).optional(),
  }).strict(),
  passenger: z.object({ ...unit, subclass: text(40).optional() }).strict(),
  dining: z.object({ ...unit }).strict(),
  generator: z.object({ ...unit }).strict(),
  baggage: z.object({ ...unit }).strict(),
  freight: z.object({ ...unit, wagonType: text(60).optional() }).strict(),
  inspection_special: z.object({ ...unit, kind: z.enum(["inspection", "special"]).optional() }).strict(),
  trainset: z.object({
    number: text(40, 2),
    class: text(40).optional(),
    operator: text(120).optional(),
    carCount: z.number().int().min(1).max(40).optional(),
    buildYear: year.optional(),
    livery: text(120).optional(),
    notes: text(2000).optional(),
  }).strict(),
  formation: z.object({
    name: text(120, 2),
    serviceName: text(120).optional(),
    locomotive: text(40).optional(),
    cars: z.array(text(40)).max(40).optional(),
    validFrom: z.iso.date().optional(),
    notes: text(2000).optional(),
  }).strict(),
  livery: z.object({
    name: text(120, 2),
    description: text(2000).optional(),
    periodStart: year.optional(),
    periodEnd: year.optional(),
  }).strict(),
};

export const ENTITY_TYPES = ["locomotive", "rolling_stock", "livery", "formation"] as const;

export const submissionInput = z.object({
  module: z.enum(SENSUS_MODULES),
  action: z.enum(["create_entity", "update_entity", "add_evidence"]).default("create_entity"),
  targetEntityType: z.enum(ENTITY_TYPES).optional(),
  targetEntityId: z.uuid().optional(),
  payload: z.record(z.string(), z.unknown()),
  unknownFields: z.array(text(40)).max(40).default([]),
  observedOn: z.iso.date().optional(),
  observedLocation: text(200).optional(),
  sourceReference: text(500, 2),
  evidenceNote: text(2000).optional(),
  submit: z.boolean().default(true),
}).strict();

export type SubmissionInput = z.infer<typeof submissionInput>;

export type ParsedSubmission = { ok: true; value: SubmissionInput & { payload: Record<string, unknown> } } | { ok: false; issues: { path: (string | number)[]; message: string }[] };

/** Validasi lengkap: bentuk input + payload per modul + konsistensi unknownFields + target. */
export function parseSubmission(raw: unknown, partial = false): ParsedSubmission {
  const base = (partial ? submissionInput.partial() : submissionInput).safeParse(raw);
  if (!base.success) return { ok: false, issues: base.error.issues.map((i) => ({ path: i.path as (string | number)[], message: i.message })) };
  const v = base.data as SubmissionInput;
  const issues: { path: (string | number)[]; message: string }[] = [];
  if (v.module && v.payload) {
    const schema = v.action === "add_evidence" || partial || v.action === "update_entity"
      ? PAYLOAD[v.module].partial() : PAYLOAD[v.module];
    const p = schema.safeParse(v.payload);
    if (!p.success) for (const i of p.error.issues) issues.push({ path: ["payload", ...(i.path as (string | number)[])], message: i.message });
    else {
      const keys = Object.keys(PAYLOAD[v.module].shape);
      for (const u of v.unknownFields ?? []) {
        if (!keys.includes(u)) issues.push({ path: ["unknownFields"], message: `Field "${u}" tidak dikenal untuk modul ini.` });
        else if (u in p.data) issues.push({ path: ["unknownFields"], message: `Field "${u}" diisi sekaligus ditandai belum diketahui.` });
      }
      v.payload = p.data as Record<string, unknown>;
    }
  }
  if (v.action && v.action !== "create_entity" && (!v.targetEntityType || !v.targetEntityId)) {
    issues.push({ path: ["targetEntityId"], message: "Pembaruan/bukti tambahan wajib menyebut entitas target." });
  }
  if (v.action === "create_entity" && (v.targetEntityType || v.targetEntityId)) {
    issues.push({ path: ["targetEntityId"], message: "Pengajuan entitas baru tidak memakai target." });
  }
  if (issues.length) return { ok: false, issues };
  return { ok: true, value: v as SubmissionInput & { payload: Record<string, unknown> } };
}
