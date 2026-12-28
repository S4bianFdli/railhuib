/*
 * Label stasiun untuk tampilan: nama TERBARU (tanpa "d.h. <nama lama>" dan catatan [ x ] dari sumber) + singkatan resmi.
 * Contoh: "Gambir d.h. Weltevreden, Batavia-koningsplein" + GMR -> "Gambir (GMR)".
 * Direktori diisi sekali dari data stasiun peta (kode tidak ada di payload GAPEKA); tanpa kode -> hanya nama.
 */
const dir = new Map<string, { name: string; code: string | null }>();

export function setStationDirectory(rows: { id: string; name: string; code: string | null }[]) {
  dir.clear();
  for (const r of rows) dir.set(r.id, { name: r.name, code: r.code });
}

export function currentName(raw: string): string {
  return raw.replace(/\s*\[[^\]]*\]/g, "").replace(/\s+d\.h\..*$/i, "").replace(/\s{2,}/g, " ").trim() || raw;
}

export function stationLabel(stationId: string, fallbackName: string): string {
  const d = dir.get(stationId);
  const name = currentName(d?.name ?? fallbackName);
  return d?.code ? `${name} (${d.code})` : name;
}
