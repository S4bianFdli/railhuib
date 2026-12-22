/*
 * Railway Route Engine v2 (Phase 6B-3).
 *
 * Prinsip keras:
 *  - Konektivitas HANYA lewat simpul koordinat identik (presisi penuh) atau tautan yang dikonfirmasi Admin. Tidak pernah
 *    karena kedekatan.
 *  - Satu graf per jaringan (gauge/tipe infrastruktur). Jalur 1067 dan 1435 tidak pernah bercampur dalam satu lintasan.
 *  - Tidak ada garis lurus pengganti. Bila tidak ada lintasan tervalidasi -> hasil "unresolved" beserta alasan.
 *  - Graf murni data (tanpa I/O); dibangun sekali lalu dipakai berulang. Animasi memakai hasil yang sudah dihitung,
 *    bukan routing saat runtime.
 */
import { distM, pathLength, type LngLat } from "@/lib/sim/route";
import { divergenceShare } from "@/lib/routes/match";

export const ENGINE_VERSION = "railhub-route-engine/2";

export type GraphTrack = { id: string; source: string | null; network: string; infraClass?: string | null; lines: LngLat[][] };
/** Tautan hasil keputusan Admin atas kandidat celah: menghubungkan titik `a` ke titik terdekat `b` pada jalur lain. */
export type ConfirmedLink = { id: string; a: LngLat; b: LngLat };

export type EngineParams = {
  snapMaxM: number; warnDetour: number; hardDetour: number;
  ambiguityLength: number; ambiguitySepM: number; ambiguityShare: number;
  maxAlternatives: number; altPenalty: number; snapCandidates: number; simplifyM: number; linkSnapM: number;
};
export const ENGINE_PARAMS: EngineParams = {
  snapMaxM: 400, warnDetour: 2.5, hardDetour: 8, ambiguityLength: 1.25, ambiguitySepM: 80, ambiguityShare: 0.25,
  maxAlternatives: 2, altPenalty: 2.5, snapCandidates: 3, simplifyM: 2, linkSnapM: 30,
};

export type Endpoint = { id: string; publicId?: string | null; lng: number | null; lat: number | null };
export type EngineReason =
  | "NO_COORDS_FROM" | "NO_COORDS_TO" | "FROM_NOT_ON_TRACK" | "TO_NOT_ON_TRACK"
  | "NO_TRACK_DATA" | "NO_PATH" | "PATH_IMPLAUSIBLE" | "AMBIGUOUS" | "TRACKS_TRUNCATED";
export type Alternative = { lengthM: number; path: LngLat[]; trackIds: string[]; divergence: number };
export type EngineResult = {
  from: string; to: string; fromPublicId: string | null; toPublicId: string | null;
  status: "matched" | "unmatched" | "needs_review";
  resolution: "resolved" | "ambiguous" | "unresolved";
  reason?: EngineReason;
  detail: Record<string, unknown>;
  path?: { type: "LineString"; coordinates: LngLat[] };
  bbox: { type: "Polygon"; coordinates: LngLat[][] };
  lengthM?: number; straightM?: number; detourRatio?: number; snapFromM?: number; snapToM?: number;
  trackIds: string[]; sourceIds: string[]; linkIds: string[];
  network?: string; networkVersion: string; alternatives: Alternative[];
  algorithm: string; params: EngineParams;
};

const CELL = 0.01;
// simpul = koordinat IDENTIK (presisi penuh); tidak ada pembulatan yang bisa menyambung dua titik berbeda
const nkey = (p: LngLat) => `${p[0]},${p[1]}`;

class Heap {
  k: number[] = []; v: number[] = [];
  get size() { return this.k.length; }
  push(key: number, val: number) {
    const k = this.k, v = this.v; let i = k.length; k.push(key); v.push(val);
    while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
    k[i] = key; v[i] = val;
  }
  pop(): [number, number] {
    const k = this.k, v = this.v, tk = k[0], tv = v[0], lk = k.pop()!, lv = v.pop()!;
    if (k.length) {
      let i = 0;
      for (;;) {
        const c = 2 * i + 1; if (c >= k.length) break;
        const m = c + 1 < k.length && k[c + 1] < k[c] ? c + 1 : c;
        if (k[m] >= lk) break;
        k[i] = k[m]; v[i] = v[m]; i = m;
      }
      k[i] = lk; v[i] = lv;
    }
    return [tk, tv];
  }
}

