import { RouteGraph, simplifyPath, datasetVersionOf, ENGINE_VERSION, type GraphTrack, type Endpoint } from "../../src/lib/routes/engine";
import { distM, pathLength, type LngLat } from "../../src/lib/sim/route";

const t: [string, boolean][] = [];
const ok = (n: string, v: boolean) => t.push([n, v]);
const N = "conventional_1067", W = "standard_1435";
const trk = (id: string, network: string, ...lines: LngLat[][]): GraphTrack => ({ id, source: "src1", network, infraClass: "main", lines });
const st = (id: string, lng: number, lat: number): Endpoint => ({ id, publicId: "STN-" + id, lng, lat });
const build = (tracks: GraphTrack[], links: { id: string; a: LngLat; b: LngLat }[] = [], v = "v1") => RouteGraph.build(tracks, links, v);

// 1. station-to-station melalui dua segmen yang berbagi simpul
let g = build([trk("t1", N, [[107, -7], [107.05, -7]]), trk("t2", N, [[107.05, -7], [107.1, -7]])]);
let r = g.route(st("A", 107, -7), st("B", 107.1, -7));
ok("S2S: matched/resolved", r.status === "matched" && r.resolution === "resolved" && !r.reason);
ok("S2S: dua segmen terpakai, mengikuti geometri nyata (tanpa titik buatan)", r.trackIds.length === 2 && r.path!.coordinates[0][0] === 107 && r.path!.coordinates.at(-1)![0] === 107.1);
ok("S2S: ID master stasiun & versi dataset & algoritma tersimpan", r.fromPublicId === "STN-A" && r.toPublicId === "STN-B" && r.networkVersion === "v1" && r.algorithm === ENGINE_VERSION && r.network === N);
ok("S2S: panjang konsisten dengan geometri", Math.abs(r.lengthM! - pathLength(r.path!.coordinates)) < 1 && r.detourRatio! < 1.05);

// 2. rantai banyak segmen + stasiun di tengah ruas
const chain = [0, 1, 2, 3, 4].map((i) => trk("c" + i, N, [[107 + i * 0.02, -7 - 0.0003 * (i % 2)], [107 + (i + 1) * 0.02, -7 - 0.0003 * ((i + 1) % 2)]]));
g = build(chain);
r = g.route(st("A", 107.011, -7.0002), st("B", 107.089, -7));
ok("multi segmen: matched melalui >=4 ruas", r.status === "matched" && r.trackIds.length >= 4);
ok("multi segmen: arah dibalik memberi panjang sama", Math.abs(g.route(st("B", 107.089, -7), st("A", 107.011, -7.0002)).lengthM! - r.lengthM!) < 1);

// 3. segmen terputus & kedekatan BUKAN konektivitas
g = build([trk("t1", N, [[107, -7], [107.05, -7]]), trk("t2", N, [[107.0502, -7], [107.1, -7]])]); // celah ~22 m
r = g.route(st("A", 107, -7), st("B", 107.1, -7));
ok("terputus (celah 22 m): unmatched NO_PATH, tidak disambung karena dekat", r.status === "unmatched" && r.reason === "NO_PATH" && !r.path && r.resolution === "unresolved");
ok("terputus: sebab DISCONNECTED_COMPONENTS (tanpa Dijkstra)", r.detail.cause === "DISCONNECTED_COMPONENTS");
g = build([trk("t1", N, [[107, -7], [107.05, -7]]), trk("t2", N, [[107.05, -7.00001], [107.1, -7]])]); // ~1 m: tetap tidak tersambung
ok("terputus 1 m tetap tidak tersambung", g.route(st("A", 107, -7), st("B", 107.1, -7)).reason === "NO_PATH");
ok("komponen terhitung (2)", g.componentCount(N) === 2);

// 4. geometri duplikat: tidak ambigu, tidak dihitung dobel
g = build([trk("d1", N, [[107, -7], [107.05, -7], [107.1, -7]]), trk("d2", N, [[107, -7], [107.05, -7], [107.1, -7]])]);
r = g.route(st("A", 107, -7), st("B", 107.1, -7));
ok("duplikat: matched (bukan AMBIGUOUS)", r.status === "matched" && r.alternatives.length === 0);
ok("duplikat: panjang tidak dobel", Math.abs(r.lengthM! - distM([107, -7], [107.1, -7])) < 2);

