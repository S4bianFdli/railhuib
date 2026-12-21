import { matchPair, divergenceShare, type TrackFeature, type MatchInput } from "../../src/lib/routes/match";
import { validateTripSequence } from "../../src/lib/routes/trip-validation";
import type { LngLat } from "../../src/lib/sim/route";

const t: [string, boolean][] = [];
const ok = (n: string, v: boolean) => t.push([n, v]);
const A = "00000000-0000-0000-0000-00000000000a", B = "00000000-0000-0000-0000-00000000000b";
const feat = (id: string, ...lines: LngLat[][]): TrackFeature => ({ id, source: "src1", lines });
const base = (features: TrackFeature[], over: Partial<MatchInput> = {}): MatchInput => ({
  from: A, to: B, a: { lng: 107.0, lat: -7.0 }, b: { lng: 107.1, lat: -7.0 }, features, truncated: false, ...over,
});

// 1. rute valid (dua feature tersambung)
let r = matchPair(base([feat("t1", [[107, -7], [107.05, -7]]), feat("t2", [[107.05, -7], [107.1, -7]])]));
ok("valid: matched", r.status === "matched" && !r.reason);
ok("valid: path mengikuti geometri (3 titik, tanpa titik buatan)", r.path?.coordinates.length === 3);
ok("valid: track id tercatat", r.trackIds.length === 2 && r.sourceIds.length === 1);
ok("valid: detour ~1", (r.detourRatio ?? 0) > 0.99 && (r.detourRatio ?? 9) < 1.05);
ok("valid: sudut pandang from->to (mulai di A, akhir di B)", r.path!.coordinates[0][0] === 107 && r.path!.coordinates.at(-1)![0] === 107.1);

// 2. stasiun menempel di tengah ruas (bukan simpul)
r = matchPair(base([feat("t1", [[107, -7], [107.1, -7]])], { a: { lng: 107.02, lat: -7.0001 }, b: { lng: 107.08, lat: -6.9999 } }));
ok("tengah ruas: matched dengan titik tempel", r.status === "matched" && r.path!.coordinates.length === 2 && (r.snapFromM ?? 0) > 5);

// 3. stasiun jauh dari jalur
r = matchPair(base([feat("t1", [[107, -7], [107.1, -7]])], { b: { lng: 107.1, lat: -6.95 } }));
ok("stasiun tujuan di luar jalur -> unmatched TO_NOT_ON_TRACK", r.status === "unmatched" && r.reason === "TO_NOT_ON_TRACK" && !r.path);
r = matchPair(base([feat("t1", [[107, -7], [107.1, -7]])], { a: { lng: 107.0, lat: -6.95 } }));
ok("stasiun asal di luar jalur -> FROM_NOT_ON_TRACK", r.reason === "FROM_NOT_ON_TRACK");

// 4. koordinat hilang
r = matchPair(base([feat("t1", [[107, -7], [107.1, -7]])], { a: { lng: null, lat: null } }));
ok("tanpa koordinat asal -> NO_COORDS_FROM", r.status === "unmatched" && r.reason === "NO_COORDS_FROM");
r = matchPair(base([feat("t1", [[107, -7], [107.1, -7]])], { b: { lng: null, lat: null } }));
ok("tanpa koordinat tujuan -> NO_COORDS_TO", r.reason === "NO_COORDS_TO");

// 5. jalur terputus (celah di tengah) -> tidak ada garis lurus pengganti
r = matchPair(base([feat("t1", [[107, -7], [107.04, -7]]), feat("t2", [[107.06, -7], [107.1, -7]])]));
ok("jalur putus: unmatched NO_PATH tanpa path", r.status === "unmatched" && r.reason === "NO_PATH" && r.path === undefined);

// 6. tidak ada data track
r = matchPair(base([]));
ok("tanpa track -> NO_TRACK_DATA", r.reason === "NO_TRACK_DATA");
r = matchPair(base([], { truncated: true }));
ok("data track terpotong -> needs_review TRACKS_TRUNCATED tanpa path", r.status === "needs_review" && r.reason === "TRACKS_TRUNCATED" && !r.path);

