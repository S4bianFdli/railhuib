/*
 * Memuat graf rute dari database (hanya jalur is_routable + tautan terkonfirmasi Admin).
 * Graf di-cache di memori proses per versi dataset: instance yang hangat tidak mengunduh ulang selama versi tidak berubah.
 */
import { RouteGraph, type ConfirmedLink, type GraphTrack } from "@/lib/routes/engine";
import type { LngLat } from "@/lib/sim/route";

export type Rpc = (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
type Row = { id: string; source: string | null; network: string; infraClass: string | null; geometry: { type: string; coordinates: unknown } };

export function toLines(g: Row["geometry"]): LngLat[][] {
  if (g.type === "LineString") return [g.coordinates as LngLat[]];
  if (g.type === "MultiLineString") return g.coordinates as LngLat[][];
  return [];
}

let cached: { version: string; graph: RouteGraph } | null = null;
export function clearGraphCache() { cached = null; }

export async function loadRouteGraph(rpc: Rpc, opts: { pageSize?: number } = {}): Promise<RouteGraph> {
  const snap = await rpc("route_network_snapshot");
  if (snap.error) throw new Error(snap.error.message);
  const { version, tracks: n } = snap.data as { version: string; tracks: number };
  if (cached && cached.version === version) return cached.graph;
  const tracks: GraphTrack[] = [];
  let after: string | null = null;
  for (let page = 0; page < 1000; page++) {
    const r = await rpc("route_graph_tracks", { p_after: after, p_limit: opts.pageSize ?? 500 });
    if (r.error) throw new Error(r.error.message);
    const d = r.data as { features: Row[]; count: number; last: string | null };
    for (const f of d.features) tracks.push({ id: f.id, source: f.source, network: f.network, infraClass: f.infraClass, lines: toLines(f.geometry) });
    if (d.count < (opts.pageSize ?? 500) || !d.last) break;
    after = d.last;
  }
  if (tracks.length !== n) throw new Error(`Graf tidak konsisten: ${tracks.length} jalur dimuat, snapshot ${n}. Ulangi.`);
  const l = await rpc("route_network_links");
  if (l.error) throw new Error(l.error.message);
  const links = l.data as ConfirmedLink[];
  const graph = RouteGraph.build(tracks, links, version);
  cached = { version, graph };
  return graph;
}
