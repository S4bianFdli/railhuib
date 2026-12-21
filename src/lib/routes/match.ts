/*
 * Mesin pencocokan rute sisi-server (Phase 6b).
 * Menempelkan dua stasiun ke jaringan rel NYATA (railway_tracks) dan mencari lintasan di atasnya.
 * Aturan keras: tidak pernah membuat garis lurus pengganti. Bila jaringan tidak cukup, hasilnya
 * unmatched / needs_review beserta alasan.
 */
import { distM, pathLength, type LngLat } from "@/lib/sim/route";

export const ALGORITHM_VERSION = "railhub-route-match/1";

export type TrackFeature = { id: string; source: string | null; lines: LngLat[][] };
export type PairStation = { lng: number | null; lat: number | null };
export type MatchParams = {
  snapMaxM: number; // jarak maks stasiun ke jalur
  warnDetour: number; // > ini => PATH_IMPLAUSIBLE (needs_review)
  hardDetour: number; // > ini => NO_PATH (unmatched)
  ambiguityLength: number; // alternatif <= kelipatan ini dari lintasan utama
  ambiguitySepM: number; // titik alternatif dianggap "berbeda jalur" bila > jarak ini dari lintasan utama
  ambiguityShare: number; // porsi panjang alternatif yang berbeda jalur agar dianggap ambigu
};
export const DEFAULT_PARAMS: MatchParams = {
  snapMaxM: 400, warnDetour: 2.5, hardDetour: 8, ambiguityLength: 1.25, ambiguitySepM: 80, ambiguityShare: 0.25,
};

export type Reason =
  | "NO_COORDS_FROM" | "NO_COORDS_TO" | "FROM_NOT_ON_TRACK" | "TO_NOT_ON_TRACK"
  | "NO_TRACK_DATA" | "NO_PATH" | "PATH_IMPLAUSIBLE" | "AMBIGUOUS" | "TRACKS_TRUNCATED";

export type MatchPayload = {
  from: string; to: string;
  status: "matched" | "unmatched" | "needs_review";
  reason?: Reason;
  path?: { type: "LineString"; coordinates: LngLat[] };
  bbox: { type: "Polygon"; coordinates: LngLat[][] };
  lengthM?: number; straightM?: number; detourRatio?: number; snapFromM?: number; snapToM?: number;
  trackIds: string[]; sourceIds: string[];
  algorithm: string; params: MatchParams;
};

/** Kotak pencarian track untuk sepasang stasiun (diberi bantalan agar jalan memutar wajar tetap terjangkau). */
export function pairBBox(a: [number, number], b: [number, number]): [number, number, number, number] {
  const spanX = Math.abs(a[0] - b[0]), spanY = Math.abs(a[1] - b[1]);
  const pad = Math.max(0.03, 0.6 * Math.max(spanX, spanY));
  return [Math.min(a[0], b[0]) - pad, Math.min(a[1], b[1]) - pad, Math.max(a[0], b[0]) + pad, Math.max(a[1], b[1]) + pad];
}
const bboxPoly = (b: [number, number, number, number]) => ({
  type: "Polygon" as const,
  coordinates: [[[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]], [b[0], b[1]]] as LngLat[]],
});

type Edge = { u: number; v: number; w: number; track: string | null; virtual: boolean; parent?: number };
class Net {
  nodes: LngLat[] = []; adj: number[][] = []; edges: Edge[] = []; index = new Map<string, number>();
  segs: { edge: number }[] = [];
  node(p: LngLat) {
    const k = `${p[0].toFixed(6)},${p[1].toFixed(6)}`;
    let i = this.index.get(k);
    if (i === undefined) { i = this.nodes.length; this.nodes.push(p); this.adj.push([]); this.index.set(k, i); }
    return i;
  }
  edge(u: number, v: number, track: string | null, virtual: boolean, parent?: number) {
    const e = this.edges.length;
    this.edges.push({ u, v, w: distM(this.nodes[u], this.nodes[v]), track, virtual, parent });
    this.adj[u].push(e); this.adj[v].push(e);
    return e;
  }
}

function buildNet(features: TrackFeature[]): Net {
  const n = new Net();
  for (const f of features) for (const line of f.lines) {
    for (let i = 1; i < line.length; i++) {
      const a = n.node(line[i - 1]), b = n.node(line[i]);
      if (a === b) continue;
      n.segs.push({ edge: n.edge(a, b, f.id, false) });
    }
  }
  return n;
}

