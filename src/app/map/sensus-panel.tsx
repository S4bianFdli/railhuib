"use client";

import { useCallback, useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { parseUnit } from "@/lib/sarana";

type Sighting = {
  id: string; observed_on: string; sarana_kind: string; unit_number: string; sarana_class: string | null; depot: string | null;
  livery_text: string | null; note: string | null; agree: number; disagree: number; my_vote: number | null; mine: boolean;
};
const KINDS: [string, string][] = [
  ["locomotive", "Lokomotif"], ["krl", "KRL"], ["krd", "KRD"], ["krde", "KRDE"], ["special", "Sarana khusus/istimewa"], ["other", "Lainnya"],
];
const KIND_LABEL = Object.fromEntries(KINDS);
const field = "rounded-lg border border-zinc-600 bg-zinc-900 px-2 py-1.5 text-sm";

/** Sensus sarana pada kartu kereta: pengguna memilih KA, mengisi unit sarana, komunitas memberi suara sesuai/tidak. Bukan verifikasi resmi. */
export default function SensusPanel({ trainNumber, trainName }: { trainNumber: string; trainName: string | null }) {
  const [sb] = useState(() => createClient() as unknown as SupabaseClient);
  const [rows, setRows] = useState<Sighting[] | null>(null);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState("locomotive");
  const [unit, setUnit] = useState("");
  const [livery, setLivery] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await sb.rpc("train_sightings_for", { p_train_number: trainNumber, p_limit: 10 });
    if (!error) setRows(data as Sighting[]);
    else setRows([]);
  }, [sb, trainNumber]);

  useEffect(() => {
    let live = true;
    sb.auth.getUser().then(({ data }) => { if (live) setSignedIn(!!data.user); });
    sb.rpc("train_sightings_for", { p_train_number: trainNumber, p_limit: 10 }).then(({ data, error }) => { if (live) setRows(error ? [] : (data as Sighting[])); });
    return () => { live = false; };
  }, [sb, trainNumber]);

  const parsed = kind === "locomotive" ? parseUnit(unit) : null;
  const notify = () => window.dispatchEvent(new Event("sarana-changed"));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const raw = unit.trim();
    if (raw.length < 2) return setMsg({ ok: false, text: "Isi nomor/seri sarana." });
    setBusy(true); setMsg(null);
    const p = kind === "locomotive" ? parseUnit(raw) : null;
    const { error } = await sb.from("train_sightings").insert({
      train_number: trainNumber, train_name: trainName, sarana_kind: kind,
      unit_number: p?.unit ?? raw.toUpperCase(), sarana_class: p?.cls ?? null, depot: p?.depot ?? null,
      livery_text: livery.trim() || null, note: note.trim() || null,
    });
    setBusy(false);
    if (error) {
      return setMsg({ ok: false, text: error.code === "23505" ? "Penampakan yang sama sudah Anda kirim hari ini." : error.code === "42501" ? "Masuk dulu untuk mengirim sensus." : "Gagal mengirim sensus." });
    }
    setUnit(""); setLivery(""); setNote(""); setOpen(false);
    setMsg({ ok: true, text: "Terkirim. Menunggu penilaian pengguna lain (bukan verifikasi resmi)." });
    await load(); notify();
  }

  async function vote(s: Sighting, v: 1 | -1) {
    const { error } = s.my_vote === null
      ? await sb.from("sighting_votes").insert({ sighting_id: s.id, vote: v })
      : await sb.from("sighting_votes").update({ vote: v }).eq("sighting_id", s.id).eq("user_id", (await sb.auth.getUser()).data.user?.id ?? "");
    if (error) return setMsg({ ok: false, text: "Gagal menyimpan suara." });
    await load(); notify();
  }

  return (
    <section aria-label="Sensus sarana" className="mt-3 border-t border-zinc-700 pt-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-zinc-100">Sensus sarana (lokomotif/rangkaian)</h3>
        {signedIn && <button type="button" onClick={() => setOpen((o) => !o)} className="rounded border border-zinc-600 px-2 py-0.5">{open ? "Batal" : "Isi sensus"}</button>}
      </div>
      {signedIn === false && <p className="mt-1 text-zinc-400"><a className="underline" href="/login">Masuk</a> untuk mengisi sensus atau memberi suara.</p>}
      {msg && <p role={msg.ok ? "status" : "alert"} className={`mt-1 rounded px-2 py-1 ${msg.ok ? "bg-emerald-900 text-emerald-100" : "bg-red-900 text-red-100"}`}>{msg.text}</p>}

      {open && (
        <form onSubmit={submit} className="mt-2 flex flex-col gap-2">
          <label className="flex flex-col gap-0.5">Jenis sarana
            <select value={kind} onChange={(e) => setKind(e.target.value)} className={field}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </label>
          <label className="flex flex-col gap-0.5">{kind === "locomotive" ? "Nomor lokomotif (mis. CC 204 03 01 PWT)" : "Nomor/seri rangkaian (mis. KRL 6xxx / nama sarana)"}
            <input value={unit} onChange={(e) => setUnit(e.target.value)} maxLength={40} className={field} placeholder={kind === "locomotive" ? "CC 204 03 01 PWT" : ""} />
          </label>
          {parsed && (
            <p className="text-zinc-400">Terbaca: seri <strong>{parsed.cls ?? "tidak dikenali"}</strong>, unit <strong>{parsed.unit}</strong>{parsed.depot ? <>, depo <strong>{parsed.depot}</strong></> : ", depo tidak diisi"}.
              {parsed.assumedPrefix && " Kode CC/BB ditambahkan otomatis dari angka seri; koreksi bila salah."}</p>
          )}
          <label className="flex flex-col gap-0.5">Livery khusus (kosongkan bila livery biasa)
            <input value={livery} onChange={(e) => setLivery(e.target.value)} maxLength={80} className={field} placeholder="mis. nama livery" />
          </label>
          <label className="flex flex-col gap-0.5">Catatan (opsional)
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} className={field} />
          </label>
          <button type="submit" disabled={busy} className="self-start rounded bg-blue-700 px-3 py-1.5 font-medium disabled:opacity-50">{busy ? "Mengirim…" : "Kirim sensus"}</button>
          <p className="text-zinc-500">Ikon KA di peta berganti ke seri lokomotif (dan penanda livery bila diisi) setelah penilaian komunitas tidak negatif.</p>
        </form>
      )}

      <ul className="mt-2 flex flex-col gap-1.5">
        {rows === null && <li className="text-zinc-500">Memuat…</li>}
        {rows?.length === 0 && <li className="text-zinc-500">Belum ada sensus untuk KA ini.</li>}
        {rows?.map((s) => (
          <li key={s.id} className="rounded border border-zinc-700 p-1.5">
            <p><strong>{s.unit_number}</strong> <span className="text-zinc-400">· {KIND_LABEL[s.sarana_kind] ?? s.sarana_kind}{s.depot ? ` · depo ${s.depot}` : ""}{s.livery_text ? ` · livery ${s.livery_text}` : ""}</span></p>
            <p className="text-zinc-500">{s.observed_on}{s.note ? ` · ${s.note}` : ""}</p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <span className="text-zinc-300">Sesuai {s.agree} · Tidak sesuai {s.disagree}</span>
              {signedIn && !s.mine && (
                <>
                  <button type="button" onClick={() => void vote(s, 1)} aria-pressed={s.my_vote === 1} className={`rounded border px-2 py-0.5 ${s.my_vote === 1 ? "border-emerald-500 bg-emerald-900" : "border-zinc-600"}`}>Sesuai</button>
                  <button type="button" onClick={() => void vote(s, -1)} aria-pressed={s.my_vote === -1} className={`rounded border px-2 py-0.5 ${s.my_vote === -1 ? "border-red-500 bg-red-900" : "border-zinc-600"}`}>Tidak sesuai</button>
                </>
              )}
              {s.mine && <span className="text-zinc-500">kiriman Anda</span>}
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-zinc-500">Penilaian komunitas, bukan verifikasi resmi.</p>
    </section>
  );
}
