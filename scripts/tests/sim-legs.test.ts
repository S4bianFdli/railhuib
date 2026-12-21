import { composePath, shouldUseLite, type Geoms } from "../../src/lib/sim/legs";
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
ok("tidak lite pada perangkat/koneksi baik", !shouldUseLite({ override: null, effectiveType: "4g", deviceMemory: 8, cores: 8 }));

let f = 0; for (const [n, v] of t) { console.log((v ? "PASS " : "FAIL ") + n); if (!v) f++; }
console.log(f ? `${f} GAGAL` : `semua ${t.length} lulus`);
process.exit(f ? 1 : 0);
