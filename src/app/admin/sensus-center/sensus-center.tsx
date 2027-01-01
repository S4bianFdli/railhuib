"use client";

import { useCallback, useEffect, useState } from "react";

type Item = { id: string; publicId: string; module: string; action: string; name: string | null; contributor: string | null; status: string; ageH: number; photo: string | null; unknown: string[]; dup: boolean };
type Data = {
  role: string;
  report: { sinceHours: number; newSubmissions: number; accepted: number; rejected: number; needsInfo: number; galleryPhotos: number; klbDrafts: number };
  queues: Record<string, Item[]>; totals: Record<string, number>;
  health: { jobsPending: number; jobsFailed: number; jobsStuck: number; oldestPendingMin: number | null; lastErrors: string[] } | null;
  history: { id: number; submission_id: string; event: string; from_status: string | null; to_status: string | null; created_at: string }[];
};
const TABS: [string, string][] = [
  ["needs_review", "Perlu ditinjau"], ["needs_identification", "Perlu identifikasi"], ["missing_info", "Info kurang"],
  ["duplicates", "Kemungkinan duplikat"], ["needs_info", "Menunggu perbaikan"], ["ready", "Siap diterapkan"],
];
const btn = "rounded border border-zinc-600 px-3 py-1.5 text-sm disabled:opacity-50";

