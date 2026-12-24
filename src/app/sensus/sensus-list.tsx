"use client";

import { useCallback, useEffect, useState } from "react";
import { MODULE_LABEL, SENSUS_MODULES, type SensusModule } from "@/lib/sensus/schemas";

type Row = { id: string; public_id: string; module: SensusModule; payload: Record<string, unknown>; contributor_name: string | null; source_reference: string; created_at: string; status: string };
type Summary = { correct: number; incorrect: number; additional: number; eligible_correct: number; meets_threshold: boolean } | null;

export function SensusList() {
  const [mine, setMine] = useState(false);
  const [mod, setMod] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sums, setSums] = useState<Record<string, Summary>>({});
  const [flash, setFlash] = useState<string | null>(null);

  const load = useCallback(async (before?: string) => {
    const p = new URLSearchParams({ limit: "20" });
    if (mine) p.set("mine", "1");
    if (mod) p.set("module", mod);
    if (before) p.set("before", before);
    const res = await fetch(`/api/sensus/submissions?${p}`);
    const j = await res.json().catch(() => ({}));
    if (!res.ok) { setErr(res.status === 401 ? "Masuk dulu untuk melihat pengajuan Anda." : (j.error ?? "Gagal memuat.")); return; }
    setErr(null);
    setRows((r) => (before ? [...r, ...j.data] : j.data));
    setNext(j.next);
  }, [mine, mod]);
  // Pengambilan data awal/ganti filter: setState terjadi setelah await, bukan sinkron.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);

  async function summary(id: string) {
    const res = await fetch(`/api/sensus/submissions/${id}/assess`);
    const j = await res.json().catch(() => ({}));
    if (res.ok) setSums((s) => ({ ...s, [id]: j.summary }));
  }
  async function assess(id: string, verdict: "correct" | "incorrect") {
    const comment = verdict === "incorrect" ? prompt("Alasan (wajib):") ?? "" : undefined;
    if (verdict === "incorrect" && !comment) return;
    const res = await fetch(`/api/sensus/submissions/${id}/assess`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ verdict, comment }) });
    const j = await res.json().catch(() => ({}));
    setFlash(res.ok ? "Penilaian tersimpan." : res.status === 401 ? "Masuk dulu untuk menilai." : (j.error ?? "Gagal menilai."));
    if (res.ok) void summary(id);
  }

  const sel = "rounded border border-zinc-300 bg-transparent px-2 py-1 text-sm dark:border-zinc-700";
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <select className={sel} value={mod} onChange={(e) => setMod(e.target.value)}>
          <option value="">Semua jenis</option>
          {SENSUS_MODULES.map((m) => <option key={m} value={m}>{MODULE_LABEL[m]}</option>)}
        </select>
        <label className="flex items-center gap-1"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Pengajuan saya</label>
      </div>
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
      {flash && <p role="status" className="text-sm">{flash}</p>}
      {rows.length === 0 && !err && <p className="text-sm text-zinc-500">Belum ada data.</p>}
      <ul className="flex flex-col gap-3">
        {rows.map((r) => {
          const sm = sums[r.id];
          return (
            <li key={r.id} className="flex flex-col gap-2 rounded border border-zinc-200 p-3 text-sm dark:border-zinc-800">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <strong>{String(r.payload.number ?? r.payload.name ?? r.public_id)}</strong>
                <span className="text-xs text-zinc-500">{r.public_id} · {MODULE_LABEL[r.module]}{mine ? ` · ${r.status}` : ""}</span>
              </div>
              <p className="text-zinc-500">Sumber: {r.source_reference}{r.contributor_name ? ` · oleh ${r.contributor_name}` : ""}</p>
              {!mine && r.status === "accepted" && (
                <div className="flex flex-wrap items-center gap-2">
                  <button className="underline" onClick={() => void summary(r.id)}>Lihat penilaian</button>
                  <button className="rounded border px-2 py-1" onClick={() => void assess(r.id, "correct")}>Benar</button>
                  <button className="rounded border px-2 py-1" onClick={() => void assess(r.id, "incorrect")}>Keliru</button>
                  {sm && <span className="text-xs text-zinc-500">benar {sm.correct} · keliru {sm.incorrect}{sm.meets_threshold ? " · memenuhi ambang komunitas (bukan verifikasi resmi)" : ""}</span>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {next && <button className="self-start rounded border px-3 py-1.5 text-sm" onClick={() => void load(next)}>Muat lebih banyak</button>}
    </div>
  );
}
