"use client";

import { useCallback, useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { parseWaText, type WaCandidate } from "@/lib/wa-parse";

export function WaAdmin() {
  const [sb] = useState(() => createClient() as unknown as SupabaseClient);
  const [text, setText] = useState("");
  const [cands, setCands] = useState<(WaCandidate & { on: boolean })[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [inbox, setInbox] = useState<{ id: string; body: string; received_at: string }[]>([]);
  const [cur, setCur] = useState<string | null>(null);

  const loadInbox = useCallback(async () => {
    const { data } = await sb.from("wa_inbox").select("id, body, received_at").eq("status", "new").order("received_at", { ascending: true }).limit(30);
    setInbox((data as { id: string; body: string; received_at: string }[] | null) ?? []);
  }, [sb]);
  useEffect(() => { const t = setTimeout(() => void loadInbox(), 0); return () => clearTimeout(t); }, [loadInbox]);

  async function closeInbox(id: string, status: "done" | "ignored") {
    const { data: u } = await sb.auth.getUser();
    await sb.from("wa_inbox").update({ status, handled_by: u.user?.id, handled_at: new Date().toISOString() }).eq("id", id);
    if (cur === id) setCur(null);
    void loadInbox();
  }

  function parse() {
    const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10); // tanggal WIB
    const c = parseWaText(text, today).map((x) => ({ ...x, on: true }));
    setCands(c);
    setMsg(c.length ? null : { ok: false, text: "Tidak ada baris dengan nomor KA + nomor lokomotif (mis. “KA 7 … CC 206 13 29 SLO”). Kirim contoh teks aslinya agar pola diperluas." });
  }

  async function parseAi() {
    if (text.trim().length < 5) return;
    setBusy(true); setMsg(null);
    const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
    try {
      const res = await fetch("/api/admin/wa/ai-extract", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: text.slice(0, 6000) }) });
      const j = (await res.json()) as { items?: WaCandidate[]; rejected?: number; error?: string };
      if (res.ok && j.items) {
        setCands(j.items.map((x) => ({ ...x, on: true })));
        setMsg(j.items.length
          ? { ok: true, text: `AI menemukan ${j.items.length} kandidat${j.rejected ? ` (${j.rejected} dibuang karena tidak cocok dengan teks)` : ""}. Periksa sebelum menyimpan.` }
          : { ok: false, text: "AI tidak menemukan baris dengan nomor KA + nomor lokomotif." });
      } else {
        // cadangan: pengurai biasa
        const c = parseWaText(text, today).map((x) => ({ ...x, on: true }));
        setCands(c);
        setMsg({ ok: c.length > 0, text: `${j.error ?? "AI tidak tersedia."} ${c.length ? `Memakai ekstraksi biasa: ${c.length} kandidat.` : "Ekstraksi biasa juga tidak menemukan kandidat."}` });
      }
    } catch { setMsg({ ok: false, text: "Gagal menghubungi AI. Coba “Ekstrak kandidat” (biasa)." }); }
    setBusy(false);
  }

  async function save() {
    const pick = cands.filter((c) => c.on);
    if (!pick.length) return;
    setBusy(true);
    const rows = pick.map((c) => ({
      train_number: c.trainNumber, observed_on: c.observedOn, sarana_kind: "locomotive", unit_number: c.unit, sarana_class: c.cls, depot: c.depot,
      note: `Sumber: saluran WhatsApp (diinput admin)${c.position ? ` · posisi terakhir: ${c.position}` : ""}`.slice(0, 300),
    }));
    const { error } = await sb.from("train_sightings").upsert(rows, { onConflict: "submitted_by,train_number,observed_on,unit_number", ignoreDuplicates: true });
    setBusy(false);
    setMsg(error ? { ok: false, text: `Gagal menyimpan: ${error.message}` } : { ok: true, text: `${pick.length} sensus diproses (duplikat dilewati). Komunitas dapat menilai Sesuai/Tidak sesuai di kartu kereta.` });
    if (!error) { setCands([]); if (cur) void closeInbox(cur, "done"); }
  }

  return (
    <div className="flex flex-col gap-4">
      <section className="glass p-3">
        <h2 className="text-sm font-semibold">Kotak masuk WhatsApp (otomatis) — {inbox.length} baru</h2>
        {inbox.length === 0 && <p className="mt-1 text-xs text-zinc-500">Belum ada pesan masuk. Pesan yang dikirim/diteruskan ke nomor bisnis RailHub muncul di sini setelah webhook dihubungkan.</p>}
        <ul className="mt-2 flex flex-col gap-2">
          {inbox.map((m) => (
            <li key={m.id} className="rounded-lg border border-white/10 p-2 text-xs">
              <p className="whitespace-pre-wrap text-zinc-300">{m.body.slice(0, 400)}</p>
              <div className="mt-1 flex gap-3">
                <button type="button" className="underline" onClick={() => { setText(m.body); setCur(m.id); setCands([]); setMsg(null); }}>Muat ke ekstraksi</button>
                <button type="button" className="text-zinc-400 underline" onClick={() => void closeInbox(m.id, "ignored")}>Abaikan</button>
              </div>
            </li>
          ))}
        </ul>
      </section>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={8} className="input-glass font-mono text-xs" placeholder={"Tempel pesan saluran di sini…\n12/03/2026\nKA 7 Argo Bromo Anggrek CC 206 13 29 SLO"} />
      <div className="flex flex-wrap gap-2">
        <button className="btn-signal" disabled={busy} onClick={() => void parseAi()}>{busy ? "Memproses…" : "Ekstrak dengan AI"}</button>
        <button className="btn-ghost" disabled={busy} onClick={parse}>Ekstrak biasa</button>
      </div>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`rounded-lg px-3 py-2 text-sm ${msg.ok ? "bg-emerald-900/70" : "bg-red-900/70"}`}>{msg.text}</p>}
      {cands.length > 0 && (
        <div className="glass p-3">
          <ul className="flex flex-col gap-1.5 text-sm">
            {cands.map((c, i) => (
              <li key={i} className="flex items-start gap-2">
                <input type="checkbox" checked={c.on} onChange={(e) => setCands(cands.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))} className="mt-1" aria-label={`Pilih KA ${c.trainNumber}`} />
                <span><strong>KA {c.trainNumber}</strong> · {c.unit}{c.depot ? ` · depo ${c.depot}` : ""} · {c.observedOn}{c.position ? ` · posisi terakhir: ${c.position}` : ""}<span className="block text-xs text-zinc-500">{c.raw}</span></span>
              </li>
            ))}
          </ul>
          <button className="btn-signal mt-3" disabled={busy} onClick={() => void save()}>{busy ? "Menyimpan…" : `Simpan ${cands.filter((c) => c.on).length} kandidat`}</button>
        </div>
      )}
      <p className="text-xs text-zinc-500">Catatan: WhatsApp tidak menyediakan API resmi untuk membaca isi Saluran (Channel). Jalur resmi yang tersedia: WhatsApp Business Cloud API untuk nomor bisnis/grup yang Anda kelola. Sementara ini jalur tempel-teks dipakai.</p>
    </div>
  );
}
