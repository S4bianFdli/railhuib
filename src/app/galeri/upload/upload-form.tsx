"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { SARANA_KINDS, compressImage } from "@/lib/gallery";

export function UploadForm({ trusted }: { trusted: boolean }) {
  const [sb] = useState(() => createClient() as unknown as SupabaseClient);
  const [kind, setKind] = useState("locomotive");
  const [cls, setCls] = useState("");
  const [livery, setLivery] = useState("");
  const [liveries, setLiveries] = useState<{ id: string; name: string }[]>([]);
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

  useEffect(() => {
    let live = true;
    (async () => {
      const { data } = await sb.from("liveries").select("id, name").is("archived_at", null).order("name").limit(200);
      if (live) setLiveries((data ?? []) as { id: string; name: string }[]);
    })();
    return () => { live = false; };
  }, [sb]);

  const isLoco = kind === "locomotive";

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file) return setMsg({ ok: false, text: "Pilih foto." });
    if (!cls.trim() || !photog.trim()) return setMsg({ ok: false, text: `${isLoco ? "Seri lokomotif" : "Nama sarana"} dan nama fotografer wajib diisi.` });
    setBusy(true); setMsg(null);
    try {
      const { data: u } = await sb.auth.getUser();
      if (!u.user) throw new Error("Masuk dulu.");
      const blob = await compressImage(file);
      if (blob.size > 3 * 1024 * 1024) throw new Error("Foto masih di atas 3 MB setelah dikecilkan.");
      const path = `${u.user.id}/${crypto.randomUUID()}.webp`;
      const up = await sb.storage.from("gallery-photos").upload(path, blob, { contentType: "image/webp" });
      if (up.error) throw new Error("Unggah gagal (izin atau ukuran).");
      // lokomotif: bila yang diisi NOMOR LENGKAP (mis. CC 201 83 34), simpan sebagai foto unit dengan seri "CC 201"
      const raw = cls.trim().replace(/\s+/g, " ");
      const full = isLoco ? raw.match(/^([A-Za-z]+)\s*(\d{3})\s+\d.*$/) : null;
      const ins = await sb.from("gallery_photos").insert({
        sarana_kind: kind, sarana_class: full ? `${full[1].toUpperCase()} ${full[2]}` : raw, unit_number: full ? raw.toUpperCase() : null,
        livery_id: isLoco && livery ? livery : null, livery_text: isLoco && livery ? (liveries.find((l) => l.id === livery)?.name ?? null) : null, photographer_name: photog.trim(),
        storage_path: path, uploaded_by: u.user.id, status: "published",
      });
      if (ins.error) { await sb.storage.from("gallery-photos").remove([path]); throw new Error(ins.error.message.includes("Batas unggah") ? ins.error.message : "Data foto ditolak."); }
      setMsg({ ok: true, text: "Foto terbit di sarana dan galeri." });
      setFile(null); setCls(""); setLivery("");
    } catch (er) { setMsg({ ok: false, text: (er as Error).message }); }
    setBusy(false);
  }

  void trusted;
  const L = "flex flex-col gap-1 text-sm text-zinc-300";
  return (
    <form onSubmit={submit} className="glass flex flex-col gap-3 p-4">
      <label className={L}>Foto (dikecilkan otomatis di perangkat)
        <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="input-glass" />
      </label>
      <label className={L}>Jenis
        <select value={kind} onChange={(e) => setKind(e.target.value)} className="input-glass">
          <option value="locomotive">Lokomotif</option>
          <option value="other">Sarana</option>
        </select>
      </label>
      <label className={L}>{isLoco ? "Seri atau nomor lokomotif *" : "Nama sarana *"}
        <input value={cls} onChange={(e) => setCls(e.target.value)} maxLength={60} className="input-glass" placeholder={isLoco ? "CC 206 (seri) atau CC 206 13 29 (unit)" : "KRDI Jenggala"} />
      </label>
      {isLoco && liveries.length > 0 && (
        <label className={L}>Livery (pilih bila berlivery khusus)
          <select value={livery} onChange={(e) => setLivery(e.target.value)} className="input-glass">
            <option value="">Standar / tanpa livery</option>{liveries.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
      )}
      <label className={L}>Nama fotografer *<input value={photog} onChange={(e) => setPhotog(e.target.value)} maxLength={80} className="input-glass" /></label>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`rounded-lg px-3 py-2 text-sm ${msg.ok ? "bg-emerald-900/70" : "bg-red-900/70"}`}>{msg.text}</p>}
      <button type="submit" disabled={busy} className="btn-signal">{busy ? "Mengunggah…" : "Terbitkan foto"}</button>
      <p className="text-xs text-zinc-500">Foto langsung terbit; Admin dapat menyembunyikannya bila bermasalah. Unggah hanya foto milik Anda atau yang Anda berhak bagikan.</p>
    </form>
  );
}
