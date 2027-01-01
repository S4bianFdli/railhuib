"use client";

import { useCallback, useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";

type Livery = { id: string; name: string; description: string | null };

/** Daftar livery lokomotif yang dikelola admin. Pengunggah memilih dari daftar ini saat mengunggah foto lokomotif. */
export function SaranaAdmin() {
  const [sb] = useState(() => createClient() as unknown as SupabaseClient);
  const [liveries, setLiveries] = useState<Livery[]>([]);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const a = await sb.from("liveries").select("id, name, description").is("archived_at", null).order("name");
    setLiveries((a.data ?? []) as Livery[]);
  }, [sb]);
  useEffect(() => { void load(); }, [load]); // eslint-disable-line react-hooks/set-state-in-effect

  async function add() {
    const n = name.trim();
    if (!n) return;
    const { error } = await sb.from("liveries").insert({ name: n, description: desc.trim() || null, source_reference: "diinput admin" });
    setMsg(error ? { ok: false, text: "Gagal menambah livery (nama mungkin sudah ada)." } : { ok: true, text: `Livery “${n}” ditambahkan.` });
    if (!error) { setName(""); setDesc(""); }
    await load();
  }

  async function archive(l: Livery) {
    if (!confirm(`Sembunyikan livery “${l.name}” dari pilihan unggah? Foto yang sudah ada tidak berubah.`)) return;
    const { error } = await sb.from("liveries").update({ archived_at: new Date().toISOString() }).eq("id", l.id);
    setMsg(error ? { ok: false, text: "Gagal menyembunyikan livery." } : { ok: true, text: `Livery “${l.name}” disembunyikan.` });
    await load();
  }

  return (
    <div className="flex flex-col gap-6">
      {msg && <p role={msg.ok ? "status" : "alert"} className={`rounded-lg px-3 py-2 text-sm ${msg.ok ? "bg-emerald-900/70" : "bg-red-900/70"}`}>{msg.text}</p>}
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">Tambah livery</h2>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nama livery (mis. Vintage)" className="input-glass" maxLength={80} />
        <input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Keterangan, mis. seri yang memakai (opsional)" className="input-glass" maxLength={200} />
        <button className="btn-signal self-start" onClick={() => void add()}>Tambah</button>
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">Livery terdaftar</h2>
        <ul className="flex flex-col gap-1 text-sm">
          {liveries.length === 0 && <li className="text-zinc-500">Belum ada livery.</li>}
          {liveries.map((l) => (
            <li key={l.id} className="glass flex flex-wrap items-center gap-2 px-3 py-1.5">
              <strong>{l.name}</strong><span className="text-zinc-400">{l.description ?? ""}</span>
              <button type="button" className="btn-ghost ml-auto" onClick={() => void archive(l)}>Sembunyikan</button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
