"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

type St = { public_id: string; name: string; code?: string | null };

/** Pencarian cepat: angka = nomor KA; selain itu = nama stasiun. */
export function QuickSearch() {
  const r = useRouter();
  const [q, setQ] = useState("");
  const [st, setSt] = useState<St[]>([]);
  const isTrain = /^(ka\s*)?\d{1,5}[a-z]?$/i.test(q.trim());

  useEffect(() => {
    const v = q.trim();
    if (v.length < 2 || isTrain) { const t = setTimeout(() => setSt([]), 0); return () => clearTimeout(t); }
    const ac = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/stations?q=${encodeURIComponent(v)}&limit=6`, { signal: ac.signal })
        .then((res) => (res.ok ? res.json() : { data: [] }))
        .then((j: { data?: St[] }) => setSt(j.data ?? []))
        .catch(() => {});
    }, 250);
    return () => { clearTimeout(t); ac.abort(); };
  }, [q, isTrain]);

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); if (isTrain) r.push(`/kereta/${encodeURIComponent(q.trim().replace(/^ka\s*/i, ""))}`); else if (st[0]) r.push(`/stasiun/${st[0].public_id}`); }}
      className="flex flex-col gap-2"
    >
      <div className="flex gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} className="input-glass flex-1" placeholder="Nomor KA (181) atau nama stasiun (Solo Balapan)" aria-label="Cari kereta atau stasiun" />
        <button className="btn-signal" type="submit">Cari</button>
      </div>
      {isTrain && <p className="text-xs text-zinc-400">Enter untuk membuka jadwal KA {q.trim().replace(/^ka\s*/i, "")}.</p>}
      {st.length > 0 && (
        <ul className="glass divide-y divide-white/5 text-sm">
          {st.map((s) => <li key={s.public_id}><Link href={`/stasiun/${s.public_id}`} className="block px-3 py-2 hover:bg-white/5">{s.name}{s.code ? ` (${s.code})` : ""} <span className="text-xs text-zinc-500">jadwal stasiun →</span></Link></li>)}
        </ul>
      )}
    </form>
  );
}