type Snap = { edge: number; point: LngLat; distM: number; comp: number };

/** Satu jaringan (satu gauge/tipe): graf CSR + indeks grid + komponen terhubung. */
class NetGraph {
  nx: number[] = []; ny: number[] = [];
  eu: number[] = []; ev: number[] = []; ew: number[] = []; et: number[] = []; // et: indeks track (-1 = tautan Admin)
  index = new Map<string, number>();
  grid = new Map<number, number[]>();
  adjStart!: Int32Array; adjEdge!: Int32Array; comp!: Int32Array; edgeComp!: Int32Array; penalty!: Float32Array;
  linkOfEdge = new Map<number, string>();

  node(p: LngLat) {
    const k = nkey(p); let i = this.index.get(k);
    if (i === undefined) { i = this.nx.length; this.nx.push(p[0]); this.ny.push(p[1]); this.index.set(k, i); }
    return i;
  }
  addEdge(u: number, v: number, track: number) {
    const e = this.eu.length;
    this.eu.push(u); this.ev.push(v); this.et.push(track);
    this.ew.push(distM([this.nx[u], this.ny[u]], [this.nx[v], this.ny[v]]));
    this.gridAdd(e);
    return e;
  }
  gridAdd(e: number) {
    const u = this.eu[e], v = this.ev[e];
    const x0 = Math.floor((Math.min(this.nx[u], this.nx[v]) + 180) / CELL), x1 = Math.floor((Math.max(this.nx[u], this.nx[v]) + 180) / CELL);
    const y0 = Math.floor((Math.min(this.ny[u], this.ny[v]) + 90) / CELL), y1 = Math.floor((Math.max(this.ny[u], this.ny[v]) + 90) / CELL);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const k = x * 40000 + y; const a = this.grid.get(k); if (a) a.push(e); else this.grid.set(k, [e]);
    }
  }
  project(e: number, p: LngLat): { point: LngLat; d: number } {
    const A: LngLat = [this.nx[this.eu[e]], this.ny[this.eu[e]]], B: LngLat = [this.nx[this.ev[e]], this.ny[this.ev[e]]];
    const cos = Math.cos((p[1] * Math.PI) / 180);
    const ax = A[0] * cos, dx = B[0] * cos - ax, dy = B[1] - A[1], len2 = dx * dx + dy * dy;
    const f = len2 === 0 ? 0 : Math.min(Math.max(((p[0] * cos - ax) * dx + (p[1] - A[1]) * dy) / len2, 0), 1);
    const q: LngLat = [A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f];
    return { point: q, d: distM(q, p) };
  }
  /** Ruas terdekat (satu per komponen, urut jarak). `finalized` = komponen sudah dihitung. */
  nearest(p: LngLat, maxM: number, k: number, finalized: boolean): Snap[] {
    const r = Math.max(1, Math.ceil(maxM / 111000 / CELL + 0.5));
    const cx = Math.floor((p[0] + 180) / CELL), cy = Math.floor((p[1] + 90) / CELL);
    const seen = new Set<number>(); const best = new Map<number, Snap>();
    for (let x = cx - r; x <= cx + r; x++) for (let y = cy - r; y <= cy + r; y++) {
      const a = this.grid.get(x * 40000 + y); if (!a) continue;
      for (const e of a) {
        if (seen.has(e)) continue; seen.add(e);
        const { point, d } = this.project(e, p);
        if (d > maxM) continue;
        const c = finalized ? this.edgeComp[e] : 0;
        const cur = best.get(c);
        if (!cur || d < cur.distM) best.set(c, { edge: e, point, distM: d, comp: c });
      }
    }
    return [...best.values()].sort((a, b) => a.distM - b.distM).slice(0, k);
  }
  /** Pastikan ada simpul di titik p: pakai simpul yang ada, atau belah ruas terdekat (<= maxM). */
  ensureNode(p: LngLat, maxM: number): number | null {
    const ex = this.index.get(nkey(p)); if (ex !== undefined) return ex;
    const s = this.nearest(p, maxM, 1, false)[0]; if (!s) return null;
    const e = s.edge, v0 = this.ev[e];
    const n = this.node(s.point);
    if (n === this.eu[e] || n === v0) return n;
    this.ev[e] = n; this.ew[e] = distM([this.nx[this.eu[e]], this.ny[this.eu[e]]], s.point);
    const e2 = this.addEdge(n, v0, this.et[e]);
    void e2;
    return n;
  }
  finalize() {
    const N = this.nx.length, E = this.eu.length;
    const deg = new Int32Array(N + 1);
    for (let e = 0; e < E; e++) { deg[this.eu[e] + 1]++; deg[this.ev[e] + 1]++; }
    for (let i = 0; i < N; i++) deg[i + 1] += deg[i];
    this.adjStart = deg; this.adjEdge = new Int32Array(2 * E);
    const fill = deg.slice(0, N);
    for (let e = 0; e < E; e++) { this.adjEdge[fill[this.eu[e]]++] = e; this.adjEdge[fill[this.ev[e]]++] = e; }
    // komponen terhubung (BFS)
    this.comp = new Int32Array(N).fill(-1); let c = 0; const st: number[] = [];
    for (let s = 0; s < N; s++) {
      if (this.comp[s] !== -1) continue;
      this.comp[s] = c; st.push(s);
      while (st.length) {
        const u = st.pop()!;
        for (let i = this.adjStart[u]; i < this.adjStart[u + 1]; i++) {
          const e = this.adjEdge[i], w = this.eu[e] === u ? this.ev[e] : this.eu[e];
          if (this.comp[w] === -1) { this.comp[w] = c; st.push(w); }
        }
      }
      c++;
    }
    this.edgeComp = new Int32Array(E);
    for (let e = 0; e < E; e++) this.edgeComp[e] = this.comp[this.eu[e]];
    this.penalty = new Float32Array(E).fill(1);
  }
  get components() { let m = -1; for (const c of this.comp) if (c > m) m = c; return m + 1; }
}

