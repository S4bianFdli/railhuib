"use client";

import { useCallback, useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { parseUnit } from "@/lib/sarana";

type Livery = { id: string; name: string };
type Loco = { id: string; loco_number: string; class: string | null; depot: string | null; livery_id: string | null };

export function SaranaAdmin() {
  const [sb] = useState(() => createClient() as unknown as SupabaseClient);
  const [liveries, setLiveries] = useState<Livery[]>([]);
  const [locos, setLocos] = useState<Loco[]>([]);
  const [q, setQ] = useState("");
  const [newLivery, setNewLivery] = useState("");
  const [bulk, setBulk] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const a = await sb.from("liveries").select("id, name").is("archived_at", null).order("name");
    let l = sb.from("locomotives").select("id, loco_number, class, depot, livery_id").is("archived_at", null).order("loco_number").limit(200);
    if (q.trim()) l = l.ilike("loco_number", `%${q.trim()}%`);
    const b = await l;
    setLiveries((a.data ?? []) as Livery[]); setLocos((b.data ?? []) as Loco[]);
  }, [sb, q]);
  useEffect(() => { void load(); }, [load]); // eslint-disable-line react-hooks/set-state-in-effect

  async function addLivery() {
    const name = newLivery.trim();
    if (!name) return;
    const { error } = await sb.from("liveries").insert({ name, source_reference: "diinput admin" });
    setMsg(error ? { ok: false, text: "Gagal menambah livery (nama mungkin sudah ada)." } : { ok: true, text: `Livery “${name}” ditambahkan.` });
    if (!error) setNewLivery("");
    await load();
  }

  async function importBulk() {
    // Per baris: NOMOR ; depo(opsional) ; livery(opsional). Contoh: CC 201 83 31;PWT;Vintage
    const lines = bulk.split("\n").map((l) => l.trim()).filter(Boolean);
    setBusy(true); setMsg(null);
    let added = 0, updated = 0; const bad: string[] = [];
    const lv = new Map(liveries.map((x) => [x.name.toLowerCase(), x.id]));
    for (const line of lines) {
      const [rawNo, rawDepot, rawLivery] = line.split(/;|\t/).map((x) => x.trim());
      const p = parseUnit(rawNo ?? "");
      if (!p) { bad.push(line); continue; }
      let liveryId: string | null = null;
      if (rawLivery) {
        liveryId = lv.get(rawLivery.toLowerCase()) ?? null;
        if (!liveryId) {
          const ins = await sb.from("liveries").insert({ name: rawLivery, source_reference: "diinput admin (impor unit)" }).select("id").single();
          if (ins.error || !ins.data) { bad.push(line); continue; }
          liveryId = (ins.data as { id: string }).id; lv.set(rawLivery.toLowerCase(), liveryId);
        }
      }
      const depot = (rawDepot || p.depot || "").toUpperCase() || null;
      const ex = await sb.from("locomotives").select("id").eq("loco_number", p.unit).is("archived_at", null).maybeSingle();
      const row = { loco_number: p.unit, class: p.cls, depot, ...(rawLivery ? { livery_id: liveryId } : {}) };
      const r = ex.data
        ? await sb.from("locomotives").update(row).eq("id", (ex.data as { id: string }).id)
        : await sb.from("locomotives").insert({ ...row, source_reference: "diinput admin" });
      if (r.error) bad.push(line); else if (ex.data) updated++; else added++;
    }
    setBusy(false);
    setMsg({ ok: bad.length === 0, text: `${added} unit baru, ${updated} diperbarui.${bad.length ? ` ${bad.length} baris gagal/tidak terbaca: ${bad.slice(0, 3).join(" | ")}` : ""}` });
    setBulk(""); await load();
  }

  async function setLivery(l: Loco, liveryId: string) {
    const { error } = await sb.from("locomotives").update({ livery_id: liveryId || null }).eq("id", l.id);
    setMsg(error ? { ok: false, text: "Gagal mengubah livery." } : null);
    await load();
  }

  return (
    <div className="flex flex-col gap-8">
      {msg && <p role={msg.ok ? "status" : "alert"} className={`rounded-lg px-3 py-2 text-sm ${msg.ok ? "bg-emerald-900/70" : "bg-red-900/70"}`}>{msg.text}</p>}
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">Livery</h2>
        <div className="flex gap-2"><input value={newLivery} onChange={(e) => setNewLivery(e.target.value)} placeholder="Nama livery (mis. Vintage)" className="input-glass" maxLength={80} /><button className="btn-signal" onClick={() => void addLivery()}>Tambah</button></div>
        <p className="text-sm text-zinc-400">{liveries.length ? liveries.map((x) => x.name).join(" · ") : "Belum ada livery."}</p>
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">Impor unit lokomotif</h2>
        <p className="text-xs text-zinc-400">Satu unit per baris: <code>NOMOR;depo;livery</code> — depo & livery opsional. Contoh: <code>CC 201 83 31;PWT;Vintage</code> atau <code>CC 206 13 63;YK</code>. Livery yang belum ada dibuat otomatis. Seri yang dikenali: CC 201, 203, 204, 206, dst. (diambil dari nomor).</p>
        <textarea value={bulk} onChange={(e) => setBulk(e.target.value)} rows={6} className="input-glass font-mono text-xs" />
        <button className="btn-signal self-start" disabled={busy} onClick={() => void importBulk()}>{busy ? "Memproses…" : "Impor"}</button>
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">Daftar unit</h2>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari nomor (mis. CC 201)" className="input-glass" />
        <ul className="flex flex-col gap-1 text-sm">
          {locos.length === 0 && <li className="text-zinc-500">Belum ada unit. Impor di atas — data unit tidak diisi otomatis karena tidak boleh dikarang.</li>}
          {locos.map((l) => (
            <li key={l.id} className="glass flex flex-wrap items-center gap-2 px-3 py-1.5">
              <strong>{l.loco_number}</strong><span className="text-zinc-400">{l.depot ? `depo ${l.depot}` : ""}</span>
              <select value={l.livery_id ?? ""} onChange={(e) => void setLivery(l, e.target.value)} className="input-glass ml-auto w-48" aria-label={`Livery ${l.loco_number}`}>
                <option value="">Tanpa livery</option>{liveries.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
