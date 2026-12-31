"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

type Row = { id: string; run_date: string | null; train_number: string | null; raw_text: string; warnings: string[]; created_at: string;
  parsed: { title: string | null; kind: string; origin: string | null; destination: string | null; stops: { code: string; arrive: string | null; depart: string | null; pass: boolean }[]; resolved: { code: string; name: string | null }[] } };

export function KlbReview() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [dates, setDates] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);

  const [tick, setTick] = useState(0);
  const load = useCallback(() => setTick((n) => n + 1), []);
  useEffect(() => {
    let live = true;
    createClient().from("klb_drafts" as never).select("id, run_date, train_number, raw_text, warnings, created_at, parsed").in("status", ["draft", "needs_review"]).order("created_at").limit(50)
      .then(({ data, error }) => {
        if (!live) return;
        if (error) { setMsg("Gagal memuat."); return; }
        const list = (data ?? []) as unknown as Row[];
        setRows(list); setDates(Object.fromEntries(list.map((r) => [r.id, r.run_date ?? ""])));
      });
    return () => { live = false; };
  }, [tick]);

  async function decide(id: string, decision: "published" | "rejected") {
    setMsg(null);
    const res = await fetch(`/api/admin/klb-komunitas/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision, ...(dates[id] ? { run_date: dates[id] } : {}) }) });
    const b = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) { setMsg(b.error ?? "Gagal."); return; }
    load();
  }

  if (!rows) return <p className="text-sm text-zinc-400">{msg ?? "Memuat…"}</p>;
  return (
    <div className="flex flex-col gap-4">
      {msg && <p role="alert" className="text-sm text-red-300">{msg}</p>}
      {rows.length === 0 && <p className="glass px-4 py-6 text-center text-sm text-zinc-400">Tidak ada draf menunggu.</p>}
      {rows.map((r) => (
        <article key={r.id} className="glass flex flex-col gap-2 p-4 text-sm">
          <h2 className="font-semibold">KP/{r.train_number} {r.parsed.title ?? ""} <span className="text-xs font-normal text-zinc-400">{r.parsed.kind === "kirim_rangkaian" ? "kirim rangkaian" : "KLB"}</span></h2>
          <p className="text-zinc-400">{r.parsed.origin} → {r.parsed.destination} · {r.parsed.stops.length} stasiun · dikenali {r.parsed.resolved.filter((x) => x.name).length}</p>
          <label className="flex items-center gap-2 text-xs">Tanggal jalan
            <input type="date" value={dates[r.id] ?? ""} onChange={(e) => setDates({ ...dates, [r.id]: e.target.value })} className="rounded border border-zinc-700 bg-transparent px-2 py-1" />
          </label>
          {r.warnings.length > 0 && <ul className="list-disc pl-5 text-xs text-amber-300">{r.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}
          <details><summary className="cursor-pointer text-xs text-zinc-400">Pesan asli</summary><pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap text-xs">{r.raw_text}</pre></details>
          <div className="flex gap-2">
            <button type="button" onClick={() => decide(r.id, "published")} className="btn-signal text-sm">Terbitkan</button>
            <button type="button" onClick={() => decide(r.id, "rejected")} className="btn-ghost text-sm">Tolak</button>
          </div>
        </article>
      ))}
    </div>
  );
}
