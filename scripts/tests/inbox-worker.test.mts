import { createHash } from "node:crypto";
import { buildUserText, parseExtraction, scanBytes } from "../../src/lib/inbox/extract";
import { runJobs } from "../../src/lib/inbox/worker";
const t: [string, boolean][] = []; const ok = (n: string, c: boolean) => t.push([n, c]);
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const enc = (s: string) => new TextEncoder().encode(s);

// --- scanBytes
const pdf = enc("%PDF-1.7\n1 0 obj<<>>endobj\n%%EOF");
ok("PDF bersih lolos", scanBytes("application/pdf", pdf, sha(pdf)).ok);
const evil = enc("%PDF-1.7\n1 0 obj<</S/JavaScript/JS(app.alert(1))>>endobj");
ok("PDF dengan JavaScript ditolak", !scanBytes("application/pdf", evil, sha(evil)).ok);
const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
ok("JPEG lolos", scanBytes("image/jpeg", jpg, sha(jpg)).ok);
ok("tipe dinyatakan PDF tapi isi JPEG ditolak", !scanBytes("application/pdf", jpg, sha(jpg)).ok);
ok("hash tidak cocok ditolak", !scanBytes("image/jpeg", jpg, "0".repeat(64)).ok);
const html = enc("<html><script>alert(1)</script></html>");
ok("HTML berkedok gambar ditolak", !scanBytes("image/jpeg", html, sha(html)).ok);

// --- parseExtraction
const good = JSON.stringify({ summary: "KA 123 terlambat 30 menit", categorySuggestion: "disruption", entities: [{ type: "train_number", text: "KA 123", evidence: "KA 123 terlambat" }], dates: ["24 Des 2026"], unclear: [], confidence: 0.8 });
const p = parseExtraction("```json\n" + good + "\n```");
ok("JSON valid (dibungkus markdown) diterima & ditandai aiUnverified", !!p && p.aiUnverified === true && p.entities[0].text === "KA 123");
ok("bukan JSON -> null", parseExtraction("maaf saya tidak bisa") === null);
ok("kategori di luar daftar -> null (tidak dikarang)", parseExtraction(JSON.stringify({ summary: "x", categorySuggestion: "gosip" })) === null);
ok("field status/verified dari model diabaikan (tidak ada jalur ke status)", !("status" in (parseExtraction(JSON.stringify({ summary: "x", status: "approved", verified: true })) ?? {})));
ok("ringkasan terlalu panjang -> null", parseExtraction(JSON.stringify({ summary: "x".repeat(601) })) === null);
ok("teks pengguna menyertakan tautan sebagai teks (tidak dibuka)", /tidak dibuka/.test(buildUserText({ title: "t", body: null, external_url: "https://a.id/x", category: "other" })));

// --- worker dengan klien tiruan
type Call = { table: string; op: string; values?: unknown; filters: Record<string, unknown> };
function mock(opts: { items: Record<string, unknown>; atts: Record<string, unknown>[]; pendingScans?: number; files?: Record<string, Uint8Array>; jobs: Record<string, unknown>[] }) {
  const calls: Call[] = []; const finishes: { p_ok: boolean; p_defer_seconds?: number; p_error?: string }[] = [];
  const mk = (table: string) => {
    const c: Call = { table, op: "select", filters: {} };
    const api: Record<string, unknown> = {};
    const self = () => api;
    const result = () => {
      calls.push(c);
      if (table === "inbox_items" && c.op === "select") return { data: opts.items, error: null };
      if (table === "inbox_attachments" && c.op === "select") return { data: c.filters.id ? opts.atts.find((a) => a.id === c.filters.id) ?? null : opts.atts, error: null };
      if (table === "inbox_jobs" && c.op === "select") return { data: null, error: null, count: opts.pendingScans ?? 0 };
      return { data: null, error: null };
    };
    api.select = (_: string, o?: { head?: boolean }) => { if (o?.head) c.filters.head = true; return api; };
    api.update = (v: unknown) => { c.op = "update"; c.values = v; return api; };
    api.upsert = (v: unknown) => { c.op = "upsert"; c.values = v; return api; };
    api.eq = (k: string, v: unknown) => { c.filters[k] = v; return api; };
    api.in = (k: string, v: unknown) => { c.filters[k + "_in"] = v; return api; };
    api.order = self;
    api.maybeSingle = () => Promise.resolve(result());
    api.then = (res: (v: unknown) => unknown) => Promise.resolve(result()).then(res);
    return api;
  };
  const sb = {
    from: mk,
    rpc: (fn: string, args: Record<string, unknown>) => {
      if (fn === "inbox_jobs_claim") return Promise.resolve({ data: opts.jobs, error: null });
      finishes.push(args as never); return Promise.resolve({ data: args.p_ok ? "done" : args.p_defer_seconds ? "deferred" : "retry", error: null });
    },
    storage: { from: () => ({ download: (path: string) => Promise.resolve(opts.files?.[path] ? { data: new Blob([opts.files[path] as BlobPart]), error: null } : { data: null, error: { message: "tidak ada" } }) }) },
  };
  return { sb: sb as never, calls, finishes };
}
const item = { id: "i1", title: "Gangguan", body: "KA 1 terlambat", external_url: null, category: "disruption", status: "received" };
delete process.env.NVIDIA_API_KEY;

