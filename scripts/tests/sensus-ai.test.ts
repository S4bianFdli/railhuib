import { buildPrompt, parseAiOutput } from "../../src/lib/sensus/ai";
const t: [string, boolean][] = []; const ok = (n: string, c: boolean) => t.push([n, c]);
ok("prompt melarang menebak & memuat field modul", /JANGAN menebak/.test(buildPrompt("locomotive")) && /locoType/.test(buildPrompt("locomotive")));
const good = '```json\n{"fields":{"number":{"value":"CC 201 77","confidence":0.93,"evidence":"tulisan di badan"},"class":{"value":"CC 201","confidence":0.4,"evidence":"samar"}},"unknown":["depot"],"ambiguities":["angka terakhir bisa 7 atau 1"]}\n```';
const p = parseAiOutput("locomotive", good)!;
ok("JSON dalam blok kode terbaca", !!p && p.fields.number.value === "CC 201 77");
ok("semua usulan wajib konfirmasi", Object.values(p.fields).every((f) => f.needsConfirm));
ok("keyakinan rendah ditandai ambigu", p.ambiguities.some((a) => a.startsWith("class:")));
ok("unknown dari model dipertahankan bila dikenal", p.unknown.includes("depot"));
const bad = parseAiOutput("locomotive", '{"fields":{"warna":{"value":"biru","confidence":1},"buildYear":{"value":1200,"confidence":0.9},"number":{"value":"X","confidence":0.9}},"unknown":["number","tidakada"]}')!;
ok("field di luar skema dibuang", bad.rejected.includes("warna") && !("warna" in bad.fields));
ok("nilai tak valid dibuang (tahun 1200, nomor terlalu pendek)", bad.rejected.includes("buildYear") && bad.rejected.includes("number"));
ok("unknown tak dikenal difilter", !bad.unknown.includes("tidakada"));
ok("bukan JSON → null", parseAiOutput("locomotive", "maaf saya tidak bisa") === null);
ok("keyakinan di luar rentang dijepit", parseAiOutput("livery", '{"fields":{"name":{"value":"Argo Baru","confidence":7}}}')!.fields.name.confidence === 1);
ok("modul lain memakai skemanya sendiri", "number" in parseAiOutput("dining", '{"fields":{"number":{"value":"M1 0 12 05","confidence":0.8}}}')!.fields && parseAiOutput("livery", '{"fields":{"number":{"value":"M1","confidence":0.8}}}')!.rejected.includes("number"));
let f = 0; for (const [n, v] of t) { console.log((v ? "PASS " : "FAIL ") + n); if (!v) f++; }
console.log(f ? `${f} GAGAL` : `semua ${t.length} lulus`); process.exit(f ? 1 : 0);
