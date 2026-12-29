"use client";

import { useState } from "react";
import { detectDays, klbToInterchange, parseKlb, type Dow, type KlbParsed } from "@/lib/klb-parse";

const DOWS: [Dow, string][] = [["mon", "Sen"], ["tue", "Sel"], ["wed", "Rab"], ["thu", "Kam"], ["fri", "Jum"], ["sat", "Sab"], ["sun", "Min"]];

export function KlbAdmin() {
  const [text, setText] = useState("");
  const [k, setK] = useState<KlbParsed | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [days, setDays] = useState<Dow[]>([]);
  const [single, setSingle] = useState(false);

  function parse() {
    const r = parseKlb(text);
    setK(r);
    setDays(detectDays(text) ?? []);
    setSingle(false);
    setMsg(r ? null : { ok: false, text: "Judul KLB tidak ditemukan. Format dikenali: “D6/10189 KLB KRL SK - YK” diikuti baris “KODE [Ls] JJ:MM”." });
  }

  async function create() {
    if (!k || !k.validFrom || days.length === 0) return;
    setBusy(true); setMsg(null);
    const kk = single ? { ...k, validUntil: k.validFrom } : k;
    const doc = klbToInterchange(kk, `KLB ${k.trainNumber} ${k.validFrom}${kk.validUntil && kk.validUntil !== kk.validFrom ? ` s.d ${kk.validUntil}` : ""}`, days);
    const res = await fetch("/api/admin/gapeka/versions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(doc) });
    const body = (await res.json().catch(() => null)) as { error?: string; version?: { publicId: string }; imported?: number; copiedFromActive?: number; rejected?: { total: number; unresolvedStations: string[] } } | null;
    setBusy(false);
    if (!res.ok || !body?.version) return setMsg({ ok: false, text: body?.error ?? "Gagal membuat versi draft." });
    const rej = body.rejected?.total ? ` KLB DITOLAK: kode stasiun belum dikenal (${body.rejected.unresolvedStations.join(", ")}); tambahkan stasiunnya dulu.` : "";
    setMsg({ ok: !rej, text: `Draft ${body.version.publicId}: ${body.imported} perjalanan baru, ${body.copiedFromActive ?? 0} disalin dari dataset aktif.${rej} Aktifkan lewat halaman GAPEKA bila sudah sesuai.` });
  }

  return (
    <div className="flex flex-col gap-4">
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={12} className="input-glass font-mono text-xs" placeholder="Tempel pengumuman KLB di sini…" />
      <div><button className="btn-signal" onClick={parse}>Baca teks</button></div>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`rounded-lg px-3 py-2 text-sm ${msg.ok ? "bg-emerald-900/70" : "bg-red-900/70"}`}>{msg.text}</p>}
      {k && (
        <div className="glass flex flex-col gap-2 p-4 text-sm">
          <p><strong>KLB {k.trainNumber}</strong> {k.orderRef ? `(${k.orderRef}) ` : ""}· {k.kind} · {k.origin} → {k.destination}</p>
          <p className="text-zinc-400">Berlaku {k.validFrom ?? "?"} s.d {k.validUntil ?? "?"}{k.formation ? ` · Rangkaian: ${k.formation}` : ""}</p>
          {k.purpose && <p className="text-zinc-400">Keperluan: {k.purpose}</p>}
          {k.warnings.map((w) => <p key={w} className="text-amber-300">⚠ {w}</p>)}
          <ol className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
            {k.stops.map((s, i) => <li key={i} className="flex justify-between border-b border-white/5 py-0.5"><span>{s.station}{s.pass ? " (Ls)" : ""}{s.note ? ` — ${s.note}` : ""}</span><span className="font-mono">{s.depart ?? s.arrive}</span></li>)}
          </ol>
          <fieldset className="flex flex-wrap items-center gap-3 rounded-lg border border-white/10 p-2">
            <legend className="px-1 text-xs text-zinc-400">Hari berjalan (wajib dipilih — KLB tidak setiap hari)</legend>
            {DOWS.map(([d, l]) => (
              <label key={d} className="flex items-center gap-1"><input type="checkbox" checked={days.includes(d)} onChange={(e) => setDays(e.target.checked ? [...days, d] : days.filter((x) => x !== d))} />{l}</label>
            ))}
            <label className="ml-auto flex items-center gap-1 text-xs"><input type="checkbox" checked={single} onChange={(e) => setSingle(e.target.checked)} />Hanya pada tanggal mulai</label>
          </fieldset>
          {days.length === 0 && <p className="text-amber-300">⚠ Pilih hari berjalan. Teks tidak menyebut hari secara eksplisit.</p>}
          <button className="btn-signal self-start" disabled={busy || !k.validFrom || k.stops.length < 2 || days.length === 0} onClick={() => void create()}>{busy ? "Membuat…" : "Buat versi draft"}</button>
          <p className="text-xs text-zinc-500">Kode stasiun dicocokkan ke database; kode yang belum ada membuat KLB ditolak (tidak ditebak).</p>
        </div>
      )}
    </div>
  );
}
