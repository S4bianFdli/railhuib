"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

type Row = { id: string; train_number: string | null; run_date: string | null; parsed: { title: string | null; kind: string; stops: { code: string; arrive: string | null; depart: string | null; pass: boolean }[]; resolved: { code: string; name: string | null }[] } };

export function KlbList() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    const sb = createClient();
    const since = new Date(Date.now() - 36 * 3600_000).toISOString().slice(0, 10);
    sb.from("klb_drafts" as never).select("id, train_number, run_date, parsed").eq("status", "published").gte("run_date", since).order("run_date").limit(60)
      .then(({ data, error }) => { if (error) setErr(true); else setRows((data ?? []) as unknown as Row[]); });
  }, []);
  if (err) return <p role="alert" className="text-sm text-red-300">Gagal memuat KLB.</p>;
  if (!rows) return <p className="text-sm text-zinc-400">Memuat…</p>;
  if (!rows.length) return <p className="glass px-4 py-6 text-center text-sm text-zinc-400">Belum ada KLB terbit.</p>;
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((r) => {
        const st = r.parsed.stops, rs = r.parsed.resolved;
        const first = st[0], last = st[st.length - 1];
        return (
          <li key={r.id} className="glass p-4">
            <p className="text-xs text-zinc-400">{r.run_date} · {r.parsed.kind === "kirim_rangkaian" ? "Kirim rangkaian" : "KLB"} · info komunitas</p>
            <h2 className="mt-0.5 text-base font-semibold">KP/{r.train_number}{r.parsed.title ? ` · ${r.parsed.title}` : ""}</h2>
            <p className="mt-1 text-sm">{rs[0]?.name ?? first.code} <span className="text-zinc-400">{first.depart}</span> → {rs[rs.length - 1]?.name ?? last.code} <span className="text-zinc-400">{last.arrive}</span></p>
          </li>
        );
      })}
    </ul>
  );
}
