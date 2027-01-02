"use client";

import { useEffect, useMemo, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { locoParts, photoUrl } from "@/lib/gallery";

type Row = { id: string; sarana_class: string; unit_number: string | null; livery_id: string | null; livery_text: string | null; storage_path: string; photographer_name: string; caption: string | null };
type Livery = { id: string; name: string; description: string | null };

/** Database lokomotif: per seri, tampil livery terdaftar (admin) beserta foto. Tanpa livery = "Standar". */
export function LokoLivery() {
  const [sb] = useState(() => createClient() as unknown as SupabaseClient);
  const [rows, setRows] = useState<Row[]>([]);
  const [liveries, setLiveries] = useState<Livery[]>([]);
  const [q, setQ] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState<Row | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const [a, b] = await Promise.all([
        sb.from("gallery_photos").select("id, sarana_class, unit_number, livery_id, livery_text, storage_path, photographer_name, caption")
          .eq("status", "published").eq("sarana_kind", "locomotive").order("sarana_class").limit(500),
        sb.from("liveries").select("id, name, description").is("archived_at", null).order("name").limit(200),
      ]);
      if (!live) return;
      if (a.error || b.error) setErr("Gagal memuat data lokomotif.");
      setRows(((a.data ?? []) as Row[]).map((r) => { const lp = locoParts({ sarana_kind: "locomotive", sarana_class: r.sarana_class, unit_number: r.unit_number }); return { ...r, sarana_class: lp.series, unit_number: lp.unit }; })); setLiveries((b.data ?? []) as Livery[]); setLoading(false);
    })();
    return () => { live = false; };
  }, [sb]);

  const series = useMemo(() => {
    const term = q.trim().toLowerCase();
    const bySeries = new Map<string, Map<string, Row[]>>();
    for (const r of rows) {
      if (term && !`${r.sarana_class} ${r.unit_number ?? ""} ${r.livery_text ?? ""}`.toLowerCase().includes(term)) continue;
      const lv = r.livery_text ?? "Standar";
      const m = bySeries.get(r.sarana_class) ?? new Map<string, Row[]>();
      const a = m.get(lv); if (a) a.push(r); else m.set(lv, [r]);
      bySeries.set(r.sarana_class, m);
    }
    return [...bySeries.entries()];
  }, [rows, q]);

  const field = "rounded-md border border-zinc-300 bg-transparent px-2 py-1.5 text-sm dark:border-zinc-700";
  return (
    <div className="flex flex-col gap-5">
      <input className={`${field} w-full`} placeholder="Cari seri, nomor lokomotif, atau livery…" value={q} onChange={(e) => setQ(e.target.value)} />
      {liveries.length > 0 && (
        <p className="text-xs text-zinc-400">Livery terdaftar: {liveries.map((l) => l.name).join(" · ")}</p>
      )}
      {err && <p role="alert" className="text-sm text-red-400">{err}</p>}
      {series.map(([cls, lvMap]) => (
        <section key={cls} className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{cls} <span className="text-xs font-normal text-zinc-400">· {[...lvMap.values()].reduce((n, a) => n + a.length, 0)} foto · {lvMap.size} tampilan</span></h2>
          <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
            {[...lvMap.entries()].sort((x, y) => (x[0] === "Standar" ? -1 : y[0] === "Standar" ? 1 : x[0].localeCompare(y[0]))).map(([lv, list]) => {
              const p = list[0];
              return (
                <li key={lv}>
                  <button type="button" onClick={() => setOpen(p)} className="w-full overflow-hidden rounded-lg border border-zinc-200 text-left dark:border-zinc-800">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={photoUrl(p.storage_path)} alt={`${cls} ${lv}`} loading="lazy" decoding="async" className="aspect-[4/3] w-full object-cover" />
                    <span className="block px-2.5 py-2">
                      <span className="block truncate text-sm font-medium">{lv}</span>
                      <span className="block truncate text-xs text-zinc-400">{[...new Set(list.map((x) => x.unit_number).filter(Boolean))].join(", ") || cls}{list.length > 1 ? ` · ${list.length} foto` : ""}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {!loading && !err && series.length === 0 && <p className="py-6 text-center text-sm text-zinc-500">Belum ada lokomotif.</p>}
      {loading && <p className="text-xs text-zinc-500">Memuat…</p>}
      {open && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={() => setOpen(null)}>
          <div className="max-h-full w-full max-w-2xl overflow-auto rounded-lg bg-zinc-900 p-3 text-zinc-100" onClick={(e) => e.stopPropagation()}>
            <p className="mb-2 text-sm font-semibold">{open.sarana_class} · {open.livery_text ?? "Standar"}{open.unit_number ? ` · ${open.unit_number}` : ""}</p>
            <div className="flex flex-col gap-3">
              {rows.filter((r) => r.sarana_class === open.sarana_class && (r.livery_text ?? "Standar") === (open.livery_text ?? "Standar")).map((p) => (
                <figure key={p.id}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={photoUrl(p.storage_path)} alt={p.sarana_class} className="max-h-[60vh] w-full rounded object-contain" />
                  <figcaption className="mt-1 text-xs text-zinc-400">{p.caption ? `${p.caption} · ` : ""}Foto: {p.photographer_name}</figcaption>
                </figure>
              ))}
            </div>
            <button type="button" onClick={() => setOpen(null)} className="mt-3 rounded border border-zinc-600 px-3 py-1 text-sm">Tutup</button>
          </div>
        </div>
      )}
    </div>
  );
}
