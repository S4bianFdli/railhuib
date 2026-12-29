import { z } from "zod";

/*
 * Format pertukaran GAPEKA RailHub ("railhub-gapeka/1").
 * Ini kontrak antara sumber data (impor JSON manual; kelak parser PDF) dan database. Bukan format PDF GAPEKA.
 * Perhentian merujuk ID publik stasiun RailHub (STA-0001) ATAU kode stasiun ("code:TES"; nama di `stationNames` dipakai untuk memverifikasi).
 */

export const STATION_REF_RE = /^(STA-\d{4,}|code:[A-Z0-9]{2,6})$/;
const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?(?:\+([01]))?$/;
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

/** "06:10", "06:10:30", "00:15+1" (hari berikutnya) -> detik sejak 00:00 hari layanan. null bila tidak valid. */
export function parseTimeToSeconds(t: string): number | null {
  const m = TIME_RE.exec(t.trim());
  if (!m) return null;
  return (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0)) + (m[4] ? 86400 : 0);
}

export function formatSeconds(s: number | null | undefined): string | null {
  if (s === null || s === undefined) return null;
  const day = s >= 86400 ? "+1" : "";
  const r = s % 86400;
  const hh = String(Math.floor(r / 3600)).padStart(2, "0");
  const mm = String(Math.floor((r % 3600) / 60)).padStart(2, "0");
  return `${hh}:${mm}${day}`;
}

/** "daily" atau daftar hari -> bitmask (Sen=1 … Min=64). */
export function daysToMask(d: "daily" | (typeof DAYS)[number][]): number {
  if (d === "daily") return 127;
  return d.reduce((m, x) => m | (1 << DAYS.indexOf(x)), 0);
}

export function maskToDays(mask: number): string[] {
  return DAYS.filter((_, i) => mask & (1 << i));
}

const time = z.string().refine((v) => parseTimeToSeconds(v) !== null, "Format waktu HH:MM (opsional +1 untuk hari berikutnya)");
const text = (max: number) => z.string().trim().min(1).max(max);
const date = z.iso.date();

const stopSchema = z
  .object({ station: z.string().regex(STATION_REF_RE), arrive: time.optional(), depart: time.optional() })
  .strict();

const tripSchema = z
  .object({
    trainNumber: text(20),
    trainName: text(120).optional(),
    serviceType: text(80).optional(),
    category: text(80).optional(),
    region: text(80).optional(),
    days: z.union([z.literal("daily"), z.array(z.enum(DAYS)).min(1)]).default("daily"),
    validFrom: date.optional(),
    validUntil: date.optional(),
    sourceRef: text(300).optional(),
    stops: z.array(stopSchema).min(2).max(200),
  })
  .strict();

export const MAX_TRIPS_PER_REQUEST = 5000;

export const interchangeSchema = z
  .object({
    format: z.literal("railhub-gapeka/1"),
    version: z
      .object({
        name: text(120),
        gapekaLabel: text(60).optional(),
        mode: z.enum(["full", "partial"]).default("full"),
        effectiveFrom: date,
        effectiveUntil: date.optional(),
        notes: text(4000).optional(),
      })
      .strict(),
    coverage: z
      .array(z.object({ type: z.enum(["region", "category"]), value: text(80), required: z.boolean().default(true) }).strict())
      .min(1),
    /** nama stasiun menurut sumber, kunci = rujukan "code:XXX"; dipakai memeriksa kecocokan dengan database */
    stationNames: z.record(z.string().regex(STATION_REF_RE), text(120)).optional(),
    trips: z.array(tripSchema).max(MAX_TRIPS_PER_REQUEST),
  })
  .strict();

export type Interchange = z.infer<typeof interchangeSchema>;
export type InterchangeTrip = Interchange["trips"][number];

/** Mengubah satu perjalanan ke baris RPC. stationIds: ID publik -> uuid. Mengembalikan daftar stasiun tak dikenal bila ada. */
export function tripToRpc(t: InterchangeTrip, stationIds: Map<string, string>) {
  const missing = [...new Set(t.stops.map((s) => s.station).filter((s) => !stationIds.has(s)))];
  if (missing.length) return { missing, row: undefined };
  return {
    missing: undefined,
    row: {
      train_number: t.trainNumber,
      train_name: t.trainName ?? null,
      service_type: t.serviceType ?? null,
      category: t.category ?? null,
      region: t.region ?? null,
      operating_days: daysToMask(t.days),
      valid_from: t.validFrom ?? null,
      valid_until: t.validUntil ?? null,
      source_ref: t.sourceRef ?? null,
      stops: t.stops.map((s) => ({
        station_id: stationIds.get(s.station),
        arrival_s: s.arrive ? parseTimeToSeconds(s.arrive) : null,
        departure_s: s.depart ? parseTimeToSeconds(s.depart) : null,
      })),
    },
  };
}

/** Potongan perjalanan untuk unggah bertahap (dipakai /versions/[id]/trips). */
export const tripChunkSchema = z
  .object({
    stationNames: z.record(z.string().regex(STATION_REF_RE), text(120)).optional(),
    trips: z.array(tripSchema).min(1).max(MAX_TRIPS_PER_REQUEST),
  })
  .strict();
