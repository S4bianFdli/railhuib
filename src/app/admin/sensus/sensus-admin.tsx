"use client";

import { useCallback, useEffect, useState } from "react";

type Row = {
  id: string; public_id: string; module: string; action: string; payload: Record<string, unknown>; unknown_fields: string[];
  source_reference: string; evidence_note: string | null; status: string; contributor_name: string | null; observed_on: string | null;
  review_message: string | null; submitted_at: string | null;
};
type Cand = { entity_type: string; entity_id: string; public_id: string; label: string; score: string; method: string; reasons: string[]; status: string };

const btn = "rounded border border-zinc-300 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-zinc-700";

export function SensusAdmin({ isAdmin }: { isAdmin: boolean }) {
  const [status, setStatus] = useState("submitted");
  const [rows, setRows] = useState<Row[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [cands, setCands] = useState<Record<string, Cand[]>>({});
  const [note, setNote] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/admin/sensus/queue?status=${status}`);
    const j = await res.json().catch(() => ({}));
    if (!res.ok) { setMsg(j.error ?? "Gagal memuat."); return; }
    setRows(j.data ?? []);
  }, [status]);
  // Pengambilan data awal/ganti filter: setState terjadi setelah await, bukan sinkron.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);

  async function act(r: Row, action: string, extra: Record<string, unknown> = {}) {
    setBusy(r.id + action); setMsg(null);
    const res = await fetch(`/api/admin/sensus/${r.id}/${action}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: note[r.id] || undefined, ...extra }),
    });
    const j = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) setMsg(`${r.public_id}: ${j.error ?? "gagal"}`);
    else setMsg(`${r.public_id}: ${action} berhasil${j.warnings?.length ? " — perhatian: " + j.warnings.join("; ") : ""}`);
    void load();
  }

  async function match(r: Row) {
    const key = String(r.payload.number ?? r.payload.name ?? "");
    const res = await fetch(`/api/sensus/match?module=${r.module}&q=${encodeURIComponent(key)}`);
    const j = await res.json().catch(() => ({}));
    setCands((c) => ({ ...c, [r.id]: res.ok ? j.data : [] }));
    if (!res.ok) setMsg(j.error ?? "Pencocokan gagal.");
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <select className="rounded border border-zinc-300 bg-transparent px-2 py-1 text-sm dark:border-zinc-700" value={status} onChange={(e) => setStatus(e.target.value)}>
          {["submitted", "needs_info", "accepted", "rejected", "merged", "all"].map((s) => <option key={s}>{s}</option>)}
        </select>
        <button className={btn} onClick={() => void load()}>Muat ulang</button>
        <span className="text-sm text-zinc-500">{rows.length} pengajuan</span>
      </div>
      {msg && <p role="status" className="text-sm">{msg}</p>}
      {rows.map((r) => (
        <article key={r.id} className="flex flex-col gap-3 rounded border border-zinc-200 p-4 dark:border-zinc-800">
          <header className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-medium">{r.public_id} · {r.module} · {r.action}</h2>
            <span className="text-xs text-zinc-500">{r.status} · oleh {r.contributor_name ?? "?"}</span>
          </header>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            {Object.entries(r.payload).map(([k, v]) => (<div key={k} className="contents"><dt className="text-zinc-500">{k}</dt><dd>{Array.isArray(v) ? v.join(", ") : String(v)}</dd></div>))}
            {r.unknown_fields.length > 0 && (<div className="contents"><dt className="text-zinc-500">belum diketahui</dt><dd>{r.unknown_fields.join(", ")}</dd></div>)}
            <dt className="text-zinc-500">sumber</dt><dd>{r.source_reference}</dd>
            {r.evidence_note && (<><dt className="text-zinc-500">bukti</dt><dd>{r.evidence_note}</dd></>)}
          </dl>
          {r.review_message && <p className="text-sm text-zinc-500">Catatan peninjau: {r.review_message}</p>}
          {r.status === "submitted" && (
            <>
              <button className={`${btn} self-start`} onClick={() => void match(r)}>Cari kandidat duplikat</button>
              {cands[r.id] && (cands[r.id].length === 0 ? <p className="text-sm text-zinc-500">Tidak ada kandidat duplikat.</p> : (
                <ul className="flex flex-col gap-1 text-sm">
                  {cands[r.id].map((c) => (
                    <li key={c.entity_id} className="flex flex-wrap items-center gap-2">
                      <span>{c.public_id} · {c.label} · skor {c.score} · {c.reasons.join(", ")} · {c.status}</span>
                      {isAdmin && <button className={btn} disabled={busy !== null} onClick={() => { if (confirm(`Gabungkan ${r.public_id} ke ${c.public_id}?`)) void act(r, "merge", { targetEntityId: c.entity_id }); }}>Gabungkan</button>}
                    </li>
                  ))}
                </ul>
              ))}
              <input className="rounded border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700" placeholder="Catatan/pesan (wajib untuk tolak & minta perbaikan)"
                value={note[r.id] ?? ""} onChange={(e) => setNote({ ...note, [r.id]: e.target.value })} />
              <div className="flex flex-wrap gap-2">
                {isAdmin && <button className={btn} disabled={busy !== null} onClick={() => void act(r, "accept")}>Terima</button>}
                <button className={btn} disabled={busy !== null} onClick={() => void act(r, "request-info")}>Minta perbaikan</button>
                <button className={btn} disabled={busy !== null} onClick={() => { if (confirm(`Tolak ${r.public_id}?`)) void act(r, "reject"); }}>Tolak</button>
              </div>
            </>
          )}
          {isAdmin && r.status === "accepted" && (
            <div className="flex gap-2">
              <button className={btn} disabled={busy !== null} onClick={() => void act(r, "community", { apply: true })}>Terapkan label komunitas</button>
              <button className={btn} disabled={busy !== null} onClick={() => void act(r, "community", { apply: false })}>Cabut label</button>
            </div>
          )}
        </article>
      ))}
    </div>
  );
}
