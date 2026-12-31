"use client";

import { useState } from "react";
import { parseKlb, type KlbDraft } from "@/lib/klb/parse";
import { resolveDraftStations, type ResolvedStop } from "@/lib/klb/stations";
import { createClient } from "@/lib/supabase/client";

export function KirimForm() {
  const [text, setText] = useState("");
  const [draft, setDraft] = useState<KlbDraft | null>(null);
  const [stops, setStops] = useState<ResolvedStop[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function baca() {
    setMsg(null);
    const d = parseKlb(text);
    const r = await resolveDraftStations(createClient() as never, d);
    setDraft(d); setStops(r);
  }
  async function kirim() {
    setBusy(true); setMsg(null);
    const res = await fetch("/api/klb", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
    const b = (await res.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    if (res.ok) { setMsg({ ok: true, text: "Terkirim. Moderator akan meninjau sebelum KLB tampil." }); setText(""); setDraft(null); }
    else setMsg({ ok: false, text: b.error ?? "Gagal mengirim." });
  }

  return (
    <div className="flex flex-col gap-4">
      <label className="flex flex-col gap-1 text-sm">Pesan KLB
        <textarea value={text} onChange={(e) => { setText(e.target.value); setDraft(null); }} rows={12} maxLength={20000} className="rounded-md border border-zinc-700 bg-transparent p-2 font-mono text-xs" placeholder="Tempel pesan KLB di sini…" />
      </label>
      <div className="flex gap-2">
        <button type="button" onClick={baca} disabled={text.trim().length < 10} className="btn-ghost text-sm disabled:opacity-50">Baca pesan</button>
        <button type="button" onClick={kirim} disabled={busy || !draft || !draft.trainNumber || draft.stops.length < 2} className="btn-signal text-sm disabled:opacity-50">Kirim untuk ditinjau</button>
      </div>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-green-300" : "text-red-300"}`}>{msg.text}</p>}
      {draft && (
        <section className="glass flex flex-col gap-2 p-4 text-sm" aria-label="Hasil bacaan">
          <p><strong>KP/{draft.trainNumber ?? "?"}</strong> {draft.title ?? ""} · {draft.runDate ?? "tanggal ?"} · {draft.kind === "kirim_rangkaian" ? "kirim rangkaian" : "KLB"}</p>
          <p className="text-zinc-400">{draft.origin ?? "?"} → {draft.destination ?? "?"} · {draft.stops.length} stasiun</p>
          <ul className="max-h-60 overflow-auto text-xs">
            {draft.stops.map((s, i) => (
              <li key={i} className="flex gap-2 border-t border-white/5 py-1">
                <span className="w-12 font-mono">{s.code}</span>
                <span className="flex-1">{stops[i]?.name ?? <em className="text-amber-300">tidak dikenali</em>}</span>
                <span className="text-zinc-400">{s.pass ? `lewat ${s.arrive}` : s.arrive === s.depart ? s.arrive : `${s.arrive}–${s.depart}`}</span>
              </li>
            ))}
          </ul>
          {draft.warnings.length > 0 && <ul className="list-disc pl-5 text-xs text-amber-300">{draft.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}
        </section>
      )}
    </div>
  );
}
