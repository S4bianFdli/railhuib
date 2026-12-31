import type { SupabaseClient } from "@supabase/supabase-js";
import type { KlbDraft } from "./parse";

export type ResolvedStop = { code: string; stationId: string | null; name: string | null };

/** Cari stasiun untuk kode pada draf. Kode tak dikenal atau ganda → null (tidak ditebak) + peringatan. */
export async function resolveDraftStations(sb: SupabaseClient, d: KlbDraft): Promise<ResolvedStop[]> {
  const codes = [...new Set(d.stops.map((s) => s.code))];
  const map = new Map<string, { id: string; name: string }[]>();
  if (codes.length) {
    const { data } = await sb.from("railway_stations").select("id, code, name").in("code", codes);
    for (const r of (data ?? []) as { id: string; code: string; name: string }[]) {
      const k = r.code.toUpperCase();
      const a = map.get(k); if (a) a.push({ id: r.id, name: r.name }); else map.set(k, [{ id: r.id, name: r.name }]);
    }
  }
  return d.stops.map((s) => {
    const m = map.get(s.code) ?? [];
    if (m.length !== 1) d.warnings.push(m.length === 0 ? `Kode stasiun ${s.code} tidak dikenal.` : `Kode stasiun ${s.code} ganda (${m.length}).`);
    return { code: s.code, stationId: m.length === 1 ? m[0].id : null, name: m.length === 1 ? m[0].name : null };
  });
}
