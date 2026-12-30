"use client";
import { useEffect, useState } from "react";

export function MaintenanceAdmin() {
  const [enabled, setEnabled] = useState(false);
  const [message, setMessage] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    fetch("/api/admin/maintenance").then(async (r) => { if (live && r.ok) { const v = (await r.json()) as { enabled: boolean; message: string }; setEnabled(!!v.enabled); setMessage(v.message ?? ""); } }).catch(() => {});
    return () => { live = false; };
  }, []);

  async function save(next: boolean) {
    if (next && !confirm("Aktifkan mode maintenance? Pengunjung biasa akan melihat halaman maintenance. Panel admin dan halaman login tetap bisa dibuka.")) return;
    setBusy(true); setMsg(null);
    const r = await fetch("/api/admin/maintenance", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: next, message }) });
    setBusy(false);
    if (r.ok) { setEnabled(next); setMsg({ ok: true, text: next ? "Mode maintenance AKTIF (berlaku dalam ±20 detik)." : "Mode maintenance dimatikan." }); }
    else setMsg({ ok: false, text: "Gagal menyimpan." });
  }

  return (
    <section className="glass flex flex-col gap-3 p-4 text-sm">
      <h2 className="text-lg font-semibold">Mode maintenance</h2>
      <p className="text-zinc-400">Status saat ini: <strong className={enabled ? "text-amber-300" : "text-emerald-300"}>{enabled ? "AKTIF" : "mati"}</strong>. Saat aktif, pengunjung melihat halaman maintenance; /admin dan /login tetap dapat diakses agar Anda bisa mematikannya.</p>
      <label className="flex flex-col gap-1">Pesan untuk pengunjung (opsional)
        <textarea className="input-glass" rows={3} maxLength={300} value={message} onChange={(e) => setMessage(e.target.value)} />
      </label>
      <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={() => void save(true)} className="btn-signal">{enabled ? "Perbarui pesan & tetap aktif" : "Aktifkan maintenance"}</button>
        {enabled && <button type="button" disabled={busy} onClick={() => void save(false)} className="btn-ghost">Matikan maintenance</button>}
      </div>
      {msg && <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-green-300" : "text-red-300"}>{msg.text}</p>}
    </section>
  );
}
