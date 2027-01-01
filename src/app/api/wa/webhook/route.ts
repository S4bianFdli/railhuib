import { createHmac, timingSafeEqual } from "node:crypto";
import { after, type NextRequest } from "next/server";
import { serviceClient } from "@/lib/inbox/service-client";
import { extractSensus, formatSummary, HELP_TEXT, parseCommand, SITE, summarize, trustedSenders, type TripRow } from "@/lib/wa/bot";
import { sendImage, sendText } from "@/lib/wa/send";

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

const hits = new Map<string, number[]>();
/** Batas laju sederhana per instans: 12 pesan/menit per pengirim (cukup untuk mencegah spam; bukan jaminan global). */
function allow(hash: string): boolean {
  const now = Date.now(), arr = (hits.get(hash) ?? []).filter((t) => now - t < 60_000);
  if (arr.length >= 12) { hits.set(hash, arr); return false; }
  arr.push(now); hits.set(hash, arr);
  if (hits.size > 5000) hits.clear();
  return true;
}

type Cmd = ReturnType<typeof parseCommand> & { auto?: number };
async function reply(sb: NonNullable<ReturnType<typeof serviceClient>>, to: string, cmd: Cmd) {
  if (cmd.kind === "help") return void (await sendText(to, HELP_TEXT));
  if (cmd.kind === "sensus" && cmd.auto) return void (await sendText(to, `${cmd.auto} sensus langsung tampil di peta sebagai *penilaian komunitas* (bukan verifikasi resmi). Komunitas bisa menilai Sesuai/Tidak sesuai.`));
  if (cmd.kind === "sensus") return void (await sendText(to, `Terima kasih! ${cmd.count} laporan sensus diterima dan menunggu tinjauan admin (bukan langsung terverifikasi). Jangan kirim data palsu: nomor sarana dan lokasi harus sesuai pengamatan.`));
  const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  const [{ data }, { data: st }] = await Promise.all([
    sb.rpc("train_schedule", { p_number: cmd.number }),
    sb.from("trip_status_overrides").select("kind, minutes, note").eq("train_number", cmd.number).eq("service_date", today).maybeSingle(),
  ]);
  const s = summarize((data as TripRow[] | null) ?? [], (st as { kind: string; minutes: number; note: string | null } | null) ?? null, Date.now());
  if (!s) return void (await sendText(to, `KA ${cmd.number} tidak ditemukan di GAPEKA aktif. Cek nomor KA, atau buka ${SITE}/kereta`));
  const text = formatSummary(s);
  if (!(await sendImage(to, `${SITE}/api/wa/card/${encodeURIComponent(cmd.number)}`, text))) await sendText(to, text);
}

type Msg = { id?: string; from?: string; type?: string; text?: { body?: string } };

/**
 * POST — pesan masuk dari WhatsApp Business Cloud API. Tanda tangan X-Hub-Signature-256 (HMAC-SHA256 dengan WA_APP_SECRET) WAJIB valid.
 * Bot: nomor KA -> status & kartu; pesan sensus (nomor KA + lokomotif) disimpan ke wa_inbox (status new) untuk ditinjau Admin; tidak ada yang otomatis menjadi data sensus/terverifikasi.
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

  const todayWib = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  const rows: { wa_message_id: string; sender_hash: string; body: string; status?: string }[] = [];
  const replies: { to: string; cmd: Cmd }[] = [];
  // Pengirim tepercaya (diatur pemilik lewat env): sensus langsung tampil sebagai penilaian komunitas, tetap berlabel bukan resmi.
  const trusted = trustedSenders(process.env.WA_TRUSTED_SENDERS);
  const trustedUser = process.env.WA_TRUSTED_USER_ID;
  const auto: Record<string, unknown>[] = [];
  for (const e of payload.entry ?? []) for (const c of e.changes ?? []) for (const m of c.value?.messages ?? []) {
    const body = m.type === "text" ? m.text?.body?.trim() : undefined;
    if (!m.id || !m.from) continue;
    if (!body) { replies.push({ to: m.from, cmd: { kind: "help" } }); continue; }
    const hash = createHmac("sha256", secret).update(m.from).digest("hex").slice(0, 32);
    if (!allow(hash)) continue; // batas laju per pengirim
    const cmd = parseCommand(body, todayWib);
    // hanya sensus yang disimpan (untuk ditinjau Admin); pertanyaan status tidak disimpan
    const isTrusted = trusted.has(m.from.replace(/\D/g, "")) && !!trustedUser && /^[0-9a-f-]{36}$/i.test(trustedUser);
    if (cmd.kind === "sensus" && isTrusted) {
      const cands = extractSensus(body, todayWib);
      for (const c of cands) auto.push({ train_number: c.trainNumber, observed_on: c.observedOn, sarana_kind: "locomotive", unit_number: c.unit, sarana_class: c.cls, depot: c.depot, note: `Sumber: WhatsApp (pengirim tepercaya)${c.position ? ` · posisi terakhir: ${c.position}` : ""}`.slice(0, 300), submitted_by: trustedUser });
      rows.push({ wa_message_id: m.id, sender_hash: hash, body: body.slice(0, 4000), status: "done" });
      replies.push({ to: m.from, cmd: { ...cmd, auto: cands.length } });
      continue;
    }
    if (cmd.kind === "sensus") rows.push({ wa_message_id: m.id, sender_hash: hash, body: body.slice(0, 4000) });
    replies.push({ to: m.from, cmd });
  }
  if (auto.length) {
    const { error } = await sb.from("train_sightings").upsert(auto as never, { onConflict: "submitted_by,train_number,observed_on,unit_number", ignoreDuplicates: true });
    if (error) return new Response("Retry", { status: 500 });
  }
  if (rows.length) {
    const { error } = await sb.from("wa_inbox").upsert(rows, { onConflict: "wa_message_id", ignoreDuplicates: true });
    if (error) return new Response("Retry", { status: 500 }); // Meta akan mengulang
  }
  if (replies.length) after(async () => { for (const r of replies.slice(0, 10)) await reply(sb, r.to, r.cmd); });
  return new Response("OK", { status: 200 });
}
