// Phase 6D: logika keandalan klien simulasi (backoff, Retry-After, pemetaan galat DB). Murni, tanpa jaringan.
import { backoffMs } from "../../src/lib/sim/net";
import { gapekaDbError } from "../../src/lib/gapeka/db-error";

const res: boolean[] = [];
const ok = (n: string, v: boolean, x = "") => { res.push(v); console.log(`${v ? "PASS" : "FAIL"}  ${n}${x ? `  [${x}]` : ""}`); };

ok("backoff eksponensial 5/10/20/40/60 dtk", [1, 2, 3, 4, 5, 9].map((n) => backoffMs(n)).join() === "5000,10000,20000,40000,60000,60000");
ok("backoff tanpa kegagalan tidak negatif/NaN", backoffMs(0) === 5000);
ok("Retry-After lebih panjang dihormati, dibatasi 60 dtk", backoffMs(1, 30) === 30000 && backoffMs(1, 999) === 60000);
ok("Retry-After lebih pendek tidak mengurangi backoff", backoffMs(3, 2) === 20000);

const t = gapekaDbError({ code: "57014", message: "canceling statement due to statement timeout" });
ok("timeout pernyataan DB -> 503 + Retry-After (bukan 500 generik)", t.status === 503 && t.headers.get("Retry-After") === "10");
const body = (await t.json()) as { error: string };
ok("pesan timeout tidak membocorkan detail internal", !/statement|canceling|postgres/i.test(body.error));
ok("galat tak dikenal -> 500 generik tanpa pesan asli", (await gapekaDbError({ code: "XX000", message: "relation public.secret does not exist" }).json() as { error: string }).error === "Terjadi kesalahan pada server.");
ok("akses ditolak -> 403", gapekaDbError({ code: "42501", message: "x" }).status === 403);

console.log(`\n${res.filter(Boolean).length}/${res.length} lulus`); process.exit(res.every(Boolean) ? 0 : 1);
