"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { VerifiedBadge } from "@/components/verified-badge";

type Msg = { id: string; author_name: string; author_title: string | null; author_verified: boolean; author_role: string | null; body: string; created_at: string; mine: boolean };
const hm = (s: string) => new Date(s).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });

export function DailyChat({ canModerate = false }: { canModerate?: boolean }) {
  const [sb] = useState(() => createClient() as unknown as SupabaseClient);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [signedIn, setSignedIn] = useState(false);
  const [body, setBody] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLUListElement>(null);
  const [note, setNote] = useState<string | null>(null);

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

  // gulir ke pesan terbaru hanya bila pengguna memang sedang di bawah (agar tidak mengganggu saat membaca pesan lama)
  const stick = useRef(true);
  useEffect(() => { const el = box.current; if (el && stick.current) el.scrollTop = el.scrollHeight; }, [msgs.length]);
  function onScroll() { const el = box.current; if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    setBusy(true); setErr(null);
    const { error } = await sb.from("chat_messages").insert({ body: body.trim().slice(0, 300) });
    setBusy(false);
    if (error) return setErr(error.message.includes("Terlalu cepat") ? error.message : "Gagal mengirim.");
    setBody(""); stick.current = true; void load();
  }

  async function report(m: Msg) {
    const reason = window.prompt("Alasan melaporkan pesan ini (mis. spam, SARA, data palsu):", "Melanggar aturan");
    if (reason === null) return;
    const { error } = await sb.rpc("chat_report", { p_message_id: m.id, p_reason: reason });
    setNote(error ? (error.message.length < 80 ? error.message : "Gagal mengirim laporan.") : "Laporan terkirim ke moderator. Terima kasih.");
  }
  async function removeMsg(m: Msg) {
    if (!window.confirm("Hapus pesan ini untuk semua orang?")) return;
    const { error } = await sb.from("chat_messages").delete().eq("id", m.id);
    setNote(error ? "Gagal menghapus pesan." : "Pesan dihapus.");
    void load();
  }

  return (
    <section aria-label="Chat harian" className="glass flex flex-col gap-2 p-3">
      <div className="flex items-baseline justify-between">
        <h2 className="text-lg font-semibold">Obrolan railfans</h2>
        <span className="text-xs text-zinc-500">Dihapus otomatis tiap pukul 00.00 WIB</span>
      </div>
      <ul ref={box} onScroll={onScroll} className="flex h-[58dvh] min-h-64 flex-col gap-2 overflow-y-auto overflow-x-hidden pr-1 text-sm">
        {msgs.length === 0 && <li className="m-auto text-center text-zinc-500">Belum ada pesan hari ini.<br />Mulai obrolan pertama.</li>}
        {msgs.map((m) => (
          <li key={m.id} className={`max-w-[85%] ${m.mine ? "self-end text-right" : "self-start"}`}>
            <p className="text-xs text-zinc-400">{m.author_name}<VerifiedBadge verified={m.author_verified} title={m.author_title} role={m.author_role} /></p>
            <p className={`inline-block max-w-full whitespace-pre-wrap break-words rounded-2xl px-3 py-1.5 text-left ${m.mine ? "bg-sky-800 text-white" : "bg-zinc-700 text-zinc-100"}`}>{m.body} <span className="ml-1 align-bottom text-[10px] opacity-60">{hm(m.created_at)}</span></p>
            {signedIn && (!m.mine || canModerate) && (
              <p className="mt-0.5 flex gap-3 text-[11px] text-zinc-500">
                {!m.mine && <button type="button" className="underline" onClick={() => void report(m)}>Lapor</button>}
                {canModerate && <button type="button" className="underline text-red-300" onClick={() => void removeMsg(m)}>Hapus</button>}
              </p>
            )}
          </li>
        ))}
      </ul>
      {signedIn ? (
        <form onSubmit={send} className="flex gap-2">
          <input value={body} onChange={(e) => setBody(e.target.value)} maxLength={300} placeholder="Tulis pesan…" aria-label="Pesan" className="min-w-0 flex-1 rounded-md border border-zinc-700 bg-transparent px-2 py-1.5 text-sm" />
          <button disabled={busy || !body.trim()} className="btn-signal px-4 py-1.5 text-sm">Kirim</button>
        </form>
      ) : <p className="text-sm text-zinc-400"><a href="/login" className="text-signal underline">Masuk</a> untuk ikut mengobrol.</p>}
      {err && <p role="alert" className="text-sm text-red-400">{err}</p>}
      {note && <p role="status" className="text-sm text-emerald-300">{note}</p>}
    </section>
  );
}
