/*
 * Pencocokan rute: stasiun-ke-stasiun DI ATAS geometri jalur yang ada. Tidak ada garis lurus pengganti.
 * Bila stasiun tidak dapat ditempelkan ke jalur, atau tidak ada lintasan tersambung yang masuk akal,
 * hasilnya "unresolved" beserta alasan — rute TIDAK dikarang.
 */
export type LngLat = [number, number];
export type Resolved = { status: "resolved"; path: LngLat[]; lengthM: number };
export type Unresolved = { status: "unresolved"; reason: "NO_COORDS" | "NOT_ON_TRACK" | "NO_PATH" | "PATH_IMPLAUSIBLE" };
export type RouteResult = Resolved | Unresolved;

const R = 6371008.8;
export function distM(a: LngLat, b: LngLat) {
  const r = Math.PI / 180;
  const dLat = (b[1] - a[1]) * r, dLng = (b[0] - a[0]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(Math.min(1, h)));
}
export function pathLength(p: LngLat[]) {
  let s = 0;
  for (let i = 1; i < p.length; i++) s += distM(p[i - 1], p[i]);
  return s;
}

const key = (p: LngLat) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`;

type Edge = { to: number; w: number };
export type Graph = { nodes: LngLat[]; adj: Edge[][]; index: Map<string, number>; segs: [number, number][] };

/** Membangun graf dari garis jalur (GeoJSON LineString/MultiLineString). Simpul sama bila koordinat 6 desimal sama. */
export function buildGraph(lines: LngLat[][]): Graph {
  const nodes: LngLat[] = [], adj: Edge[][] = [], index = new Map<string, number>(), segs: [number, number][] = [];
  const id = (p: LngLat) => {
    const k = key(p);
    let i = index.get(k);
    if (i === undefined) { i = nodes.length; nodes.push(p); adj.push([]); index.set(k, i); }
    return i;
  };
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const a = id(line[i - 1]), b = id(line[i]);
      if (a === b) continue;
      const w = distM(line[i - 1], line[i]);
      adj[a].push({ to: b, w });
      adj[b].push({ to: a, w });
      segs.push([a, b]);
    }
  }
  return { nodes, adj, index, segs };
}

type Snap = { seg: number; point: LngLat; distM: number };

/** Titik terdekat PADA ruas jalur (bukan sekadar simpul) dalam radius maxM; null bila tidak ada. */
export function snapToTrack(g: Graph, p: LngLat, maxM: number): Snap | null {
  const cosLat = Math.cos((p[1] * Math.PI) / 180);
  let best: Snap | null = null;
  for (let i = 0; i < g.segs.length; i++) {
    const A = g.nodes[g.segs[i][0]], B = g.nodes[g.segs[i][1]];
    if (Math.min(A[1], B[1]) - 0.02 > p[1] || Math.max(A[1], B[1]) + 0.02 < p[1]) continue;
    if (Math.min(A[0], B[0]) - 0.02 > p[0] || Math.max(A[0], B[0]) + 0.02 < p[0]) continue;
    // proyeksi pada bidang lokal (derajat dikoreksi cos(lintang)); cukup akurat untuk ruas pendek
    const ax = A[0] * cosLat, bx = B[0] * cosLat, px = p[0] * cosLat;
    const dx = bx - ax, dy = B[1] - A[1];
    const len2 = dx * dx + dy * dy;
    const f = len2 === 0 ? 0 : Math.min(Math.max(((px - ax) * dx + (p[1] - A[1]) * dy) / len2, 0), 1);
    const q: LngLat = [A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f];
    const d = distM(q, p);
    if (d <= maxM && (!best || d < best.distM)) best = { seg: i, point: q, distM: d };
  }
  return best;
}

class MinHeap {
  private a: [number, number][] = [];
  push(item: [number, number]) {
    const a = this.a; a.push(item);
    let i = a.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
  }
  pop(): [number, number] | undefined {
    const a = this.a; if (!a.length) return undefined;
    const top = a[0], last = a.pop()!;
    if (a.length) {
      a[0] = last; let i = 0;
      for (;;) { const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; }
    }
    return top;
  }
  get size() { return this.a.length; }
}

export function shortestPath(g: Graph, from: number, to: number, maxLenM: number): number[] | null {
  const dist = new Float64Array(g.nodes.length).fill(Infinity);
  const prev = new Int32Array(g.nodes.length).fill(-1);
  dist[from] = 0;
  const h = new MinHeap(); h.push([0, from]);
  while (h.size) {
    const [d, u] = h.pop()!;
    if (d > dist[u]) continue;
    if (u === to) break;
    if (d > maxLenM) return null;
    for (const e of g.adj[u]) {
      const nd = d + e.w;
      if (nd < dist[e.to]) { dist[e.to] = nd; prev[e.to] = u; h.push([nd, e.to]); }
    }
  }
  if (!Number.isFinite(dist[to]) || dist[to] > maxLenM) return null;
  const out: number[] = [];
  for (let v = to; v !== -1; v = prev[v]) out.push(v);
  return out.reverse();
}

export type ResolveOptions = {
  snapMaxM?: number; // jarak maks stasiun ke jalur (default 400 m)
  maxDetour?: number; // panjang lintasan maks sebagai kelipatan jarak lurus (default 2,5)
};

/**
 * Lintasan di atas jalur antara dua stasiun. Pemeriksaan kewajaran: lintasan tak boleh lebih dari
 * maxDetour × jarak lurus (mencegah memilih jalan memutar yang jelas keliru karena jalur terputus).
 */
export function resolveSegment(g: Graph, a: LngLat | null, b: LngLat | null, opt: ResolveOptions = {}): RouteResult {
  if (!a || !b) return { status: "unresolved", reason: "NO_COORDS" };
  const snapM = opt.snapMaxM ?? 400, detour = opt.maxDetour ?? 2.5;
  const sa = snapToTrack(g, a, snapM), sb = snapToTrack(g, b, snapM);
  if (!sa || !sb) return { status: "unresolved", reason: "NOT_ON_TRACK" };
  const straight = Math.max(distM(sa.point, sb.point), 1);
  if (straight < 1) return { status: "unresolved", reason: "NO_PATH" };

  // dua simpul sementara pada titik tempel; dilepas lagi sesudahnya (graf tidak berubah permanen)
  const n0 = g.nodes.length;
  const addVirtual = (s: Snap) => {
    const id = g.nodes.length;
    g.nodes.push(s.point); g.adj.push([]);
    const [u, v] = g.segs[s.seg];
    for (const e of [u, v]) { const w = distM(s.point, g.nodes[e]); g.adj[id].push({ to: e, w }); g.adj[e].push({ to: id, w }); }
    return id;
  };
  const va = addVirtual(sa), vb = addVirtual(sb);
  if (sa.seg === sb.seg) { const w = distM(sa.point, sb.point); g.adj[va].push({ to: vb, w }); g.adj[vb].push({ to: va, w }); }
  try {
    const idx = shortestPath(g, va, vb, straight * detour + 1);
    if (!idx) {
      const any = shortestPath(g, va, vb, Infinity);
      return { status: "unresolved", reason: any ? "PATH_IMPLAUSIBLE" : "NO_PATH" };
    }
    const path = idx.map((i) => g.nodes[i]);
    return { status: "resolved", path, lengthM: pathLength(path) };
  } finally {
    // lepas simpul sementara beserta sisi yang menunjuk ke sana
    for (const e of new Set([...g.segs[sa.seg], ...g.segs[sb.seg]])) g.adj[e] = g.adj[e].filter((x) => x.to < n0);
    g.nodes.length = n0; g.adj.length = n0;
  }
}

/** Titik pada lintasan di fraksi 0..1 menurut panjang. */
export function pointAlong(path: LngLat[], fraction: number): LngLat {
  const total = pathLength(path);
  if (total === 0) return path[0];
  let target = Math.min(Math.max(fraction, 0), 1) * total;
  for (let i = 1; i < path.length; i++) {
    const seg = distM(path[i - 1], path[i]);
    if (target <= seg || i === path.length - 1) {
      const f = seg === 0 ? 0 : Math.min(target / seg, 1);
      return [path[i - 1][0] + (path[i][0] - path[i - 1][0]) * f, path[i - 1][1] + (path[i][1] - path[i - 1][1]) * f];
    }
    target -= seg;
  }
  return path[path.length - 1];
}
