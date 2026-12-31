"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { VerifiedBadge } from "@/components/verified-badge";

type Msg = { id: string; author_name: string; author_title: string | null; author_verified: boolean; author_role: string | null; body: string; created_at: string; mine: boolean };
const hm = (s: string) => new Date(s).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });

export function DailyChat() {
  const [sb] = useState(() => createClient() as unknown as SupabaseClient);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [signedIn, setSignedIn] = useState(false);
  const [body, setBody] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLUListElement>(null);

  const load = useCallback(async () => {
    const { data } = await sb.rpc("chat_recent_v2", { p_limit: 100 });
    setMsgs((data as Msg[] | null) ?? []);
  }, [sb]);

  useEffect(() => {
    const t0 = setTimeout(() => { void load(); sb.auth.getUser().then(({ data }) => setSignedIn(!!data.user)); }, 0);
    // polling ringan (tanpa koneksi realtime permanen); berhenti saat tab tersembunyi
    const t = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 6000);
    return () => { clearTimeout(t0); clearInterval(t); };
  }, [sb, load]);

  useEffect(() => { const el = box.current; if (el) el.scrollTop = el.scrollHeight; }, [msgs.length]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    setBusy(true); setErr(null);
    const { error } = await sb.from("chat_messages").insert({ body: body.trim().slice(0, 300) });
    setBusy(false);
    if (error) return setErr(error.message.includes("Terlalu cepat") ? error.message : "Gagal mengirim.");
    setBody(""); void load();
  }

  return (
    <section aria-label="Chat harian" className="flex flex-col gap-2 rounded-lg border border-zinc-700 p-3">
      <div className="flex items-baseline justify-between">
        <h2 className="text-lg font-semibold">Chat hari ini</h2>
        <span className="text-xs text-zinc-500">Dihapus otomatis tiap pukul 00.00 WIB</span>
      </div>
      <ul ref={box} className="flex h-72 flex-col gap-1.5 overflow-y-auto text-sm">
        {msgs.length === 0 && <li className="m-auto text-zinc-500">Belum ada obrolan hari ini.</li>}
        {msgs.map((m) => (
          <li key={m.id} className={m.mine ? "self-end text-right" : ""}>
            <p className="text-xs text-zinc-400">{m.author_name}<VerifiedBadge verified={m.author_verified} title={m.author_title} role={m.author_role} /></p>
            <p className={`inline-block max-w-full break-words rounded-lg px-2.5 py-1 text-left ${m.mine ? "bg-sky-800 text-white" : "bg-zinc-800 text-zinc-100"}`}>{m.body} <span className="ml-1 align-bottom text-[10px] opacity-60">{hm(m.created_at)}</span></p>
          </li>
        ))}
      </ul>
      {signedIn ? (
        <form onSubmit={send} className="flex gap-2">
          <input value={body} onChange={(e) => setBody(e.target.value)} maxLength={300} placeholder="Tulis pesan…" aria-label="Pesan" className="min-w-0 flex-1 rounded-md border border-zinc-700 bg-transparent px-2 py-1.5 text-sm" />
          <button disabled={busy || !body.trim()} className="rounded-md bg-sky-700 px-3 py-1.5 text-sm text-white disabled:opacity-50">Kirim</button>
        </form>
      ) : <p className="text-sm text-zinc-500">Masuk untuk ikut mengobrol.</p>}
      {err && <p role="alert" className="text-sm text-red-400">{err}</p>}
    </section>
  );
}
