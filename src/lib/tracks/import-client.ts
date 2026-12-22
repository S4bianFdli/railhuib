/*
 * Impor GeoJSON jalur dari peramban: dipotong ≤500 fitur DAN ≤ batas byte (batas body Vercel ≈4,5 MB) per permintaan.
 * Idempoten: server memakai upsert (source, osm_id) + hash isi, sehingga mengulang potongan aman. Kegagalan satu potongan
 * (setelah beberapa percobaan) dicatat dan TIDAK menghentikan potongan lain.
 */
export type GeoFeature = { type: "Feature"; properties: Record<string, unknown>; geometry: unknown };
export const MAX_FEATURES = 500;
export const MAX_BYTES = 1_500_000;

export function chunkFeatures(features: GeoFeature[], maxCount = MAX_FEATURES, maxBytes = MAX_BYTES): GeoFeature[][] {
  const out: GeoFeature[][] = [];
  let cur: GeoFeature[] = [], bytes = 0;
  for (const f of features) {
    const n = JSON.stringify(f).length;
    if (cur.length && (cur.length >= maxCount || bytes + n > maxBytes)) { out.push(cur); cur = []; bytes = 0; }
    cur.push(f); bytes += n;
  }
  if (cur.length) out.push(cur);
  return out;
}

export type ChunkResult = { received: number; inserted: number; updated: number; unchanged: number; rejected: number };
export type Progress = { total: number; done: number; failed: number[]; totals: ChunkResult };
export type SendChunk = (chunkNo: number, features: GeoFeature[]) => Promise<ChunkResult>;

export async function runImport(
  chunks: GeoFeature[][], send: SendChunk, opts: { retries?: number; skip?: Set<number>; onProgress?: (p: Progress) => void; sleep?: (ms: number) => Promise<void> } = {},
): Promise<Progress> {
  const retries = opts.retries ?? 3, sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const p: Progress = { total: chunks.length, done: 0, failed: [], totals: { received: 0, inserted: 0, updated: 0, unchanged: 0, rejected: 0 } };
  for (let i = 0; i < chunks.length; i++) {
    if (opts.skip?.has(i)) { p.done++; opts.onProgress?.({ ...p }); continue; }
    let ok = false;
    for (let a = 0; a < retries && !ok; a++) {
      try {
        const r = await send(i, chunks[i]);
        for (const k of Object.keys(p.totals) as (keyof ChunkResult)[]) p.totals[k] += r[k];
        ok = true;
      } catch { if (a < retries - 1) await sleep(500 * 2 ** a); }
    }
    if (ok) p.done++; else p.failed.push(i);
    opts.onProgress?.({ ...p, failed: [...p.failed] });
  }
  return p;
}