// 7. jalan memutar tak wajar (hanya terhubung lewat jalur melingkar jauh)
r = matchPair(base([feat("t1", [[107, -7], [107, -7.1], [107.1, -7.1], [107.1, -7]])]));
ok("memutar 3x jarak lurus -> needs_review PATH_IMPLAUSIBLE + kandidat path", r.status === "needs_review" && r.reason === "PATH_IMPLAUSIBLE" && !!r.path);
r = matchPair(base([feat("t1", [[107, -7], [107, -7.5], [107.1, -7.5], [107.1, -7]])]));
ok("memutar >8x -> unmatched NO_PATH", r.status === "unmatched" && r.reason === "NO_PATH");

// 8. rute ambigu: dua jalur berbeda (utara & selatan) dengan panjang mirip
r = matchPair(base([feat("t1", [[107, -7], [107.05, -6.99], [107.1, -7]]), feat("t2", [[107, -7], [107.05, -7.0105], [107.1, -7]])]));
ok("dua jalur alternatif jauh -> needs_review AMBIGUOUS dengan path utama", r.status === "needs_review" && r.reason === "AMBIGUOUS" && !!r.path);

// 9. jalur paralel (double track) berdekatan BUKAN ambigu
r = matchPair(base([feat("t1", [[107, -7], [107.05, -7], [107.1, -7]]), feat("t2", [[107, -7.0003], [107.05, -7.0003], [107.1, -7.0003]])]));
ok("jalur ganda sejajar ~33 m: matched (tidak ambigu)", r.status === "matched");

// 10. alternatif jauh lebih panjang bukan ambigu
r = matchPair(base([feat("t1", [[107, -7], [107.1, -7]]), feat("t2", [[107, -7], [107.05, -6.97], [107.1, -7]])]));
ok("alternatif >1,25x lebih panjang: matched", r.status === "matched");

// 11. divergenceShare
ok("divergenceShare sama persis = 0", divergenceShare([[107, -7], [107.1, -7]], [[107, -7], [107.1, -7]], 80) === 0);
ok("divergenceShare menjauh = ~1", divergenceShare([[107, -7.01], [107.1, -7.01]], [[107, -7], [107.1, -7]], 80) > 0.99);

// 12. determinisme
const f = [feat("t1", [[107, -7], [107.05, -7]]), feat("t2", [[107.05, -7], [107.1, -7]])];
ok("deterministik", JSON.stringify(matchPair(base(f))) === JSON.stringify(matchPair(base(f))));

// 13. validasi urutan perjalanan
const mk = (id: string, lng: number | null, lat: number | null, arr: number | null, dep: number | null) => ({ station: id, name: id, lng, lat, arr, dep });
let v = validateTripSequence([mk("X", 107, -7, null, 0), mk("Y", 107.1, -7, 600, 660), mk("Z", 107.2, -7, 1200, null)]);
ok("urutan wajar: tanpa isu", v.issues.length === 0);
v = validateTripSequence([mk("X", 107, -7, null, 0), mk("X", 107, -7, 100, 100)]);
ok("stasiun berurutan sama terdeteksi", v.issues.some((i) => i.code === "CONSECUTIVE_DUPLICATE"));
v = validateTripSequence([mk("X", 107, -7, null, 0), mk("Y", 107.1, -7, 600, 660), mk("X", 107, -7, 1300, null)]);
ok("stasiun berulang terdeteksi", v.issues.some((i) => i.code === "STATION_REPEAT"));
v = validateTripSequence([mk("X", 107, -7, null, 0), mk("Y", 108, -7, 300, null)]);
ok("kecepatan mustahil terdeteksi", v.issues.some((i) => i.code === "IMPLAUSIBLE_SPEED"));
v = validateTripSequence([mk("X", null, null, null, 0), mk("Y", 107.1, -7, 600, null)]);
ok("leg tanpa koordinat dihitung, bukan error kecepatan", v.legsWithoutCoords === 1 && !v.issues.some((i) => i.code === "IMPLAUSIBLE_SPEED"));

let fail = 0;
for (const [n, v2] of t) { console.log(`${v2 ? "PASS" : "FAIL"}  ${n}`); if (!v2) fail++; }
console.log(`\n${t.length - fail}/${t.length} lulus`);
process.exit(fail ? 1 : 0);
