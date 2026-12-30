"use client";

import { useEffect, useMemo, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { KIND_LABEL, photoUrl, type Photo } from "@/lib/gallery";

const PAGE = 60;

/** Database sarana berbasis foto unggahan kontributor/admin (Galeri). Satu kartu per unit/seri, kredit fotografer selalu tampil. */
export function SaranaPhotos() {
  const [sb] = useState(() => createClient() as unknown as SupabaseClient);
  const [q, setQ] = useState("");
  const [qa, setQa] = useState("");
  const [rows, setRows] = useState<Photo[]>([]);
  const [page, setPage] = useState(0);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<Photo[] | null>(null);

  useEffect(() => { const t = setTimeout(() => { setQa(q.trim()); setPage(0); }, 300); return () => clearTimeout(t); }, [q]);

  useEffect(() => {
    let live = true;
    (async () => {
      setLoading(true); setErr(null);
      let query = sb.from("gallery_photos")
        .select("id, sarana_kind, sarana_class, unit_number, depot, livery_text, caption, photographer_name, storage_path, taken_on, status, created_at")
        .eq("status", "published").order("sarana_class").order("unit_number").range(page * PAGE, page * PAGE + PAGE);
      if (qa) { const s = qa.replace(/[%,()]/g, " "); query = query.or(`sarana_class.ilike.%${s}%,unit_number.ilike.%${s}%,livery_text.ilike.%${s}%`); }
      const { data, error } = await query;
      if (!live) return;
      if (error) { setErr("Gagal memuat foto sarana."); setLoading(false); return; }
      const list = (data ?? []) as Photo[];
      setMore(list.length > PAGE);
      const slice = list.slice(0, PAGE);
      setRows((prev) => (page === 0 ? slice : [...prev, ...slice]));
      setLoading(false);
    })();
    return () => { live = false; };
  }, [sb, qa, page]);

  const groups = useMemo(() => {
    const m = new Map<string, Photo[]>();
    for (const p of rows) {
      const k = `${p.sarana_class}|${p.unit_number ?? ""}`;
      const a = m.get(k); if (a) a.push(p); else m.set(k, [p]);
    }
    return [...m.values()];
  }, [rows]);

  const field = "rounded-md border border-zinc-300 bg-transparent px-2 py-1.5 text-sm dark:border-zinc-700";
  return (
    <div className="flex flex-col gap-3">
      <input className={`${field} w-full`} placeholder="Cari seri, nomor unit, atau livery…" value={q} onChange={(e) => setQ(e.target.value)} />
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {groups.map((g) => {
          const p = g[0];
          return (
            <li key={p.id}>
              <button type="button" onClick={() => setOpen(g)} className="w-full overflow-hidden rounded-lg border border-zinc-200 text-left dark:border-zinc-800">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photoUrl(p.storage_path)} alt={`${p.sarana_class} ${p.unit_number ?? ""}`} loading="lazy" decoding="async" className="aspect-[4/3] w-full object-cover" />
                <span className="block px-2 py-1.5 text-xs">
                  <span className="block text-sm font-medium">{p.sarana_class}{p.unit_number ? ` · ${p.unit_number}` : ""}</span>
                  <span className="block text-zinc-500">{KIND_LABEL[p.sarana_kind as keyof typeof KIND_LABEL] ?? p.sarana_kind}{p.livery_text ? ` · ${p.livery_text}` : ""}{g.length > 1 ? ` · ${g.length} foto` : ""}</span>
                  <span className="block text-zinc-500">Foto: {p.photographer_name}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {!loading && !err && groups.length === 0 && <p className="py-6 text-center text-sm text-zinc-500">Belum ada foto sarana. Kontributor/admin dapat mengunggah lewat Galeri.</p>}
      {loading && <p className="text-xs text-zinc-500">Memuat…</p>}
      {more && !loading && <button type="button" onClick={() => setPage(page + 1)} className="self-center text-sm underline">Muat lebih banyak</button>}
      {open && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={() => setOpen(null)}>
          <div className="max-h-full w-full max-w-2xl overflow-auto rounded-lg bg-zinc-900 p-3 text-zinc-100" onClick={(e) => e.stopPropagation()}>
            <p className="mb-2 text-sm font-semibold">{open[0].sarana_class}{open[0].unit_number ? ` · ${open[0].unit_number}` : ""}</p>
            <div className="flex flex-col gap-3">
              {open.map((p) => (
                <figure key={p.id}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={photoUrl(p.storage_path)} alt={p.sarana_class} className="max-h-[60vh] w-full rounded object-contain" />
                  <figcaption className="mt-1 text-xs text-zinc-400">Foto: {p.photographer_name}{p.livery_text ? ` · livery ${p.livery_text}` : ""}{p.caption ? ` · ${p.caption}` : ""}</figcaption>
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