export type GraphStats = { networks: Record<string, { nodes: number; edges: number; components: number; tracks: number }>; links: number; skippedLinks: string[]; buildMs: number };
type Found = { coords: LngLat[]; edges: number[]; length: number; tracks: number[]; links: string[] };

export class RouteGraph {
  private nets = new Map<string, NetGraph>();
  private trackIds: string[] = []; private trackSource: (string | null)[] = []; private trackNet: string[] = [];
  private cache = new Map<string, EngineResult>();
  stats: GraphStats = { networks: {}, links: 0, skippedLinks: [], buildMs: 0 };
  constructor(public readonly datasetVersion: string) {}

  static build(tracks: GraphTrack[], links: ConfirmedLink[] = [], datasetVersion = "unversioned"): RouteGraph {
    const t0 = Date.now(); const g = new RouteGraph(datasetVersion);
    tracks.forEach((t, ti) => {
      g.trackIds.push(t.id); g.trackSource.push(t.source); g.trackNet.push(t.network);
      let ng = g.nets.get(t.network); if (!ng) { ng = new NetGraph(); g.nets.set(t.network, ng); }
      for (const line of t.lines) for (let i = 1; i < line.length; i++) {
        const a = ng.node(line[i - 1]), b = ng.node(line[i]);
        if (a !== b) ng.addEdge(a, b, ti);
      }
    });
    // tautan Admin: titik a (ujung jalur) -> titik b pada jalur lain; hanya dalam jaringan yang sama & <= linkSnapM
    const linkIds: string[] = [];
    for (const l of links) {
      let done = false;
      for (const ng of g.nets.values()) {
        const sa = ng.nearest(l.a, 5, 1, false)[0], sb = ng.nearest(l.b, ENGINE_PARAMS.linkSnapM, 1, false)[0];
        if (!sa || !sb) continue;
        const na = ng.ensureNode(l.a, 5), nb = ng.ensureNode(l.b, ENGINE_PARAMS.linkSnapM);
        if (na === null || nb === null || na === nb) continue;
        const e = ng.addEdge(na, nb, -1); ng.linkOfEdge.set(e, l.id); linkIds.push(l.id); done = true; break;
      }
      if (!done) g.stats.skippedLinks.push(l.id);
    }
    for (const [name, ng] of g.nets) {
      ng.finalize();
      const tcount = new Set<number>(); ng.et.forEach((t) => { if (t >= 0) tcount.add(t); });
      g.stats.networks[name] = { nodes: ng.nx.length, edges: ng.eu.length, components: ng.components, tracks: tcount.size };
    }
    g.stats.links = linkIds.length; g.stats.buildMs = Date.now() - t0;
    return g;
  }

