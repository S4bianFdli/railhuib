import type { SupabaseClient } from "@supabase/supabase-js";
import { type InterchangeTrip, tripToRpc } from "./interchange";
import { namesCompatible } from "./station-match";

const TRIP_CHUNK = 100;

export type ImportOutcome = {
  imported: number;
  rejected: { trainNumber: string; missingStations: string[] }[];
  nameMismatch: string[];
  error?: string;
};

/** Menyelesaikan rujukan stasiun, mengimpor perjalanan ke versi draft, mencatat penolakan. Dipakai impor sekali-jalan dan per-potongan. */
export async function importTripsInto(
  supabase: SupabaseClient,
  versionId: string,
  trips: InterchangeTrip[],
  stationNames: Record<string, string> | undefined,
): Promise<ImportOutcome> {
  const refs = [...new Set(trips.flatMap((t) => t.stops.map((s) => s.station)))];
  const stationIds = new Map<string, string>();
  const nameMismatch = new Set<string>();
  const byPublic = refs.filter((r) => r.startsWith("STA-"));
  const byCode = refs.filter((r) => r.startsWith("code:")).map((r) => r.slice(5));
  for (let i = 0; i < byPublic.length; i += 500) {
    const { data, error } = await supabase.from("railway_stations").select("id, public_id").in("public_id", byPublic.slice(i, i + 500));
    if (error) return { imported: 0, rejected: [], nameMismatch: [], error: error.message };
    for (const s of (data ?? []) as { id: string; public_id: string }[]) stationIds.set(s.public_id, s.id);
  }
  for (let i = 0; i < byCode.length; i += 500) {
    const { data, error } = await supabase.from("railway_stations").select("id, code, name, alt_names").in("code", byCode.slice(i, i + 500));
    if (error) return { imported: 0, rejected: [], nameMismatch: [], error: error.message };
    for (const s of (data ?? []) as { id: string; code: string; name: string; alt_names: string[] | null }[]) {
      const ref = `code:${s.code}`;
      const srcName = stationNames?.[ref];
      if (srcName && !namesCompatible(srcName, [s.name, ...(s.alt_names ?? [])])) { nameMismatch.add(ref); continue; }
      stationIds.set(ref, s.id);
    }
  }

  const rows: unknown[] = [];
  const rejected: ImportOutcome["rejected"] = [];
  for (const t of trips) {
    const r = tripToRpc(t, stationIds);
    if (r.missing) rejected.push({ trainNumber: t.trainNumber, missingStations: r.missing });
    else rows.push(r.row);
  }

  let imported = 0;
  for (let i = 0; i < rows.length; i += TRIP_CHUNK) {
    const { data, error } = await supabase.rpc("import_gapeka_trips", { p_version: versionId, p_trips: rows.slice(i, i + TRIP_CHUNK) });
    if (error) return { imported, rejected, nameMismatch: [...nameMismatch], error: error.message };
    imported += Number(data);
  }

  if (rejected.length) {
    await supabase.from("gapeka_validation_errors").insert(
      rejected.slice(0, 500).map((r) => ({
        version_id: versionId,
        phase: "import",
        severity: "error",
        code: "UNRESOLVED_STATION",
        message: `KA ${r.trainNumber}: stasiun tidak dikenal/ambigu: ${r.missingStations.filter((x) => !nameMismatch.has(x)).slice(0, 10).join(", ")}${r.missingStations.some((x) => nameMismatch.has(x)) ? " | nama tidak cocok dengan database: " + r.missingStations.filter((x) => nameMismatch.has(x)).slice(0, 10).join(", ") : ""}`,
      })),
    );
  }
  return { imported, rejected, nameMismatch: [...nameMismatch] };
}
