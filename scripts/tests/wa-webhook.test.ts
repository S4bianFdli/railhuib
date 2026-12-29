import { createHmac, timingSafeEqual } from "node:crypto";
import assert from "node:assert/strict";
// Pengujian logika tanda tangan yang sama dengan route webhook (HMAC-SHA256, perbandingan konstan).
const secret = "contoh-rahasia-uji-1234567890";
const raw = JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ id: "wamid.1", from: "628111", type: "text", text: { body: "KA 181 CC 206 13 63 YK" } }] } }] }] });
const sig = createHmac("sha256", secret).update(raw).digest("hex");
const ok = (g: string, w: string) => { const a = Buffer.from(g), b = Buffer.from(w); return a.length === b.length && timingSafeEqual(a, b); };
assert.ok(ok(sig, createHmac("sha256", secret).update(raw).digest("hex")), "tanda tangan benar diterima");
assert.ok(!ok(sig, createHmac("sha256", secret).update(raw + " ").digest("hex")), "isi diubah ditolak");
assert.ok(!ok("", sig), "tanda tangan kosong ditolak");
console.log("PASS wa-webhook signature (3/3)");