  networks() { return [...this.nets.keys()]; }
  componentCount(network: string) { return this.nets.get(network)?.components ?? 0; }

  private search(ng: NetGraph, a: Snap, b: Snap, limit: number, usePenalty: boolean, ellipse = Infinity): Found | null {
    const N = ng.nx.length, va = N, vb = N + 1;
    const X = (i: number) => (i === va ? a.point[0] : i === vb ? b.point[0] : ng.nx[i]);
    const Y = (i: number) => (i === va ? a.point[1] : i === vb ? b.point[1] : ng.ny[i]);
    // tepi sementara: [to, w, trackIdx, linkId?]
    const extra = new Map<number, [number, number, number][]>();
    const add = (u: number, v: number, w: number, t: number) => {
      (extra.get(u) ?? extra.set(u, []).get(u)!).push([v, w, t]); (extra.get(v) ?? extra.set(v, []).get(v)!).push([u, w, t]);
    };
    const attach = (vi: number, s: Snap) => {
      const e = s.edge, u = ng.eu[e], v = ng.ev[e], t = ng.et[e];
      add(vi, u, distM(s.point, [ng.nx[u], ng.ny[u]]), t); add(vi, v, distM(s.point, [ng.nx[v], ng.ny[v]]), t);
    };
    attach(va, a); attach(vb, b);
    if (a.edge === b.edge) add(va, vb, distM(a.point, b.point), ng.et[a.edge]);
    const total = N + 2, dist = new Float64Array(total).fill(Infinity);
    const prev = new Int32Array(total).fill(-1), prevE = new Int32Array(total).fill(-2); // -1 = tepi sementara
    const prevT = new Int32Array(total).fill(-1);
    // heuristik A*: jarak planar lokal (sedikit diskon agar tetap admissible terhadap jarak geodesik)
    const gx = b.point[0], gy = b.point[1], kx = 111195 * Math.cos((gy * Math.PI) / 180) * 0.995, ky = 110500;
    const h = (i: number) => Math.hypot((X(i) - gx) * kx, (Y(i) - gy) * ky);
    const ax = a.point[0], ay = a.point[1];
    // elips pencarian: lintasan nyata >= jarak lurus a->v + v->b, jadi simpul di luar elips tak mungkin masuk batas panjang
    const outside = (i: number) => ellipse < Infinity && Math.hypot((X(i) - ax) * kx, (Y(i) - ay) * ky) + h(i) > ellipse;
    dist[va] = 0; const heap = new Heap(); heap.push(h(va), va);
    while (heap.size) {
      const [, u] = heap.pop(); const du = dist[u];
      if (u === vb) break;
      if (du > limit) return null;
      const relax = (v: number, w: number, e: number, t: number) => {
        const nd = du + w;
        if (nd < dist[v] && !outside(v)) { dist[v] = nd; prev[v] = u; prevE[v] = e; prevT[v] = t; heap.push(nd + h(v), v); }
      };
      if (u < N) for (let i = ng.adjStart[u]; i < ng.adjStart[u + 1]; i++) {
        const e = ng.adjEdge[i], v = ng.eu[e] === u ? ng.ev[e] : ng.eu[e];
        relax(v, ng.ew[e] * (usePenalty ? ng.penalty[e] : 1), e, ng.et[e]);
      }
      const ex = extra.get(u); if (ex) for (const [v, w, t] of ex) relax(v, w, -1, t);
    }
    if (!Number.isFinite(dist[vb]) || dist[vb] > limit) return null;
    const coords: LngLat[] = [], edges: number[] = [], tracks = new Set<number>(), links = new Set<string>();
    let length = 0;
    for (let v = vb; v !== -1; v = prev[v]) {
      const p: LngLat = [X(v), Y(v)]; const l = coords[coords.length - 1];
      if (!l || l[0] !== p[0] || l[1] !== p[1]) coords.push(p);
      if (prev[v] !== -1) {
        const e = prevE[v];
        if (e >= 0) { edges.push(e); length += ng.ew[e]; const lk = ng.linkOfEdge.get(e); if (lk) links.add(lk); }
        else length += distM([X(v), Y(v)], [X(prev[v]), Y(prev[v])]);
        if (prevT[v] >= 0) tracks.add(prevT[v]);
      }
    }
    coords.reverse(); edges.reverse();
    return { coords, edges, length, tracks: [...tracks], links: [...links] };
  }

