import { composePath, decodeRunning, shouldUseLite, type Geoms, type RunningV2 } from "../../src/lib/sim/legs";
import type { SimStop } from "../../src/lib/sim/position";
import type { LngLat } from "../../src/lib/sim/route";

const t: [string, boolean][] = [];
const ok = (n: string, v: boolean) => t.push([n, v]);
const st = (i: number, station: string, m: string | null, rev = false): SimStop => ({ seq: i, station, name: station, lng: 107, lat: -7, arr: i * 100, dep: i * 100, m, rev });

const g1: LngLat[] = [[107, -7], [107.05, -7]], g2: LngLat[] = [[107.05, -7], [107.1, -7]];
const stops = [st(1, "A", "m1"), st(2, "B", "m2"), st(3, "C", null)];
const geoms: Geoms = new Map([["m1", g1], ["m2", g2]]);

let c = composePath(stops, 0, 2, geoms);
ok("dua ruas disambung tanpa titik ganda", c.status === "ok" && c.path.length === 3 && c.path[2][0] === 107.1);
ok("ruas tunggal", composePath(stops, 0, 1, geoms).status === "ok");
c = composePath(stops, 0, 2, new Map([["m1", g1]]));
ok("geometri belum dimuat -> missing dengan id yang dibutuhkan", c.status === "missing" && c.ids.join() === "m2");
ok("ruas tanpa match (m null) -> unusable, tidak ada garis pengganti", composePath([st(1, "A", "m1"), st(2, "B", null), st(3, "C", null)], 0, 2, geoms).status === "unusable");
ok("match yang ternyata tak usable (null) -> unusable", composePath(stops, 0, 1, new Map([["m1", null]])).status === "unusable");
const rev = [st(1, "C", "m2", true), st(2, "B", "m1", true), st(3, "A", null)];
c = composePath(rev, 0, 2, geoms);
ok("arah berlawanan membalik geometri", c.status === "ok" && c.path[0][0] === 107.1 && c.path.at(-1)![0] === 107);
const dup = [st(1, "A", "m1"), st(2, "B", null), st(3, "B", "m2"), st(4, "C", null)];
ok("perhentian ganda di stasiun sama dilewati", composePath(dup, 0, 3, geoms).status === "ok");

ok("lite: pilihan pengguna ON menang", shouldUseLite({ override: "1" }));
ok("lite: pilihan pengguna OFF menang atas deteksi", !shouldUseLite({ override: "0", saveData: true, deviceMemory: 1 }));
ok("lite otomatis: saveData", shouldUseLite({ override: null, saveData: true }));
ok("lite otomatis: koneksi 2g/3g", shouldUseLite({ override: null, effectiveType: "3g" }) && !shouldUseLite({ override: null, effectiveType: "4g" }));
ok("lite otomatis: RAM <=2 GB / core <=2", shouldUseLite({ override: null, deviceMemory: 2 }) && shouldUseLite({ override: null, cores: 2 }));
ok("lite otomatis: RAM 3-4 GB (Chrome membulatkan 3 GB ke 2 atau 4)", shouldUseLite({ override: null, deviceMemory: 4 }) && !shouldUseLite({ override: null, deviceMemory: 8 }));
ok("tidak lite pada perangkat/koneksi baik", !shouldUseLite({ override: null, effectiveType: "4g", deviceMemory: 8, cores: 8 }));

// decodeRunning (payload v2)
const payload: RunningV2 = {
  v: 2, total: 5, truncated: true,
  st: [["STA-1", "A", 107, -7], ["STA-2", "B", 107.1, -7], ["STA-3", "C", null, null]],
  legs: ["leg-uuid-1"],
  trips: [
    { id: "t1", n: "1", nm: "Uji", c: null, b: 0, s: [[0, null, 100, 0, 0], [1, 200, 210, null, 0], [2, 300, null, null, 0]] },
    { id: "t2", n: "2", nm: null, c: "K", b: 86400, s: [[1, null, 100, 0, 1], [0, 200, null, null, 0]] },
  ],
};
const d = decodeRunning(payload);
ok("decode: jumlah, total & truncated diteruskan", d.trips.length === 2 && d.total === 5 && d.truncated === true);
ok("decode: perhentian terisi dari tabel st (nama, koordinat)", d.trips[0].stops[0].name === "A" && d.trips[0].stops[0].lng === 107 && d.trips[0].stops[2].lng === null);
ok("decode: ruas usable terhubung ke id, tanpa ruas = null", d.trips[0].stops[0].m === "leg-uuid-1" && d.trips[0].stops[1].m === null && d.trips[0].stops[1].rev === null);
ok("decode: arah balik & baseS", d.trips[1].stops[0].rev === true && d.trips[1].baseS === 86400 && d.trips[0].stops[0].rev === false);
ok("decode: seq berurutan dari 1", d.trips[0].stops.map((x) => x.seq).join() === "1,2,3");
const joined = composePath(d.trips[1].stops, 0, 1, new Map([["leg-uuid-1", [[107, -7], [107.1, -7]]]]));
ok("decode + compose: KA arah balik berjalan B->A", joined.status === "ok" && joined.path[0][0] === 107.1);
let threw = false; try { decodeRunning({ ...payload, v: 1 } as unknown as RunningV2); } catch { threw = true; }
ok("decode: format lama ditolak (tidak ditebak)", threw);
const big = { ...payload, trips: Array.from({ length: 1000 }, (_, i) => ({ ...payload.trips[0], id: "x" + i })) };
const kb = JSON.stringify(big).length / 1024;
ok(`payload 1000 KA x 3 perhentian kecil (${kb.toFixed(0)} KB < 250 KB)`, kb < 250);

let f = 0; for (const [n, v] of t) { console.log((v ? "PASS " : "FAIL ") + n); if (!v) f++; }
console.log(f ? `${f} GAGAL` : `semua ${t.length} lulus`);
process.exit(f ? 1 : 0);