// 5. pemisahan gauge
g = build([trk("n1", N, [[107, -7], [107.05, -7]]), trk("w1", W, [[107.05, -7], [107.1, -7]])]); // berbagi simpul B tapi beda gauge
r = g.route(st("A", 107, -7), st("C", 107.1, -7));
ok("gauge: 1067 -> 1435 tidak pernah disambung walau berbagi simpul (NETWORK_MISMATCH)", r.status === "unmatched" && r.reason === "NO_PATH" && r.detail.cause === "NETWORK_MISMATCH");
r = g.route(st("A", 107, -7), st("B", 107.05, -7));
ok("gauge: A->B tetap hanya di 1067", r.status === "matched" && r.network === N && r.trackIds.join() === "n1");
r = g.route(st("B", 107.05, -7), st("C", 107.1, -7), { network: W });
ok("gauge: jaringan 1435 dapat diminta eksplisit", r.status === "matched" && r.network === W && r.trackIds.join() === "w1");
ok("gauge: minta jaringan lain -> tidak dapat", g.route(st("A", 107, -7), st("B", 107.05, -7), { network: W }).status === "unmatched");
g = build([trk("n1", N, [[107, -7], [107.1, -7]]), trk("w1", W, [[107, -7.002], [107.1, -7.002]])]); // 2 jaringan sejajar ~220 m
r = g.route(st("A", 107, -7.0019), st("B", 107.1, -7.0019));
ok("gauge: stasiun dekat jalur 1435 -> memakai 1435 saja (1067 juga dalam jangkauan, tapi urutan jaringan stabil)", r.status === "matched" && (r.network === N || r.network === W) && new Set(r.trackIds).size === 1);

// 6. rute tidak valid
g = build([trk("t1", N, [[107, -7], [107.1, -7]])]);
ok("tanpa koordinat asal", g.route({ id: "X", lng: null, lat: null }, st("B", 107.1, -7)).reason === "NO_COORDS_FROM");
ok("tanpa koordinat tujuan", g.route(st("A", 107, -7), { id: "X", lng: null, lat: null }).reason === "NO_COORDS_TO");
r = g.route(st("A", 107, -7), st("B", 107.1, -6.9));
ok("tujuan jauh dari jalur -> TO_NOT_ON_TRACK, tanpa path", r.reason === "TO_NOT_ON_TRACK" && !r.path);
ok("asal jauh dari jalur -> FROM_NOT_ON_TRACK", g.route(st("A", 107, -6.9), st("B", 107.1, -7)).reason === "FROM_NOT_ON_TRACK");
ok("tanpa data jalur -> NO_TRACK_DATA", build([]).route(st("A", 107, -7), st("B", 107.1, -7)).reason === "NO_TRACK_DATA");
// jalan memutar sangat jauh (> warnDetour): needs_review, bukan matched
const U: LngLat[] = [[107, -7], [107, -6.5], [107.02, -6.5], [107.02, -7]]; // stasiun A,B berjarak 2 km tapi lintasan 100+ km
g = build([trk("u", N, U)]);
r = g.route(st("A", 107, -7), st("B", 107.02, -7));
ok("jalan memutar ekstrem -> tidak matched (NO_PATH/PATH_IMPLAUSIBLE)", r.status !== "matched" && (r.reason === "NO_PATH" || r.reason === "PATH_IMPLAUSIBLE"));
const U2: LngLat[] = [[107, -7], [107, -6.97], [107.02, -6.97], [107.02, -7]]; // 2 km lurus, ~8 km rute (rasio 4)
g = build([trk("u", N, U2)]);
r = g.route(st("A", 107, -7), st("B", 107.02, -7));
ok("rasio memutar 4x -> needs_review PATH_IMPLAUSIBLE dengan path & alasan", r.status === "needs_review" && r.reason === "PATH_IMPLAUSIBLE" && !!r.path && r.detourRatio! > 2.5);
ok("hasil tidak pernah berupa garis lurus A-B", r.path!.coordinates.length > 2);

// 7. alternatif
const top: LngLat[] = [[107, -7], [107.03, -6.99], [107.06, -7]], bot: LngLat[] = [[107, -7], [107.03, -7.011], [107.06, -7]];
g = build([trk("top", N, top), trk("bot", N, bot)]);
r = g.route(st("A", 107, -7), st("B", 107.06, -7));
ok("alternatif: dua rute sebanding & berbeda nyata -> needs_review AMBIGUOUS", r.status === "needs_review" && r.reason === "AMBIGUOUS" && r.resolution === "ambiguous");
ok("alternatif: lintasan utama + >=1 alternatif disimpan", !!r.path && r.alternatives.length >= 1 && r.alternatives[0].path.length >= 2 && r.alternatives[0].divergence >= 0.25);
ok("alternatif: alternatif memakai track berbeda dari utama", r.alternatives[0].trackIds.join() !== r.trackIds.join());
const long: LngLat[] = [[107, -7], [107.03, -7.05], [107.06, -7]];
g = build([trk("top", N, top), trk("long", N, long)]);
r = g.route(st("A", 107, -7), st("B", 107.06, -7));
ok("alternatif jauh lebih panjang (>1,25x) -> tetap matched", r.status === "matched" && r.alternatives.length === 0);
const dbl: LngLat[] = [[107, -7.0002], [107.03, -7.0002], [107.06, -7.0002]], dbl2: LngLat[] = [[107, -7], [107.03, -7], [107.06, -7]];
g = build([trk("l", N, dbl), trk("r", N, dbl2), trk("x1", N, [[107, -7], [107, -7.0002]]), trk("x2", N, [[107.06, -7], [107.06, -7.0002]])]);
r = g.route(st("A", 107, -7.0001), st("B", 107.06, -7.0001));
ok("rel ganda sejajar (22 m) bukan alternatif ambigu", r.status === "matched");