  private bboxOf(a: Endpoint, b: Endpoint) {
    if (a.lng == null || a.lat == null || b.lng == null || b.lat == null) return { type: "Polygon" as const, coordinates: [[[0, 0], [0, 0], [0, 0], [0, 0], [0, 0]] as LngLat[]] };
    const sx = Math.abs(a.lng - b.lng), sy = Math.abs(a.lat - b.lat), pad = Math.max(0.03, 0.6 * Math.max(sx, sy));
    const x0 = Math.min(a.lng, b.lng) - pad, y0 = Math.min(a.lat, b.lat) - pad, x1 = Math.max(a.lng, b.lng) + pad, y1 = Math.max(a.lat, b.lat) + pad;
    return { type: "Polygon" as const, coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]] as LngLat[]] };
  }

  /** Rute stasiun->stasiun. `network` = batasi satu jaringan; tanpa itu dicoba semua jaringan (jaringan tak pernah dicampur). */
  route(from: Endpoint, to: Endpoint, opts: { network?: string; params?: Partial<EngineParams>; cache?: boolean } = {}): EngineResult {
    const P: EngineParams = { ...ENGINE_PARAMS, ...opts.params };
    const ck = `${from.id}@${from.lng?.toFixed(6)},${from.lat?.toFixed(6)}|${to.id}@${to.lng?.toFixed(6)},${to.lat?.toFixed(6)}|${opts.network ?? "*"}|${this.datasetVersion}`;
    if (opts.cache !== false && !opts.params) { const c = this.cache.get(ck); if (c) { this.cache.delete(ck); this.cache.set(ck, c); return c; } }
    const res = this.compute(from, to, opts.network, P);
    if (opts.cache !== false && !opts.params) { this.cache.set(ck, res); if (this.cache.size > 2000) this.cache.delete(this.cache.keys().next().value!); }
    return res;
  }

  private compute(from: Endpoint, to: Endpoint, only: string | undefined, P: EngineParams): EngineResult {
    const base = {
      from: from.id, to: to.id, fromPublicId: from.publicId ?? null, toPublicId: to.publicId ?? null, bbox: this.bboxOf(from, to),
      trackIds: [] as string[], sourceIds: [] as string[], linkIds: [] as string[], alternatives: [] as Alternative[],
      networkVersion: this.datasetVersion, algorithm: ENGINE_VERSION, params: P,
    };
    const fail = (status: "unmatched" | "needs_review", reason: EngineReason, detail: Record<string, unknown> = {}, extra: Partial<EngineResult> = {}): EngineResult =>
      ({ ...base, status, resolution: status === "needs_review" && reason === "AMBIGUOUS" ? "ambiguous" : "unresolved", reason, detail, ...extra });
    if (from.lng == null || from.lat == null) return fail("unmatched", "NO_COORDS_FROM");
    if (to.lng == null || to.lat == null) return fail("unmatched", "NO_COORDS_TO");
    const names = [...this.nets.keys()].filter((n) => !only || n === only).sort((x, y) => (x === "conventional_1067" ? -1 : y === "conventional_1067" ? 1 : x.localeCompare(y)));
    if (!names.length) return fail("unmatched", "NO_TRACK_DATA", only ? { network: only } : {});
    const pa: LngLat = [from.lng, from.lat], pb: LngLat = [to.lng, to.lat];
    const snapA = new Map<string, Snap[]>(), snapB = new Map<string, Snap[]>();
    for (const n of names) {
      const ng = this.nets.get(n)!;
      const sa = ng.nearest(pa, P.snapMaxM, P.snapCandidates, true), sb = ng.nearest(pb, P.snapMaxM, P.snapCandidates, true);
      if (sa.length) snapA.set(n, sa); if (sb.length) snapB.set(n, sb);
    }
    const both = names.filter((n) => snapA.has(n) && snapB.has(n));
    if (!both.length) {
      if (snapA.size && snapB.size) return fail("unmatched", "NO_PATH", { cause: "NETWORK_MISMATCH", fromNetworks: [...snapA.keys()], toNetworks: [...snapB.keys()] });
      return fail("unmatched", snapA.size ? "TO_NOT_ON_TRACK" : "FROM_NOT_ON_TRACK", { networksChecked: names });
    }
    let reachableSomewhere = false; let implausible: EngineResult | null = null;
    for (const n of both) {
      const ng = this.nets.get(n)!;
      let best: { a: Snap; b: Snap; f: Found; straight: number } | null = null;
      for (const a of snapA.get(n)!) for (const b of snapB.get(n)!) {
        if (a.comp !== b.comp) continue; // komponen berbeda = pasti tidak tersambung (tanpa Dijkstra)
        reachableSomewhere = true;
        const straight = Math.max(distM(a.point, b.point), 1);
        const f = this.search(ng, a, b, straight * P.hardDetour + 1, false);
        if (f && (!best || f.length + a.distM + b.distM < best.f.length + best.a.distM + best.b.distM)) best = { a, b, f, straight };
      }
      if (!best) continue;
      const { a, b, f, straight } = best;
      const simple = simplifyPath(f.coords, P.simplifyM);
      const lengthM = pathLength(simple), detourRatio = f.length / straight;
      const tIds = f.tracks.map((t) => this.trackIds[t]);
      const sIds = [...new Set(f.tracks.map((t) => this.trackSource[t]).filter((s): s is string => !!s))];
      const ok: Partial<EngineResult> = {
        path: { type: "LineString", coordinates: simple }, lengthM, straightM: straight, detourRatio, snapFromM: a.distM, snapToM: b.distM,
        trackIds: tIds, sourceIds: sIds, linkIds: f.links, network: n,
      };
      const detail: Record<string, unknown> = { network: n, snapCandidates: snapA.get(n)!.length * snapB.get(n)!.length };
      if (f.links.length) detail.viaConfirmedLinks = f.links;
      if (detourRatio > P.warnDetour) { implausible = fail("needs_review", "PATH_IMPLAUSIBLE", detail, ok); continue; }
      const alts = this.alternatives(ng, a, b, f, P);
      const ambiguous = alts.some((x) => x.divergence >= P.ambiguityShare);
      const withAlts = { ...ok, alternatives: alts };
      if (ambiguous) return fail("needs_review", "AMBIGUOUS", { ...detail, alternativeCount: alts.length }, withAlts);
      return { ...base, ...withAlts, status: "matched", resolution: "resolved", detail } as EngineResult;
    }
    if (implausible) return implausible;
    return fail("unmatched", "NO_PATH", { cause: reachableSomewhere ? "NO_PATH_WITHIN_LIMIT" : "DISCONNECTED_COMPONENTS", networksTried: both });
  }

  /** Alternatif via penalti ruas: lintasan lain yang berbeda nyata dan tidak terlalu panjang. */
  private alternatives(ng: NetGraph, a: Snap, b: Snap, main: Found, P: EngineParams): Alternative[] {
    const out: Alternative[] = []; const touched: number[] = []; const accepted: LngLat[][] = [main.coords];
    const bump = (edges: number[]) => { for (const e of edges) { if (ng.penalty[e] === 1) touched.push(e); ng.penalty[e] *= P.altPenalty; } };
    bump(main.edges);
    const ban = (e: number) => { if (ng.penalty[e] === 1) touched.push(e); ng.penalty[e] = Math.max(ng.penalty[e], P.altPenalty * 4); };
    ban(a.edge); ban(b.edge);
    const limit = main.length * P.ambiguityLength;
    try {
      for (let i = 0; i < P.maxAlternatives; i++) {
        const f = this.search(ng, a, b, limit * P.altPenalty * 2, true, limit * 1.02);
        if (!f || f.length > limit) break;
        // jarak dari SEMUA lintasan yang sudah diterima: alternatif harus berbeda dari masing-masing
        const div = Math.min(...accepted.map((m) => divergenceShare(f.coords, m, P.ambiguitySepM)));
        bump(f.edges);
        if (div < P.ambiguityShare) continue;
        accepted.push(f.coords);
        out.push({ lengthM: f.length, path: simplifyPath(f.coords, P.simplifyM), trackIds: f.tracks.map((t) => this.trackIds[t]), divergence: div });
      }
    } finally { for (const e of touched) ng.penalty[e] = 1; }
    return out;
  }
}

