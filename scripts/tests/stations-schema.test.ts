import { createStationSchema, updateStationSchema, toPointEwkt, sanitizeSearch, PUBLIC_ID_RE, UUID_RE } from "../../src/lib/geo/stations";
const t: [string, boolean][] = [];
const ok = (n: string, c: boolean) => t.push([n, c]);
ok("valid dengan koordinat", createStationSchema.safeParse({ name: "Uji", latitude: -6.9, longitude: 107.6 }).success);
ok("valid tanpa koordinat", createStationSchema.safeParse({ name: "Uji" }).success);
ok("lat/lng tertukar ditolak", !createStationSchema.safeParse({ name: "Uji", latitude: 107.6, longitude: -6.9 }).success);
ok("lat tanpa lng ditolak", !createStationSchema.safeParse({ name: "Uji", latitude: -6.9 }).success);
ok("osm type tanpa id ditolak", !createStationSchema.safeParse({ name: "Uji", osmElementType: "node" }).success);
ok("kode huruf kecil ditolak", !createStationSchema.safeParse({ name: "Uji", code: "abc" }).success);
ok("field tak dikenal ditolak (strict)", !createStationSchema.safeParse({ name: "Uji", role: "admin" }).success);
ok("nama 1 huruf ditolak", !createStationSchema.safeParse({ name: "A" }).success);
ok("patch kosong ditolak", !updateStationSchema.safeParse({}).success);
ok("patch code null diperbolehkan", updateStationSchema.safeParse({ code: null }).success);
ok("EWKT urutan lng lat", toPointEwkt(-6.9, 107.6) === "SRID=4326;POINT(107.6 -6.9)");
ok("sanitasi wildcard", sanitizeSearch("a%b_c,(d)") === "a b c  d");
ok("public id regex", PUBLIC_ID_RE.test("STA-0001") && PUBLIC_ID_RE.test("STA-12345") && !PUBLIC_ID_RE.test("sta-1") && !PUBLIC_ID_RE.test("STA-0001; drop"));
ok("uuid regex", UUID_RE.test("00000000-0000-0000-0000-0000000000a1") && !UUID_RE.test("STA-0001"));
let f = 0; for (const [n, c] of t) { console.log((c ? "PASS " : "FAIL ") + n); if (!c) f++; }
process.exit(f ? 1 : 0);