type Snap = { edge: number; point: LngLat; distM: number };
function snap(n: Net, p: LngLat, maxM: number): Snap | null {
  const cos = Math.cos((p[1] * Math.PI) / 180);
  const pad = maxM / 111000 * 1.5 + 0.001;
  let best: Snap | null = null;
  for (const s of n.segs) {
    const e = n.edges[s.edge], A = n.nodes[e.u], B = n.nodes[e.v];
    if (Math.min(A[1], B[1]) - pad > p[1] || Math.max(A[1], B[1]) + pad < p[1]) continue;
    if (Math.min(A[0], B[0]) - pad > p[0] || Math.max(A[0], B[0]) + pad < p[0]) continue;
    const ax = A[0] * cos, px = p[0] * cos, dx = B[0] * cos - ax, dy = B[1] - A[1];
    const len2 = dx * dx + dy * dy;
    const f = len2 === 0 ? 0 : Math.min(Math.max(((px - ax) * dx + (p[1] - A[1]) * dy) / len2, 0), 1);
    const q: LngLat = [A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f];
    const d = distM(q, p);
    if (d <= maxM && (!best || d < best.distM)) best = { edge: s.edge, point: q, distM: d };
  }
  return best;
}

class Heap {
  a: [number, number][] = [];
  push(x: [number, number]) { const a = this.a; a.push(x); let i = a.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
  pop() { const a = this.a; if (!a.length) return undefined; const t = a[0], l = a.pop()!;
    if (a.length) { a[0] = l; let i = 0; for (;;) { const c = 2 * i + 1, r = c + 1; let m = i;
      if (c < a.length && a[c][0] < a[m][0]) m = c; if (r < a.length && a[r][0] < a[m][0]) m = r;
      if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } } return t; }
}

type Found = { nodes: number[]; edges: number[]; length: number };
function dijkstra(n: Net, from: number, to: number, limit: number, banned?: Set<number>): Found | null {
  const dist = new Float64Array(n.nodes.length).fill(Infinity);
  const prevN = new Int32Array(n.nodes.length).fill(-1), prevE = new Int32Array(n.nodes.length).fill(-1);
  dist[from] = 0;
  const h = new Heap(); h.push([0, from]);
  for (let it = h.pop(); it; it = h.pop()) {
    const [d, u] = it;
    if (d > dist[u]) continue;
    if (u === to) break;
    if (d > limit) return null;
    for (const ei of n.adj[u]) {
      if (banned?.has(ei)) continue;
      const e = n.edges[ei], v = e.u === u ? e.v : e.u, nd = d + e.w;
      if (nd < dist[v]) { dist[v] = nd; prevN[v] = u; prevE[v] = ei; h.push([nd, v]); }
    }
  }
  if (!Number.isFinite(dist[to]) || dist[to] > limit) return null;
  const nodes: number[] = [], edges: number[] = [];
  for (let v = to; v !== -1; v = prevN[v]) { nodes.push(v); if (prevE[v] !== -1) edges.push(prevE[v]); }
  return { nodes: nodes.reverse(), edges: edges.reverse(), length: dist[to] };
}

/** Jarak (m) titik ke polyline. */
function distToPolyline(p: LngLat, line: LngLat[]): number {
  const cos = Math.cos((p[1] * Math.PI) / 180);
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const A = line[i - 1], B = line[i];
    const ax = A[0] * cos, dx = B[0] * cos - ax, dy = B[1] - A[1], len2 = dx * dx + dy * dy;
    const f = len2 === 0 ? 0 : Math.min(Math.max(((p[0] * cos - ax) * dx + (p[1] - A[1]) * dy) / len2, 0), 1);
    const d = distM([A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f], p);
    if (d < best) best = d;
  }
  return best;
}

/** Porsi panjang `alt` yang berjarak > sepM dari `main` (titik sampel tiap ~50 m). */
export function divergenceShare(alt: LngLat[], main: LngLat[], sepM: number): number {
  let far = 0, total = 0;
  for (let i = 1; i < alt.length; i++) {
    const seg = distM(alt[i - 1], alt[i]);
    const steps = Math.max(1, Math.round(seg / 50));
    for (let s = 0; s < steps; s++) {
      const f = (s + 0.5) / steps;
      const p: LngLat = [alt[i - 1][0] + (alt[i][0] - alt[i - 1][0]) * f, alt[i - 1][1] + (alt[i][1] - alt[i - 1][1]) * f];
      const w = seg / steps; total += w;
      if (distToPolyline(p, main) > sepM) far += w;
    }
  }
  return total === 0 ? 0 : far / total;
}