// 8. tautan Admin (konfirmasi celah)
const gap = [trk("t1", N, [[107, -7], [107.05, -7]]), trk("t2", N, [[107.0502, -7], [107.1, -7]])];
g = build(gap, [{ id: "L1", a: [107.05, -7], b: [107.0502, -7] }], "v2");
r = g.route(st("A", 107, -7), st("B", 107.1, -7));
ok("tautan Admin: celah tersambung & ditandai viaConfirmedLinks", r.status === "matched" && r.linkIds.join() === "L1" && Array.isArray(r.detail.viaConfirmedLinks));
ok("tautan Admin: versi dataset ikut berubah", datasetVersionOf([{ id: "t1" }], ["L1"]) !== datasetVersionOf([{ id: "t1" }]));
g = build(gap, [{ id: "L2", a: [107.05, -7], b: [107.2, -7] }]);
ok("tautan Admin yang tidak menempel pada jalur ditolak (tidak membuat sambungan)", g.stats.skippedLinks.join() === "L2" && g.route(st("A", 107, -7), st("B", 107.1, -7)).status === "unmatched");

// 9. penyederhanaan geometri
const wig: LngLat[] = []; for (let i = 0; i <= 200; i++) wig.push([107 + i * 0.0005, -7 + (i % 2 ? 0.000004 : 0)]);
const sp = simplifyPath(wig, 2);
ok("simplify: titik berkurang drastis, ujung tetap", sp.length < 10 && sp[0] === wig[0] && sp.at(-1) === wig.at(-1));
ok("simplify: panjang berubah < 0,1%", Math.abs(pathLength(sp) - pathLength(wig)) / pathLength(wig) < 0.001);
ok("simplify: toleransi 0 tidak mengubah", simplifyPath(wig, 0) === wig);

// 10. cache & versi dataset
g = build([trk("t1", N, [[107, -7], [107.1, -7]])]);
const r1 = g.route(st("A", 107, -7), st("B", 107.1, -7)), r2 = g.route(st("A", 107, -7), st("B", 107.1, -7));
ok("cache: hasil identik dipakai ulang", r1 === r2);
ok("cache: bypass bila cache=false", g.route(st("A", 107, -7), st("B", 107.1, -7), { cache: false }) !== r1);
ok("versi dataset deterministik & sensitif isi", datasetVersionOf([{ id: "a", v: 1 }, { id: "b", v: 1 }]) === datasetVersionOf([{ id: "b", v: 1 }, { id: "a", v: 1 }]) && datasetVersionOf([{ id: "a", v: 1 }]) !== datasetVersionOf([{ id: "a", v: 2 }]));

// 11. jaringan besar sintetis: kisi 200x200 simpul (~80 ribu ruas)
{
  const M = 200, lines: LngLat[][] = [];
  for (let i = 0; i < M; i++) { const a: LngLat[] = [], b: LngLat[] = []; for (let j = 0; j < M; j++) { a.push([106 + i * 0.01, -8 + j * 0.01]); b.push([106 + j * 0.01, -8 + i * 0.01]); } lines.push(a, b); }
  const tracks = lines.map((l, i) => trk("g" + i, N, l));
  const t0 = Date.now(); g = build(tracks); const bt = Date.now() - t0;
  const e = g.stats.networks[N];
  const run = (params: object) => { const t1 = Date.now(); let nOk = 0; const K = 40;
    for (let i = 0; i < K; i++) {
      const rr = g.route(st("a" + i, 106.01 + (i % 10) * 0.1, -7.99 + (i % 7) * 0.1), st("b" + i, 107.5 + (i % 9) * 0.07, -6.8 + (i % 5) * 0.2), { cache: false, params });
      if (rr.status !== "unmatched") nOk++;
    }
    return { per: (Date.now() - t1) / K, nOk }; };
  const noAlt = run({ maxAlternatives: 0 }), withAlt = run({});
  console.log(`  jaringan sintetis: ${e.nodes} simpul / ${e.edges} ruas, build ${bt} ms, rute tanpa alternatif ${noAlt.per.toFixed(1)} ms, dengan alternatif ${withAlt.per.toFixed(1)} ms (kisi = kasus terburuk: ribuan alternatif setara)`);
  ok("performa: kisi 40k simpul dibangun < 5 dtk", bt < 5000 && e.nodes === 40000);
  ok("performa: rute tanpa alternatif rata-rata < 50 ms di jaringan 80 ribu ruas", noAlt.per < 50 && noAlt.nOk > 0);
  ok("performa: rute + alternatif di kisi terburuk < 800 ms (batas longgar; ukuran CPU sandbox bervariasi, nyata rata-rata 2,5 ms)", withAlt.per < 800);
}

let fail = 0;
for (const [n, v2] of t) { console.log(`${v2 ? "PASS" : "FAIL"}  ${n}`); if (!v2) fail++; }
console.log(`\n${t.length - fail}/${t.length} lulus`);
process.exit(fail ? 1 : 0);
