"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { BASIS_LABEL, CATEGORY_LABEL, INBOX_CATEGORIES } from "@/lib/inbox/schemas";

type Pub = { public_id: string; title: string; summary: string; body: string | null; category: keyof typeof CATEGORY_LABEL; basis: string; source_name: string | null; source_url: string | null; valid_until: string | null; revision: number; correction_note: string | null; published_at: string; updated_at: string };

export function InfoFeed() {
  const entity = useSearchParams().get("entity") ?? "";
  const [rows, setRows] = useState<Pub[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [category, setCategory] = useState("");
  const [q, setQ] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (before?: string) => {
    const p = new URLSearchParams({ limit: "15" });
    if (category) p.set("category", category); if (q.trim()) p.set("q", q.trim()); if (entity) p.set("entity", entity); if (before) p.set("before", before);
    const res = await fetch(`/api/info?${p}`);
    const j = await res.json().catch(() => ({}));
    setLoading(false);
    if (!res.ok) { setErr(j.error ?? "Gagal memuat."); return; }
    setErr(null); setRows((r) => (before ? [...r, ...j.data] : j.data)); setNext(j.next);
  }, [category, q, entity]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);

  const inp = "rounded border border-zinc-300 bg-transparent px-2 py-1.5 text-sm dark:border-zinc-700";
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <select className={inp} value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">Semua jenis</option>
          {INBOX_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
        </select>
        <input className={inp} placeholder="Cari…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {entity && <p className="text-xs text-zinc-500">Menampilkan info terkait: {entity}</p>}
      {loading && <p className="text-sm text-zinc-500">Memuat…</p>}
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
      {!loading && !err && rows.length === 0 && <p className="text-sm text-zinc-500">Belum ada info.</p>}
      <ul className="flex flex-col gap-3">
        {rows.map((r) => (
          <li key={r.public_id}>
            <details className="rounded border border-zinc-200 p-3 text-sm dark:border-zinc-800">
              <summary className="cursor-pointer font-medium">{r.title}</summary>
              <p className="mt-1 text-xs text-zinc-500">{CATEGORY_LABEL[r.category]} · {BASIS_LABEL[r.basis]} · {new Date(r.published_at).toLocaleDateString("id-ID")}{r.revision > 1 ? ` · diperbarui (rev. ${r.revision})` : ""}</p>
              <p className="mt-2">{r.summary}</p>
              {r.body && <p className="mt-2 whitespace-pre-wrap">{r.body}</p>}
              {r.correction_note && <p className="mt-2 rounded bg-amber-50 p-2 text-xs dark:bg-amber-950">Koreksi: {r.correction_note}</p>}
              {r.valid_until && <p className="mt-2 text-xs text-zinc-500">Berlaku sampai {r.valid_until}</p>}
              {(r.source_name || r.source_url) && <p className="mt-2 break-all text-xs text-zinc-500">Sumber: {r.source_name}{r.source_url && <> — <a className="underline" href={r.source_url} target="_blank" rel="noopener noreferrer nofollow">{r.source_url}</a></>}</p>}
            </details>
          </li>
        ))}
      </ul>
      {next && <button className="self-start rounded border px-3 py-1.5 text-sm" onClick={() => void load(next)}>Muat lebih banyak</button>}
    </div>
  );
}