/** Douglas–Peucker dalam meter (proyeksi lokal). Ujung selalu dipertahankan; simpangan maksimum <= tolM. */
export function simplifyPath(p: LngLat[], tolM: number): LngLat[] {
  if (p.length <= 2 || tolM <= 0) return p;
  const lat0 = (p[0][1] * Math.PI) / 180, kx = 111320 * Math.cos(lat0), ky = 110574;
  const X = (i: number) => p[i][0] * kx, Y = (i: number) => p[i][1] * ky;
  const keep = new Uint8Array(p.length); keep[0] = keep[p.length - 1] = 1;
  const st: [number, number][] = [[0, p.length - 1]];
  while (st.length) {
    const [s, e] = st.pop()!; let dm = 0, di = -1;
    const dx = X(e) - X(s), dy = Y(e) - Y(s), l2 = dx * dx + dy * dy;
    for (let i = s + 1; i < e; i++) {
      const t = l2 === 0 ? 0 : Math.min(Math.max(((X(i) - X(s)) * dx + (Y(i) - Y(s)) * dy) / l2, 0), 1);
      const d = Math.hypot(X(i) - (X(s) + t * dx), Y(i) - (Y(s) + t * dy));
      if (d > dm) { dm = d; di = i; }
    }
    if (dm > tolM && di !== -1) { keep[di] = 1; st.push([s, di], [di, e]); }
  }
  return p.filter((_, i) => keep[i]);
}

/** Versi dataset graf: ditentukan oleh isi (id + versi tiap jalur). Sama isi -> sama versi. */
export function datasetVersionOf(tracks: { id: string; v?: string | number | null }[], linkIds: string[] = []): string {
  let h = 2166136261 >>> 0; const mix = (s: string) => { for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } };
  for (const t of [...tracks].sort((x, y) => (x.id < y.id ? -1 : 1))) { mix(t.id); mix(String(t.v ?? "")); }
  for (const l of [...linkIds].sort()) mix("L" + l);
  return `n${tracks.length}-l${linkIds.length}-${h.toString(16).padStart(8, "0")}`;
}
