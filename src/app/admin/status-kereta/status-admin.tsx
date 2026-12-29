"use client";
import { useCallback, useEffect, useState } from "react";

type Row = { train_number: string; service_date: string; kind: "delayed" | "early" | "cancelled"; minutes: number; note: string | null };
const KIND: Record<Row["kind"], string> = { delayed: "Terlambat", early: "Lebih awal", cancelled: "Dibatalkan" };
const todayWib = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);

export function StatusAdmin() {
  const [rows, setRows] = useState<Row[]>([]);
  const [train, setTrain] = useState("");
  const [date, setDate] = useState(todayWib);
  const [kind, setKind] = useState<Row["kind"]>("delayed");
  const [minutes, setMinutes] = useState(10);
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await fetch("/api/trip-status", { cache: "no-store" });
    if (r.ok) setRows(((await r.json()) as { data: Row[] | null }).data ?? []);
  }, []);
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);

  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMsg(null);
    const res = await fetch("/api/admin/trip-status", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ train_number: train.trim(), service_date: date, kind, minutes: kind === "cancelled" ? 0 : minutes, note: note.trim() || undefined }) });
    const b = (await res.json().catch(() => null)) as { error?: string } | null;
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: b?.error ?? `Gagal (${res.status})` });
    setMsg({ ok: true, text: "Status disimpan." }); setTrain(""); setNote(""); void load();
  }
  async function del(r: Row) {
    setBusy(true);
    const res = await fetch(`/api/admin/trip-status?train=${encodeURIComponent(r.train_number)}&date=${r.service_date}`, { method: "DELETE" });
    setBusy(false);
    setMsg(res.ok ? { ok: true, text: "Status dihapus (kembali sesuai jadwal)." } : { ok: false, text: "Gagal menghapus." });
    void load();
  }

  return (
    <>
      <form onSubmit={save} className="glass flex flex-col gap-3 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm">Nomor KA / KLB<input className="input-glass" value={train} onChange={(e) => setTrain(e.target.value)} required placeholder="mis. 181" /></label>
          <label className="flex flex-col gap-1 text-sm">Tanggal layanan (WIB)<input type="date" className="input-glass" value={date} onChange={(e) => setDate(e.target.value)} required /></label>
          <label className="flex flex-col gap-1 text-sm">Status<select className="input-glass" value={kind} onChange={(e) => setKind(e.target.value as Row["kind"])}><option value="delayed">Terlambat</option><option value="early">Lebih awal</option><option value="cancelled">Dibatalkan</option></select></label>
          {kind !== "cancelled" && <label className="flex flex-col gap-1 text-sm">Menit<input type="number" min={1} max={720} className="input-glass" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} required /></label>}
        </div>
        <label className="flex flex-col gap-1 text-sm">Catatan (opsional, sumber informasi)<input className="input-glass" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></label>
        <button className="btn-signal self-start" disabled={busy}>Simpan status</button>
        {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-green-300" : "text-red-300"}`}>{msg.text}</p>}
      </form>
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">Status aktif (kemarin & hari ini)</h2>
        {rows.length === 0 && <p className="text-sm text-zinc-500">Belum ada.</p>}
        <ul className="flex flex-col gap-2">
          {rows.map((r) => (
            <li key={`${r.train_number}-${r.service_date}`} className="glass flex items-center justify-between gap-3 px-4 py-2 text-sm">
              <span><strong>KA {r.train_number}</strong> · {r.service_date} · {KIND[r.kind]}{r.kind !== "cancelled" ? ` ${r.minutes} menit` : ""}{r.note ? ` — ${r.note}` : ""}</span>
              <button type="button" className="text-red-300 underline" disabled={busy} onClick={() => void del(r)}>Hapus</button>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
