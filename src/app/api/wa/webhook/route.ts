import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { serviceClient } from "@/lib/inbox/service-client";

export const maxDuration = 30;
const MAX_BODY = 256 * 1024;

function eq(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** GET — verifikasi webhook Meta (hub.challenge). Token dari env WA_VERIFY_TOKEN (diatur pemilik; tidak pernah ditampilkan). */
export async function GET(request: NextRequest) {
  const want = process.env.WA_VERIFY_TOKEN;
  const p = request.nextUrl.searchParams;
  if (!want || want.length < 16 || p.get("hub.mode") !== "subscribe" || !eq(p.get("hub.verify_token") ?? "", want)) return new Response("Forbidden", { status: 403 });
  return new Response(p.get("hub.challenge") ?? "", { status: 200 });
}

type Msg = { id?: string; from?: string; type?: string; text?: { body?: string } };

/**
 * POST — pesan masuk dari WhatsApp Business Cloud API. Tanda tangan X-Hub-Signature-256 (HMAC-SHA256 dengan WA_APP_SECRET) WAJIB valid.
 * Hanya pesan teks yang disimpan ke wa_inbox (status new) untuk ditinjau Admin; tidak ada yang otomatis menjadi data sensus/terverifikasi.
 * Nomor pengirim hanya disimpan sebagai hash HMAC.
 */
export async function POST(request: NextRequest) {
  const secret = process.env.WA_APP_SECRET;
  if (!secret || secret.length < 16) return new Response("Not configured", { status: 503 });
  const raw = await request.text();
  if (raw.length > MAX_BODY) return new Response("Too large", { status: 413 });
  const sig = (request.headers.get("x-hub-signature-256") ?? "").replace(/^sha256=/, "");
  const expect = createHmac("sha256", secret).update(raw).digest("hex");
  if (!sig || !eq(sig, expect)) return new Response("Forbidden", { status: 403 });

  const sb = serviceClient();
  if (!sb) return new Response("Not configured", { status: 503 });
  let payload: { entry?: { changes?: { value?: { messages?: Msg[] } }[] }[] };
  try { payload = JSON.parse(raw); } catch { return new Response("OK", { status: 200 }); }

  const rows: { wa_message_id: string; sender_hash: string; body: string }[] = [];
  for (const e of payload.entry ?? []) for (const c of e.changes ?? []) for (const m of c.value?.messages ?? []) {
    const body = m.type === "text" ? m.text?.body?.trim() : undefined;
    if (!m.id || !m.from || !body) continue;
    rows.push({ wa_message_id: m.id, sender_hash: createHmac("sha256", secret).update(m.from).digest("hex").slice(0, 32), body: body.slice(0, 4000) });
  }
  if (rows.length) {
    const { error } = await sb.from("wa_inbox").upsert(rows, { onConflict: "wa_message_id", ignoreDuplicates: true });
    if (error) return new Response("Retry", { status: 500 }); // Meta akan mengulang
  }
  return new Response("OK", { status: 200 });
}
