"use client";

import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { KIND_LABEL, SARANA_KINDS, locoParts, photoUrl, type Photo } from "@/lib/gallery";

const PAGE = 24;

export function GalleryView() {
  const [sb] = useState(() => createClient() as unknown as SupabaseClient);
  const [kind, setKind] = useState("all");
  const [q, setQ] = useState("");
  const [qApplied, setQApplied] = useState("");
  const [rows, setRows] = useState<Photo[]>([]);
  const [more, setMore] = useState(false);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [canUpload, setCanUpload] = useState(false);
  const [open, setOpen] = useState<Photo | null>(null);

  useEffect(() => {
    let live = true;
    fetch("/api/me").then(async (r) => { if (live && r.ok) { const m = (await r.json()) as { role: string }; setCanUpload(true); } }).catch(() => {});
    return () => { live = false; };
  }, []);

  useEffect(() => {
    let live = true;
    (async () => {
      let query = sb.from("gallery_photos")
        .select("id, sarana_kind, sarana_class, unit_number, depot, livery_text, caption, photographer_name, storage_path, taken_on, status, created_at")
        .eq("status", "published").order("created_at", { ascending: false }).range(page * PAGE, page * PAGE + PAGE);
      if (kind !== "all") query = query.eq("sarana_kind", kind);
      if (qApplied) {
        const t = qApplied.replace(/[%,()]/g, " ").trim();
        query = query.or(`sarana_class.ilike.%${t}%,unit_number.ilike.%${t}%,depot.ilike.%${t}%,livery_text.ilike.%${t}%,photographer_name.ilike.%${t}%`);
      }
      const { data, error } = await query;
      if (!live) return;
      if (error) { setErr("Galeri gagal dimuat."); setLoading(false); return; }
      const list = (data ?? []) as Photo[];
      setMore(list.length > PAGE);
      setRows((prev) => (page === 0 ? list.slice(0, PAGE) : [...prev, ...list.slice(0, PAGE)]));
      setLoading(false);
    })();
    return () => { live = false; };
  }, [sb, kind, qApplied, page]);

  const reset = (fn: () => void) => { fn(); setPage(0); setRows([]); setLoading(true); setErr(null); };

  return (
    <>
      <form className="glass flex flex-wrap items-end gap-3 p-3" onSubmit={(e) => { e.preventDefault(); reset(() => setQApplied(q)); }}>
        <label className="flex min-w-40 flex-1 flex-col gap-1 text-xs text-zinc-400">Cari seri / nomor / depo / livery / fotografer
          <input value={q} onChange={(e) => setQ(e.target.value)} className="input-glass" placeholder="mis. CC 201" />
        </label>
        <label className="flex flex-col gap-1 text-xs text-zinc-400">Jenis sarana
          <select value={kind} onChange={(e) => reset(() => setKind(e.target.value))} className="input-glass">
            <option value="all">Semua</option>{SARANA_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <button className="btn-ghost" type="submit">Cari</button>
        {canUpload && <a href="/galeri/upload" className="btn-signal ml-auto">Unggah foto</a>}
      </form>
      {err && <p role="alert" className="glass px-4 py-3 text-sm text-red-300">{err}</p>}
      {!loading && rows.length === 0 && !err && <p className="glass px-4 py-6 text-center text-sm text-zinc-400">Belum ada foto yang cocok.</p>}
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {rows.map((p) => (
          <li key={p.id}>
            <button type="button" onClick={() => setOpen(p)} className="glass glass-hover block w-full overflow-hidden text-left">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photoUrl(p.storage_path)} alt={locoParts(p).unit ?? locoParts(p).series} loading="lazy" decoding="async" className="aspect-[4/3] w-full object-cover" />
              <span className="block p-2.5 text-xs">
                <span className="block text-sm font-semibold">{locoParts(p).series}</span>
                {locoParts(p).unit && <span className="block text-sm text-signal">{locoParts(p).unit}</span>}
                <span className="text-zinc-400">{KIND_LABEL[p.sarana_kind]}{p.livery_text ? ` · ${p.livery_text}` : ""}</span>
                <span className="block text-zinc-500">Foto: {p.photographer_name}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {loading && <p className="text-center text-sm text-zinc-500">Memuat…</p>}
      {more && !loading && <button className="btn-ghost self-center" onClick={() => { setLoading(true); setPage((n) => n + 1); }}>Muat lebih banyak</button>}
      {open && (
        <div role="dialog" aria-modal="true" aria-label="Foto sarana" className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3" onClick={() => setOpen(null)}>
          <div className="glass glass-strong max-h-full w-full max-w-3xl overflow-auto p-3" onClick={(e) => e.stopPropagation()}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photoUrl(open.storage_path)} alt={open.sarana_class} className="max-h-[70vh] w-full rounded-lg object-contain" />
            <p className="mt-2 font-semibold">{locoParts(open).unit ?? locoParts(open).series} <span className="font-normal text-zinc-400">· {KIND_LABEL[open.sarana_kind]}</span></p>
            <p className="text-sm text-zinc-400">{[locoParts(open).series, open.depot && `depo ${open.depot}`, open.livery_text && `livery ${open.livery_text}`, open.taken_on].filter(Boolean).join(" · ")}</p>
            {open.caption && <p className="mt-1 text-sm">{open.caption}</p>}
            <p className="mt-1 text-sm text-signal">Fotografer: {open.photographer_name}</p>
            <button className="btn-ghost mt-2" onClick={() => setOpen(null)}>Tutup</button>
          </div>
        </div>
      )}
    </>
  );
}