// scan: file menyamar -> rejected
{
  const att = { id: "a1", storage_path: "u/i1/f.jpg", mime: "image/jpeg", sha256: sha(html) };
  const m = mock({ items: item, atts: [att], jobs: [{ id: "j1", item_id: "i1", attachment_id: "a1", kind: "scan_attachment", attempts: 1, max_attempts: 4 }], files: { "u/i1/f.jpg": html } });
  const s = await runJobs(m.sb);
  const up = m.calls.find((c) => c.table === "inbox_attachments" && c.op === "update");
  ok("worker scan: berkas menyamar ditandai rejected & job selesai", (up?.values as { scan_status: string })?.scan_status === "rejected" && s.done === 1);
}
// scan: unduhan gagal -> retry (bukan done)
{
  const att = { id: "a1", storage_path: "u/i1/f.jpg", mime: "image/jpeg", sha256: sha(jpg) };
  const m = mock({ items: item, atts: [att], jobs: [{ id: "j1", item_id: "i1", attachment_id: "a1", kind: "scan_attachment", attempts: 1, max_attempts: 4 }], files: {} });
  const s = await runJobs(m.sb);
  ok("worker scan: kegagalan unduh -> dicoba ulang, tidak dianggap lolos", s.retried === 1 && s.done === 0 && m.finishes[0].p_ok === false);
}
// extract: menunggu scan -> ditunda
{
  const m = mock({ items: item, atts: [], pendingScans: 1, jobs: [{ id: "j2", item_id: "i1", attachment_id: null, kind: "extract", attempts: 1, max_attempts: 4 }] });
  const s = await runJobs(m.sb);
  ok("worker extract: lampiran belum selesai diperiksa -> ditunda", s.deferred === 1 && m.finishes[0].p_defer_seconds === 30 && !m.calls.some((c) => c.op === "update"));
}
// extract tanpa NVIDIA_API_KEY -> manual_needed + lanjut ke needs_review (AI tidak mengubah status selain itu)
{
  const m = mock({ items: item, atts: [], pendingScans: 0, jobs: [{ id: "j2", item_id: "i1", attachment_id: null, kind: "extract", attempts: 1, max_attempts: 4 }] });
  const s = await runJobs(m.sb);
  const ex = m.calls.find((c) => c.op === "upsert");
  const st = m.calls.filter((c) => c.table === "inbox_items" && c.op === "update").map((c) => (c.values as { status: string }).status);
  ok("worker extract tanpa kunci AI: manual_needed, tidak memanggil jaringan", (ex?.values as { status: string })?.status === "manual_needed" && s.done === 1);
  ok("worker hanya memakai transisi sistem (processing, needs_review); tak pernah approved/published", st.join() === "processing,needs_review" && !st.some((x) => ["approved", "published", "rejected"].includes(x)));
}
let f = 0; for (const [n, v] of t) { console.log((v ? "PASS " : "FAIL ") + n); if (!v) f++; }
console.log(f ? `${f} GAGAL` : `semua ${t.length} lulus`); process.exit(f ? 1 : 0);
