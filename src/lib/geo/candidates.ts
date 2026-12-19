import { ID_BOUNDS } from "@/lib/geo/stations";

export type CoordCandidate = { lat: number; lng: number; note: string };

const RE = /koordinat-kandidat TIDAK dipakai \((.*?)\): (-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/;

/**
 * Mengambil koordinat kandidat yang dicatat importer di source_reference.
 * Hanya usulan untuk ditinjau Admin; tidak pernah dipakai otomatis.
 */
export function parseCandidate(sourceReference: string | null | undefined): CoordCandidate | null {
  if (!sourceReference) return null;
  const m = RE.exec(sourceReference);
  if (!m) return null;
  const lat = Number(m[2]);
  const lng = Number(m[3]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < ID_BOUNDS.minLat || lat > ID_BOUNDS.maxLat || lng < ID_BOUNDS.minLng || lng > ID_BOUNDS.maxLng) return null;
  return { lat, lng, note: m[1] };
}
