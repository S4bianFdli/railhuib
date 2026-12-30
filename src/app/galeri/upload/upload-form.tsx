"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { SARANA_KINDS, compressImage } from "@/lib/gallery";
import { parseUnit } from "@/lib/sarana";

export function UploadForm({ trusted }: { trusted: boolean }) {
  const [sb] = useState(() => createClient() as unknown as SupabaseClient);
  const [kind, setKind] = useState("locomotive");
  const [unit, setUnit] = useState("");
  const [cls, setCls] = useState("");
  const [depot, setDepot] = useState("");
  const [livery, setLivery] = useState("");
  const [caption, setCaption] = useState("");
  const [takenOn, setTakenOn] = useState("");
  const [photog, setPhotog] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const { data: u } = await sb.auth.getUser();
      if (!u.user) return;
      const { data } = await sb.from("profiles").select("display_name, username").eq("id", u.user.id).maybeSingle();
      const p = data as { display_name: string | null; username: string | null } | null;
      if (live) setPhotog((cur) => cur || p?.display_name || p?.username || "");
    })();
    return () => { live = false; };
  }, [sb]);

  function onUnit(v: string) {
    setUnit(v);
    if (kind === "locomotive") { const p = parseUnit(v); if (p) { if (p.cls) setCls(p.cls); if (p.depot) setDepot(p.depot); } }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file) return setMsg({ ok: false, text: "Pilih foto." });
    if (!cls.trim() || !photog.trim()) return setMsg({ ok: false, text: "Seri/kelas dan nama fotografer wajib diisi." });
    setBusy(true); setMsg(null);
    try {
      const { data: u } = await sb.auth.getUser();
      if (!u.user) throw new Error("Masuk dulu.");
      const blob = await compressImage(file);
      if (blob.size > 3 * 1024 * 1024) throw new Error("Foto masih di atas 3 MB setelah dikecilkan.");
      const path = `${u.user.id}/${crypto.randomUUID()}.webp`;
      const up = await sb.storage.from("gallery-photos").upload(path, blob, { contentType: "image/webp" });
      if (up.error) throw new Error("Unggah gagal (izin atau ukuran).");
      const p = kind === "locomotive" ? parseUnit(unit) : null;
      const ins = await sb.from("gallery_photos").insert({
        sarana_kind: kind, sarana_class: cls.trim(), unit_number: (p?.unit ?? unit.trim()) || null, depot: depot.trim() || null,
        livery_text: livery.trim() || null, caption: caption.trim() || null, photographer_name: photog.trim(),
        storage_path: path, taken_on: takenOn || null, uploaded_by: u.user.id, status: trusted ? "published" : "pending",
      });
      if (ins.error) { await sb.storage.from("gallery-photos").remove([path]); throw new Error(ins.error.message.includes("Batas unggah") ? ins.error.message : "Data foto ditolak."); }
      setMsg({ ok: true, text: trusted ? "Foto terbit di galeri." : "Foto terkirim dan menunggu persetujuan admin sebelum tampil." });
      setFile(null); setUnit(""); setCaption("");
    } catch (er) { setMsg({ ok: false, text: (er as Error).message }); }
    setBusy(false);
  }

  const L = "flex flex-col gap-1 text-sm text-zinc-300";
  return (
    <form onSubmit={submit} className="glass flex flex-col gap-3 p-4">
      <label className={L}>Foto (dikecilkan otomatis di perangkat)
        <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="input-glass" />
      </label>
      <label className={L}>Jenis sarana
        <select value={kind} onChange={(e) => setKind(e.target.value)} className="input-glass">{SARANA_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      </label>
      <label className={L}>Nomor unit/rangkaian (mis. CC 201 05 12 atau KRDE ...)
        <input value={unit} onChange={(e) => onUnit(e.target.value)} maxLength={40} className="input-glass" />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className={L}>Seri/kelas *<input value={cls} onChange={(e) => setCls(e.target.value)} maxLength={40} className="input-glass" placeholder="CC 201" /></label>
        <label className={L}>Depo<input value={depot} onChange={(e) => setDepot(e.target.value)} maxLength={20} className="input-glass" /></label>
      </div>
      <label className={L}>Livery (kosongkan bila biasa)<input value={livery} onChange={(e) => setLivery(e.target.value)} maxLength={80} className="input-glass" /></label>
      <label className={L}>Keterangan<input value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={300} className="input-glass" /></label>
      <div className="grid grid-cols-2 gap-3">
        <label className={L}>Tanggal foto<input type="date" value={takenOn} onChange={(e) => setTakenOn(e.target.value)} className="input-glass" /></label>
        <label className={L}>Nama fotografer *<input value={photog} onChange={(e) => setPhotog(e.target.value)} maxLength={80} className="input-glass" /></label>
      </div>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`rounded-lg px-3 py-2 text-sm ${msg.ok ? "bg-emerald-900/70" : "bg-red-900/70"}`}>{msg.text}</p>}
      <button type="submit" disabled={busy} className="btn-signal">{busy ? "Mengunggah…" : "Terbitkan foto"}</button>
      <p className="text-xs text-zinc-500">Foto langsung terbit; Admin dapat menyembunyikannya bila bermasalah. Unggah hanya foto milik Anda atau yang Anda berhak bagikan.</p>
    </form>
  );
}