export function SensusCenter() {
  const [data, setData] = useState<Data | null>(null);
  const [tab, setTab] = useState("needs_review");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    fetch("/api/admin/sensus/center").then(async (r) => {
      const j = await r.json().catch(() => ({}));
      if (!live) return;
      if (!r.ok) { setMsg(j.error ?? "Gagal memuat."); return; }
      setData(j as Data);
    });
    return () => { live = false; };
  }, [tick]);
  const reload = useCallback(() => setTick((n) => n + 1), []);

  const items = data?.queues[tab] ?? [];
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  async function batch(action: "accept" | "request-info" | "reject") {
    const ids = items.filter((i) => sel.has(i.id));
    if (!ids.length) return;
    if ((action !== "accept") && note.trim().length < 3) { setMsg("Catatan wajib diisi untuk menolak atau meminta perbaikan."); return; }
    if (!confirm(`${action === "accept" ? "Terima" : action === "reject" ? "Tolak" : "Minta perbaikan"} ${ids.length} laporan?`)) return;
    setBusy(true); setMsg(null);
    let ok = 0; const fail: string[] = [];
    for (const it of ids) { // satu per satu: izin & transisi status tetap diperiksa server per laporan
      const res = await fetch(`/api/admin/sensus/${it.id}/${action}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(note.trim() ? { message: note.trim() } : {}) });
      if (res.ok) ok++; else { const j = await res.json().catch(() => ({})); fail.push(`${it.publicId}: ${j.error ?? "gagal"}`); }
    }
    setBusy(false); setSel(new Set());
    setMsg(`${ok} berhasil${fail.length ? `, ${fail.length} gagal — ${fail.slice(0, 3).join("; ")}` : ""}.`);
    reload();
  }

  if (!data) return <p className="text-sm text-zinc-400">{msg ?? "Memuat…"}</p>;
  const h = data.health;
  const isAdmin = data.role === "admin";
  const warn = !!h && (h.jobsFailed > 0 || h.jobsStuck > 0 || (h.oldestPendingMin ?? 0) > 30);
  return (
    <div className="flex flex-col gap-5">
      {h && <section aria-label="Kesehatan pemrosesan" className={`glass flex flex-wrap items-center gap-x-6 gap-y-1 px-4 py-3 text-sm ${warn ? "border border-amber-500/60" : ""}`}>
        <strong>{warn ? "Perlu perhatian" : "Pemrosesan normal"}</strong>
        <span>Job menunggu: {h.jobsPending}{h.oldestPendingMin !== null ? ` (tertua ${h.oldestPendingMin} mnt)` : ""}</span>
        <span>Gagal: {h.jobsFailed}</span><span>Macet: {h.jobsStuck}</span>
        {h.lastErrors.length > 0 && <span className="w-full text-xs text-amber-300">Galat terakhir: {h.lastErrors.join(" | ")}</span>}
      </section>}

      <section aria-label="Laporan harian" className="glass flex flex-wrap gap-x-6 gap-y-1 px-4 py-3 text-sm">
        <strong>{data.report.sinceHours} jam terakhir</strong>
        <span>Laporan baru: {data.report.newSubmissions}</span><span>Diterima: {data.report.accepted}</span>
        <span>Ditolak: {data.report.rejected}</span><span>Minta perbaikan: {data.report.needsInfo}</span>
        <span>Foto galeri baru: {data.report.galleryPhotos}</span><span>Draf KLB baru: {data.report.klbDrafts}</span>
      </section>

      <div role="tablist" className="flex flex-wrap gap-2">
        {TABS.map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} type="button" onClick={() => { setTab(k); setSel(new Set()); }}
            className={`rounded-full border px-3 py-1.5 text-sm ${tab === k ? "bg-signal text-zinc-900 border-transparent" : "border-zinc-600"}`}>{l} ({data.queues[k]?.length ?? 0})</button>
        ))}
      </div>
      <p className="text-xs text-zinc-500">Total: {Object.entries(data.totals).map(([k, v]) => `${k} ${v}`).join(" · ") || "belum ada laporan"}</p>

      {msg && <p role="status" className="text-sm">{msg}</p>}
      {tab !== "ready" && items.length > 0 && (
        <div className="glass flex flex-col gap-2 p-3">
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Catatan untuk pengirim (wajib untuk tolak / minta perbaikan)" className="rounded border border-zinc-700 bg-transparent px-3 py-2 text-sm" />
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={btn} onClick={() => setSel(new Set(items.map((i) => i.id)))}>Pilih semua</button>
            {isAdmin && <button type="button" className={btn} disabled={busy || !sel.size} onClick={() => batch("accept")}>Terima ({sel.size})</button>}
            <button type="button" className={btn} disabled={busy || !sel.size} onClick={() => batch("request-info")}>Minta perbaikan</button>
            <button type="button" className={btn} disabled={busy || !sel.size} onClick={() => batch("reject")}>Tolak</button>
          </div>
        </div>
      )}

      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {items.length === 0 && <li className="glass px-4 py-6 text-center text-sm text-zinc-400 sm:col-span-2">Antrean kosong.</li>}
        {items.map((i) => (
          <li key={i.id} className={`glass flex gap-3 p-3 ${i.ageH >= 24 ? "border border-amber-500/50" : ""}`}>
            {tab !== "ready" && <input type="checkbox" aria-label={`Pilih ${i.publicId}`} checked={sel.has(i.id)} onChange={() => toggle(i.id)} className="mt-1" />}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {i.photo ? <img src={i.photo} alt={i.name ?? i.publicId} loading="lazy" className="h-16 w-20 shrink-0 rounded object-cover" /> : <span aria-hidden className="flex h-16 w-20 shrink-0 items-center justify-center rounded bg-white/5 text-xs text-zinc-500">tanpa foto</span>}
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{i.name ?? <em className="text-amber-300">belum teridentifikasi</em>}</p>
              <p className="text-xs text-zinc-400">{i.publicId} · {i.module} · {i.contributor ?? "?"} · {i.ageH} jam{i.ageH >= 24 ? " (prioritas)" : ""}</p>
              {i.dup && <p className="text-xs text-amber-300">Ada kandidat duplikat</p>}
              {i.unknown.length > 0 && <p className="truncate text-xs text-zinc-500">Belum diketahui: {i.unknown.join(", ")}</p>}
            </div>
          </li>
        ))}
      </ul>
      <p className="text-xs text-zinc-500">Detail, pencarian duplikat, dan penggabungan: <a className="underline" href="/admin/sensus">halaman Sensus</a>.</p>

      <section aria-label="Riwayat tindakan" className="flex flex-col gap-1">
        <h2 className="eyebrow">Riwayat tindakan terakhir</h2>
        <ul className="text-xs text-zinc-400">
          {data.history.length === 0 && <li>Belum ada tindakan.</li>}
          {data.history.map((e) => <li key={e.id}>{new Date(e.created_at).toLocaleString("id-ID")} · {e.event}{e.to_status ? ` → ${e.to_status}` : ""}</li>)}
        </ul>
      </section>
    </div>
  );
}
