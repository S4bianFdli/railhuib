import { chunkFeatures, runImport, type GeoFeature, type ChunkResult } from "../../src/lib/tracks/import-client";

const t: [string, boolean][] = []; const ok = (n: string, v: boolean) => t.push([n, v]);
const feat = (i: number, pad = 0): GeoFeature => ({ type: "Feature", properties: { osm_id: i, pad: "x".repeat(pad) }, geometry: { type: "LineString", coordinates: [[0, 0], [1, 1]] } });
const many = Array.from({ length: 1234 }, (_, i) => feat(i));
const ch = chunkFeatures(many);
ok("potongan ≤500 fitur", ch.every((c) => c.length <= 500) && ch.length === 3);
ok("tidak ada fitur hilang/ganda", ch.flat().length === 1234 && new Set(ch.flat().map((f) => f.properties.osm_id)).size === 1234);
const big = chunkFeatures(Array.from({ length: 10 }, (_, i) => feat(i, 400_000)), 500, 1_000_000);
ok("potongan juga dibatasi ukuran byte", big.length === 5 && big.every((c) => JSON.stringify(c).length <= 1_000_000));
ok("satu fitur lebih besar dari batas tetap dikirim sendiri", chunkFeatures([feat(1, 2_000_000)], 500, 1_000_000).length === 1);

const okRes = (n: number): ChunkResult => ({ received: n, inserted: n, updated: 0, unchanged: 0, rejected: 0 });
const nosleep = async () => {};
(async () => {
  let calls = 0; const seen: number[] = [];
  const p1 = await runImport(ch, async (i, f) => { calls++; seen.push(i); return okRes(f.length); }, { sleep: nosleep });
  ok("semua potongan terkirim, total sesuai", p1.done === 3 && p1.failed.length === 0 && p1.totals.inserted === 1234 && calls === 3);
  // kegagalan sementara -> retry berhasil
  const tries: Record<number, number> = {};
  const p2 = await runImport(ch, async (i, f) => { tries[i] = (tries[i] ?? 0) + 1; if (i === 1 && tries[i] < 3) throw new Error("jaringan"); return okRes(f.length); }, { sleep: nosleep });
  ok("potongan gagal sementara di-retry lalu berhasil", p2.failed.length === 0 && tries[1] === 3 && p2.totals.inserted === 1234);
  // kegagalan permanen satu potongan tidak menghentikan lainnya
  const p3 = await runImport(ch, async (i, f) => { if (i === 1) throw new Error("rusak"); return okRes(f.length); }, { sleep: nosleep, retries: 2 });
  ok("kegagalan satu potongan tidak menghentikan yang lain", p3.failed.join() === "1" && p3.done === 2 && p3.totals.inserted === 734);
  // lanjut (resume): lewati yang sudah selesai
  const sent: number[] = [];
  const p4 = await runImport(ch, async (i, f) => { sent.push(i); return okRes(f.length); }, { sleep: nosleep, skip: new Set([0, 2]) });
  ok("lanjutkan impor: hanya potongan gagal yang dikirim ulang", sent.join() === "1" && p4.done === 3);
  const prog: number[] = []; await runImport(ch, async (_i, f) => okRes(f.length), { sleep: nosleep, onProgress: (p) => prog.push(p.done) });
  ok("progres dilaporkan per potongan", prog.join() === "1,2,3");
  t.forEach(([n, v]) => console.log(`${v ? "PASS" : "FAIL"}  ${n}`));
  const bad = t.filter(([, v]) => !v); console.log(`\n${t.length - bad.length}/${t.length} lulus`); if (bad.length) process.exit(1);
})();
