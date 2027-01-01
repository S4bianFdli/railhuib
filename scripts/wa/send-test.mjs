#!/usr/bin/env node
// Mengirim pesan UJI ke webhook RailHub dengan tanda tangan yang benar (meniru Meta).
// Pakai: WA_APP_SECRET=... node scripts/wa/send-test.mjs <url-webhook> <nomor-pengirim> "<teks pesan>"
// Contoh: WA_APP_SECRET=xxxx node scripts/wa/send-test.mjs https://railhuib.vercel.app/api/wa/webhook 6281234567890 "SENSUS 181 CC 206 13 63 YK"
// Rahasia hanya dibaca dari environment di komputer Anda; jangan menempelkannya ke chat atau repo.
import { createHmac } from "node:crypto";

const [url, from, ...rest] = process.argv.slice(2);
const text = rest.join(" ");
const secret = process.env.WA_APP_SECRET;
if (!url || !from || !text || !secret) {
  console.error('Pakai: WA_APP_SECRET=... node scripts/wa/send-test.mjs <url> <nomor> "<teks>"');
  process.exit(2);
}
const payload = { object: "whatsapp_business_account", entry: [{ id: "uji", changes: [{ field: "messages", value: { messages: [{ id: `uji.${Date.now()}`, from, type: "text", text: { body: text } }] } }] }] };
const raw = JSON.stringify(payload);
const sig = "sha256=" + createHmac("sha256", secret).update(raw).digest("hex");
const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", "x-hub-signature-256": sig }, body: raw });
console.log(res.status, await res.text());
console.log(res.ok ? "Webhook menerima pesan uji (balasan WhatsApp dikirim hanya bila WA_ACCESS_TOKEN & WA_PHONE_NUMBER_ID sudah diatur)." : "Ditolak: periksa WA_APP_SECRET dan URL.");
