import { trainStateAt, type SimStop } from "../../src/lib/sim/position";
import { buildGraph, distM, pathLength, pointAlong, resolveSegment, type LngLat } from "../../src/lib/sim/route";

const t: [string, boolean][] = [];
const ok = (n: string, v: boolean) => t.push([n, v]);
const st = (seq: number, arr: number | null, dep: number | null): SimStop => ({ seq, station: `STA-000${seq}`, name: `S${seq}`, lng: null, lat: null, arr, dep });

// --- waktu ---
const stops = [st(1, null, 1000), st(2, 1600, 1660), st(3, null, 2000), st(4, 2600, null), st(5, null, null)];
ok("sebelum berangkat", trainStateAt(stops, 999).kind === "not_started");
ok("di stasiun asal saat berangkat", JSON.stringify(trainStateAt(stops, 1000)) === '{"kind":"at_station","stopIndex":0}');
const b = trainStateAt(stops, 1300);
ok("di antara 1 dan 2, fraksi 0,5", b.kind === "between" && b.from === 0 && b.to === 1 && Math.abs(b.fraction - 0.5) < 1e-9);
ok("berhenti di stasiun 2 selama dwell", JSON.stringify(trainStateAt(stops, 1630)) === '{"kind":"at_station","stopIndex":1}');
const c = trainStateAt(stops, 1830);
ok("lewat stasiun 3 (hanya waktu lewat) -> antara 2 dan 3", c.kind === "between" && c.from === 1 && c.to === 2 && Math.abs(c.fraction - 0.5) < 1e-9);
ok("perhentian tanpa waktu dilewati sebagai titik waktu", trainStateAt(stops, 2650).kind === "finished");
ok("tiba di tujuan terakhir berwaktu", trainStateAt(stops, 2600).kind === "at_station");
ok("kurang dari 2 titik waktu -> tidak disimulasikan", trainStateAt([st(1, null, null), st(2, null, 5)], 5).kind === "not_started");
const night = [st(1, null, 85000), st(2, 90000, null)];
ok("lewat tengah malam (detik >86400)", trainStateAt(night, 86400 + 100).kind === "between");

// --- rute ---
// jalur lurus A(107,-7)—B(107.05,-7)—C(107.1,-7) dan cabang terpisah (tidak tersambung) D—E
const line1: LngLat[] = [[107, -7], [107.05, -7], [107.1, -7]];
const lineIsland: LngLat[] = [[108, -7], [108.05, -7]];
const g = buildGraph([line1, lineIsland]);
const r1 = resolveSegment(g, [107.0, -7.0001], [107.1, -7.0001]);
ok("rute di atas jalur", r1.status === "resolved" && Math.abs(r1.lengthM - distM([107, -7], [107.1, -7])) < 50);
ok("graf tidak berubah setelah resolusi", g.nodes.length === 5 && g.adj.every((a) => a.every((e) => e.to < 5)));
const r2 = resolveSegment(g, [107.0, -7.0], [108.0, -7.0]);
ok("jalur tidak tersambung -> unresolved NO_PATH (tidak dikarang)", r2.status === "unresolved" && r2.reason === "NO_PATH");
const r3 = resolveSegment(g, [107.0, -6.9], [107.1, -7.0]);
ok("stasiun jauh dari jalur -> NOT_ON_TRACK", r3.status === "unresolved" && r3.reason === "NOT_ON_TRACK");
ok("tanpa koordinat -> NO_COORDS", resolveSegment(g, null, [107, -7]).status === "unresolved");
// jalan memutar: dua stasiun dekat tapi hanya terhubung lewat lingkaran besar
const loop: LngLat[] = [[107.0, -7.0], [107.0, -7.3], [107.3, -7.3], [107.3, -7.0], [107.0, -7.0005]];
const gl = buildGraph([loop.slice(0, 4), [[107.3, -7.0], [107.0001, -7.0005]]]);
const r4 = resolveSegment(gl, [107.0, -7.0], [107.0001, -7.0005], { snapMaxM: 100 });
ok("lintasan terlalu memutar -> PATH_IMPLAUSIBLE", r4.status === "unresolved" && r4.reason === "PATH_IMPLAUSIBLE");
// titik pada ruas yang sama
const r5 = resolveSegment(g, [107.01, -7.0], [107.03, -7.0]);
ok("dua stasiun pada ruas yang sama", r5.status === "resolved" && Math.abs(r5.lengthM - distM([107.01, -7], [107.03, -7])) < 30);
// pointAlong
if (r1.status === "resolved") {
  const mid = pointAlong(r1.path, 0.5);
  ok("pointAlong 0,5 di tengah", Math.abs(mid[0] - 107.05) < 0.002);
  const ends = pointAlong(r1.path, 1);
  ok("pointAlong 1 di ujung", distM(ends, r1.path[r1.path.length - 1]) < 1 && pathLength(r1.path) > 0);
}

let f = 0; for (const [n, v] of t) { console.log((v ? "PASS " : "FAIL ") + n); if (!v) f++; }
console.log(f ? `${f} GAGAL` : `semua ${t.length} lulus`);
process.exit(f ? 1 : 0);