export type MatchInput = {
  from: string; to: string; // UUID kanonik (from < to)
  a: PairStation; b: PairStation;
  features: TrackFeature[]; truncated: boolean;
  params?: Partial<MatchParams>;
};

export function matchPair(inp: MatchInput): MatchPayload {
  const P: MatchParams = { ...DEFAULT_PARAMS, ...inp.params };
  const hasA = inp.a.lng != null && inp.a.lat != null, hasB = inp.b.lng != null && inp.b.lat != null;
  const pa: LngLat = hasA ? [inp.a.lng!, inp.a.lat!] : [0, 0], pb: LngLat = hasB ? [inp.b.lng!, inp.b.lat!] : [0, 0];
  const bbox = bboxPoly(hasA && hasB ? pairBBox(pa, pb) : [0, 0, 0, 0]);
  const base = { from: inp.from, to: inp.to, bbox, trackIds: [] as string[], sourceIds: [] as string[], algorithm: ALGORITHM_VERSION, params: P };
  const fail = (status: "unmatched" | "needs_review", reason: Reason, extra: Partial<MatchPayload> = {}): MatchPayload => ({ ...base, status, reason, ...extra });

  if (!hasA) return fail("unmatched", "NO_COORDS_FROM");
  if (!hasB) return fail("unmatched", "NO_COORDS_TO");
  if (inp.truncated) return fail("needs_review", "TRACKS_TRUNCATED");
  if (!inp.features.length) return fail("unmatched", "NO_TRACK_DATA");

  const net = buildNet(inp.features);
  const sa = snap(net, pa, P.snapMaxM), sb = snap(net, pb, P.snapMaxM);
  if (!sa) return fail("unmatched", "FROM_NOT_ON_TRACK");
  if (!sb) return fail("unmatched", "TO_NOT_ON_TRACK");
  const straightM = Math.max(distM(sa.point, sb.point), 1);

  const virt = (s: Snap) => {
    const id = net.nodes.length; net.nodes.push(s.point); net.adj.push([]);
    const e = net.edges[s.edge];
    net.edge(id, e.u, e.track, true, s.edge); net.edge(id, e.v, e.track, true, s.edge);
    return id;
  };
  const va = virt(sa), vb = virt(sb);
  if (sa.edge === sb.edge) net.edge(va, vb, net.edges[sa.edge].track, true, sa.edge);

  const main = dijkstra(net, va, vb, straightM * P.hardDetour + 1);
  if (!main) return fail("unmatched", "NO_PATH");
  const coords = (f: Found) => {
    const out: LngLat[] = [];
    for (const i of f.nodes) { const p = net.nodes[i]; const l = out[out.length - 1]; if (!l || l[0] !== p[0] || l[1] !== p[1]) out.push(p); }
    return out;
  };
  const path = coords(main);
  if (path.length < 2) return fail("unmatched", "NO_PATH");
  const lengthM = pathLength(path);
  const trackIds = [...new Set(main.edges.map((e) => net.edges[e].track).filter((t): t is string => !!t))];
  const srcOf = new Map(inp.features.map((f) => [f.id, f.source]));
  const sourceIds = [...new Set(trackIds.map((t) => srcOf.get(t)).filter((s): s is string => !!s))];
  const detourRatio = lengthM / straightM;
  const ok: Partial<MatchPayload> = {
    path: { type: "LineString", coordinates: path }, lengthM, straightM, detourRatio,
    snapFromM: sa.distM, snapToM: sb.distM, trackIds, sourceIds,
  };

  if (detourRatio > P.warnDetour) return fail("needs_review", "PATH_IMPLAUSIBLE", ok);

  // larang pula ruas asli yang digantikan simpul sementara, agar alternatif benar-benar lintasan lain
  const banned = new Set(main.edges);
  for (const e of main.edges) { const par = net.edges[e].parent; if (par !== undefined) banned.add(par); }
  const alt = banned.size ? dijkstra(net, va, vb, lengthM * P.ambiguityLength, banned) : null;
  if (alt) {
    const share = divergenceShare(coords(alt), path, P.ambiguitySepM);
    if (share >= P.ambiguityShare) return fail("needs_review", "AMBIGUOUS", ok);
  }
  return { ...base, status: "matched", ...ok } as MatchPayload;
}
