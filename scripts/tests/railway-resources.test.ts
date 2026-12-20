import { RESOURCES } from "../../src/lib/railway/resources";
const t: [string, boolean][] = []; const ok = (n: string, c: boolean) => t.push([n, c]);

for (const [name, cfg] of Object.entries(RESOURCES)) {
  const shape = Object.keys(cfg.create.shape).sort().join(",");
  const fields = Object.keys(cfg.fields).sort().join(",");
  ok(`${name}: setiap field zod punya pemetaan kolom (dan sebaliknya)`, shape === fields);
}
const L = RESOURCES.locomotives.create.strict();
ok("lokomotif minimal valid", L.safeParse({ locoNumber: "CC 201 77" }).success);
ok("field tak dikenal ditolak (strict)", !L.safeParse({ locoNumber: "CC 201 77", role: "admin" }).success);
ok("tahun di luar rentang ditolak", !L.safeParse({ locoNumber: "CC 201 77", buildYear: 1700 }).success);
ok("tipe lokomotif tak dikenal ditolak", !L.safeParse({ locoNumber: "CC 201 77", locoType: "nuklir" }).success);
ok("livery harus ID publik", !L.safeParse({ locoNumber: "CC 201 77", livery: "bukan-id" }).success && L.safeParse({ locoNumber: "CC 201 77", livery: "LIV-0001" }).success);
ok("update parsial tanpa field wajib", RESOURCES.locomotives.create.partial().strict().safeParse({ depot: "Depo Cirebon" }).success);
const F = RESOURCES.formations.create.strict();
ok("formasi tanpa sumber ditolak", !F.safeParse({ name: "Formasi A" }).success);
ok("formasi dengan sumber valid", F.safeParse({ name: "Formasi A", sourceReference: "catatan", locomotive: "LOC-0001", validFrom: "2026-01-01" }).success);
ok("tanggal tidak valid ditolak", !F.safeParse({ name: "Formasi A", sourceReference: "x1", validFrom: "kemarin" }).success);
ok("kategori sarana tak dikenal ditolak", !RESOURCES.rollingStock.create.safeParse({ category: "ufo", unitNumber: "K1 01" }).success);
ok("regex ID publik", RESOURCES.locomotives.idRe.test("LOC-0001") && !RESOURCES.locomotives.idRe.test("RS-0001"));
let f = 0; for (const [n, v] of t) { console.log((v ? "PASS " : "FAIL ") + n); if (!v) f++; }
console.log(f ? `${f} GAGAL` : `semua ${t.length} lulus`);
process.exit(f ? 1 : 0);
