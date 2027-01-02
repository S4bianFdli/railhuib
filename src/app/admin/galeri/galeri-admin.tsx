"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { KIND_LABEL, photoUrl, type Photo } from "@/lib/gallery";

type Rule = { id: string; match_type: "name" | "number"; match_value: string; sarana_class: string; depot: string | null; livery_text: string | null; notes: string | null; active: boolean };

export function GaleriAdmin() {
  const [sb] = useState(() => createClient() as unknown as SupabaseClient);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [f, setF] = useState({ type: "name", value: "", cls: "", depot: "", livery: "", notes: "" });
  const [bulk, setBulk] = useState("");

  const load = useCallback(async () => {
    const a = await sb.from("gallery_photos").select("*").order("created_at", { ascending: false }).limit(120);
    const b = await sb.from("train_loco_rules").select("*").order("created_at", { ascending: false }).limit(300);
    setPhotos(((a.data ?? []) as Photo[]).sort((x, y) => Number(y.status === "pending") - Number(x.status === "pending"))); setRules((b.data ?? []) as Rule[]);
  }, [sb]);
  useEffect(() => { void load(); }, [load]); // eslint-disable-line react-hooks/set-state-in-effect

  async function removePhoto(p: Photo) {
    if (!confirm("Hapus foto ini secara permanen (file dan data)? Tidak dapat dibatalkan.")) return;
    const st = p.storage_path.startsWith("/") ? { error: null } : await sb.storage.from("gallery-photos").remove([p.storage_path]);
    if (st.error) return setMsg({ ok: false, text: "Gagal menghapus file foto." });
    const { error } = await sb.from("gallery_photos").delete().eq("id", p.id);
    setMsg(error ? { ok: false, text: "File terhapus, tetapi data foto gagal dihapus." } : { ok: true, text: "Foto dihapus." });
    void load();
  }
  async function moderate(p: Photo, status: "published" | "hidden" | "rejected") {
    const { data: u } = await sb.auth.getUser();
    const { error } = await sb.from("gallery_photos").update({ status, moderated_by: u.user?.id, moderated_at: new Date().toISOString() }).eq("id", p.id);
    setMsg(error ? { ok: false, text: "Gagal mengubah status." } : { ok: true, text: `Foto ${status === "published" ? "ditampilkan" : status === "hidden" ? "disembunyikan" : "ditolak"}.` });
    await load();
  }
  async function editCredit(p: Photo) {
    const v = window.prompt("Kredit fotografer untuk foto ini:", p.photographer_name);
    if (v === null) return;
    const name = v.trim();
    if (name.length < 2 || name.length > 80) return setMsg({ ok: false, text: "Kredit harus 2–80 karakter." });
    const { error } = await sb.from("gallery_photos").update({ photographer_name: name }).eq("id", p.id);
    setMsg(error ? { ok: false, text: "Gagal mengubah kredit foto." } : { ok: true, text: `Kredit foto diubah menjadi “${name}”.` });
    await load();
  }
  async function addRule(e: FormEvent) {
    e.preventDefault();
    if (!f.value.trim() || !f.cls.trim()) return setMsg({ ok: false, text: "Nama/nomor KA dan seri wajib." });
    const { data: u } = await sb.auth.getUser();
    const { error } = await sb.from("train_loco_rules").insert({ match_type: f.type, match_value: f.value.trim(), sarana_class: f.cls.trim(), depot: f.depot.trim() || null, livery_text: f.livery.trim() || null, notes: f.notes.trim() || null, created_by: u.user?.id });
    setMsg(error ? { ok: false, text: error.code === "23505" ? "Aturan itu sudah ada." : "Gagal menyimpan aturan." } : { ok: true, text: "Aturan disimpan." });
    if (!error) setF({ ...f, value: "", notes: "" });
    await load();
  }
  async function importBulk() {
    // format per baris: nama|nomor ; nilai ; seri ; depo ; livery  (pemisah ';' atau tab). Contoh: name;Manahan;CC 201
    const rows = bulk.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => l.split(/;|\t/).map((x) => x.trim()));
    const bad = rows.filter((r) => !["name", "number"].includes(r[0]) || !r[1] || !r[2]);
    if (bad.length) return setMsg({ ok: false, text: `${bad.length} baris tidak valid. Format: name;Manahan;CC 201;depo;livery` });
    const { data: u } = await sb.auth.getUser();
    const { error } = await sb.from("train_loco_rules").upsert(rows.map((r) => ({ match_type: r[0], match_value: r[1], sarana_class: r[2], depot: r[3] || null, livery_text: r[4] || null, created_by: u.user?.id })), { ignoreDuplicates: true });
    setMsg(error ? { ok: false, text: "Impor aturan gagal." } : { ok: true, text: `${rows.length} aturan diproses.` });
    setBulk(""); await load();
  }
  async function toggle(r: Rule) { await sb.from("train_loco_rules").update({ active: !r.active }).eq("id", r.id); await load(); }
  async function remove(r: Rule) { if (confirm(`Hapus aturan ${r.match_value} → ${r.sarana_class}?`)) { await sb.from("train_loco_rules").delete().eq("id", r.id); await load(); } }

  return (
    <div className="flex flex-col gap-8">
      {msg && <p role={msg.ok ? "status" : "alert"} className={`rounded-lg px-3 py-2 text-sm ${msg.ok ? "bg-emerald-900/70" : "bg-red-900/70"}`}>{msg.text}</p>}
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Aturan KA → sarana</h2>
        <form onSubmit={addRule} className="glass grid grid-cols-2 gap-2 p-3 sm:grid-cols-6">
          <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} className="input-glass"><option value="name">Nama KA</option><option value="number">Nomor KA</option></select>
          <input placeholder="Manahan / 123" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} className="input-glass sm:col-span-2" />
          <input placeholder="Seri (CC 201)" value={f.cls} onChange={(e) => setF({ ...f, cls: e.target.value })} className="input-glass" />
          <input placeholder="Depo" value={f.depot} onChange={(e) => setF({ ...f, depot: e.target.value })} className="input-glass" />
          <input placeholder="Livery" value={f.livery} onChange={(e) => setF({ ...f, livery: e.target.value })} className="input-glass" />
          <input placeholder="Catatan" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} className="input-glass col-span-2 sm:col-span-5" />
          <button className="btn-signal" type="submit">Tambah</button>
        </form>
        <details className="glass p-3 text-sm"><summary className="cursor-pointer">Impor massal (tempel baris)</summary>
          <p className="mt-2 text-xs text-zinc-400">Satu aturan per baris: <code>name;Manahan;CC 201;depo;livery</code> (depo & livery opsional).</p>
          <textarea value={bulk} onChange={(e) => setBulk(e.target.value)} rows={5} className="input-glass mt-2 font-mono text-xs" />
          <button type="button" className="btn-ghost mt-2" onClick={() => void importBulk()}>Impor</button>
        </details>
        <ul className="flex flex-col gap-1.5 text-sm">
          {rules.length === 0 && <li className="text-zinc-500">Belum ada aturan.</li>}
          {rules.map((r) => (
            <li key={r.id} className="glass flex flex-wrap items-center gap-2 px-3 py-2">
              <span className="rounded bg-white/10 px-1.5 text-xs">{r.match_type === "name" ? "nama" : "nomor"}</span>
              <strong>{r.match_value}</strong> → {r.sarana_class}{r.depot ? ` · ${r.depot}` : ""}{r.livery_text ? ` · ${r.livery_text}` : ""}
              <span className="ml-auto flex gap-2">
                <button className="underline" onClick={() => void toggle(r)}>{r.active ? "Nonaktifkan" : "Aktifkan"}</button>
                <button className="underline text-red-300" onClick={() => void remove(r)}>Hapus</button>
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Moderasi foto</h2>
        <p className="text-xs text-zinc-500">Foto yang disetujui (Tampilkan) langsung dipakai di Galeri, database sarana, dan ikon peta.</p>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {photos.map((p) => (
            <li key={p.id} className="glass overflow-hidden text-xs">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photoUrl(p.storage_path)} alt={p.sarana_class} loading="lazy" className={`aspect-[4/3] w-full object-cover ${p.status !== "published" ? "opacity-40" : ""}`} />
              <div className="p-2">
                <p className="font-semibold">{p.unit_number ?? p.sarana_class} · {KIND_LABEL[p.sarana_kind]}</p>
                <p className="text-zinc-400">Kredit: {p.photographer_name} · {p.status === "pending" ? "MENUNGGU PERSETUJUAN" : p.status}</p>
                <div className="mt-1 flex gap-2">
                  {p.status !== "published" && <button className="underline" onClick={() => void moderate(p, "published")}>Tampilkan</button>}
                  {p.status === "published" && <button className="underline" onClick={() => void moderate(p, "hidden")}>Sembunyikan</button>}
                  <button className="underline" onClick={() => void editCredit(p)}>Ubah kredit</button>
                  {p.status !== "rejected" && <button className="underline text-red-300" onClick={() => void moderate(p, "rejected")}>Tolak</button>}
                  <button className="underline text-red-300" onClick={() => void removePhoto(p)}>Hapus</button>
                </div>
              </div>
            </li>
          ))}
        </ul>
        {photos.length === 0 && <p className="text-sm text-zinc-500">Belum ada foto.</p>}
      </section>
    </div>
  );
}
