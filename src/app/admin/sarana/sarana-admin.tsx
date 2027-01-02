"use client";

import { useCallback, useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";

type Livery = { id: string; name: string; description: string | null };
type Unit = { id: string; loco_number: string; livery_id: string };
const seriesOf = (n: string) => { const m = n.trim().match(/^([A-Za-z]+)\s*(\d{3})/); return m ? `${m[1].toUpperCase()} ${m[2]}` : null; };

/** Daftar livery lokomotif + nomor unit yang berlivery khusus (dipakai peta untuk memilih foto ikon). Hanya admin. */
export function SaranaAdmin() {
  const [sb] = useState(() => createClient() as unknown as SupabaseClient);
  const [liveries, setLiveries] = useState<Livery[]>([]);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [units, setUnits] = useState<Unit[]>([]);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const a = await sb.from("liveries").select("id, name, description").is("archived_at", null).order("name");
    setLiveries((a.data ?? []) as Livery[]);
    const u = await sb.from("locomotives").select("id, loco_number, livery_id").not("livery_id", "is", null).is("archived_at", null).order("loco_number").limit(1000);
    setUnits((u.data ?? []) as Unit[]);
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

  async function addUnits(l: Livery) {
    const nums = (draft[l.id] ?? "").split(/[\n,;]+/).map((x) => x.trim().replace(/\s+/g, " ")).filter((x) => x.length >= 4);
    if (!nums.length) return;
    const rows = nums.map((n) => ({ loco_number: n, class: seriesOf(n), livery_id: l.id, source_reference: "didaftarkan admin" }));
    const { error } = await sb.from("locomotives").upsert(rows, { onConflict: "number_normalized" });
    setMsg(error ? { ok: false, text: "Gagal mendaftarkan unit." } : { ok: true, text: `${nums.length} unit didaftarkan ke livery “${l.name}”.` });
    if (!error) setDraft((d) => ({ ...d, [l.id]: "" }));
    await load();
  }

  async function removeUnit(u: Unit) {
    const { error } = await sb.from("locomotives").update({ livery_id: null }).eq("id", u.id);
    setMsg(error ? { ok: false, text: "Gagal melepas unit." } : { ok: true, text: `${u.loco_number} kembali ke livery biasa.` });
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
            <li key={l.id} className="glass flex flex-col gap-2 px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <strong>{l.name}</strong><span className="text-zinc-400">{l.description ?? ""}</span>
                <button type="button" className="btn-ghost ml-auto" onClick={() => void archive(l)}>Sembunyikan</button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {units.filter((u) => u.livery_id === l.id).map((u) => (
                  <button key={u.id} type="button" onClick={() => void removeUnit(u)} title="Lepas dari livery ini" className="rounded-full border border-zinc-600 px-2 py-0.5 text-xs">{u.loco_number} ×</button>
                ))}
                {!units.some((u) => u.livery_id === l.id) && <span className="text-xs text-zinc-500">Belum ada unit terdaftar.</span>}
              </div>
              <div className="flex gap-2">
                <input value={draft[l.id] ?? ""} onChange={(e) => setDraft((d) => ({ ...d, [l.id]: e.target.value }))} placeholder="Nomor unit berlivery ini, pisahkan koma (CC 206 13 29, CC 206 13 30)" className="input-glass min-w-0 flex-1" maxLength={400} />
                <button type="button" className="btn-signal" onClick={() => void addUnits(l)}>Daftarkan</button>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
