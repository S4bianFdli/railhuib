"use client";

import { useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";

type Side = { osm_id: string; name: string | null; infra_class: string | null; component: number | null; routing: string };
type Item = { id: string; status: string; distance_m: number; lng: number; lat: number; a: Side; b: Side; review_note: string | null };
type Result = { status: string; resolution: string; reason: string | null; lengthM: number | null; detourRatio: number | null; network: string | null; alternatives: unknown[] };

type Gap = { match_id: string; from_name: string; to_name: string; cause: string | null; gap_m: number | null; gap_lng: number | null; gap_lat: number | null };
const CAUSE: Record<string, string> = {
  DISCONNECTED_COMPONENTS: "Jalur kedua stasiun terputus (kelompok jalur berbeda)",
  NO_PATH_WITHIN_LIMIT: "Satu jaringan, tetapi rute melewati batas pencarian",
};

/** Pasangan stasiun GAPEKA yang belum punya rute: ukur celah terdekat antar kelompok jalur. Hanya mengukur; tidak menyambung atau membuat geometri. */
function GapList() {
  const [sb] = useState(() => createClient() as unknown as SupabaseClient);
  const [rows, setRows] = useState<Gap[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function load() {
    setBusy(true); setErr(null);
    const { data, error } = await sb.rpc("admin_route_gaps");
    setBusy(false);
    if (error) return setErr("Gagal menghitung celah (mungkin butuh beberapa detik; coba lagi).");
    setRows((data as Gap[] | null) ?? []);
  }
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-medium">Celah jalur pada pasangan belum tersambung</h2>
      <p className="text-sm text-zinc-500">Menghitung jarak terdekat antara kelompok jalur yang terputus untuk setiap pasangan stasiun bernilai NO_PATH. Hanya pengukuran: tidak ada jalur yang dibuat atau disambung. Celah baru boleh ditutup bila ada sumber jalur nyata (mis. lewat kandidat tautan di bawah).</p>
      <div><button className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-zinc-700" disabled={busy} onClick={() => void load()}>{busy ? "Menghitung…" : "Hitung celah"}</button></div>
      {err && <p role="alert" className="text-sm text-red-400">{err}</p>}
      {rows && rows.length === 0 && <p className="text-sm text-zinc-500">Tidak ada pasangan belum tersambung.</p>}
      <ul className="flex flex-col gap-2">
        {rows?.map((g) => (
          <li key={g.match_id} className="rounded-md border border-zinc-200 p-3 text-sm dark:border-zinc-800">
            <p className="font-medium">{g.from_name} → {g.to_name}</p>
            <p className="text-zinc-500">{CAUSE[g.cause ?? ""] ?? g.cause ?? "Penyebab tidak tercatat"}</p>
            <p>{g.gap_m !== null ? <>Celah terdekat ± <strong>{g.gap_m} m</strong>{g.gap_lat !== null && g.gap_lng !== null && <> · <a className="underline" target="_blank" rel="noreferrer" href={`https://www.openstreetmap.org/?mlat=${g.gap_lat}&mlon=${g.gap_lng}#map=17/${g.gap_lat}/${g.gap_lng}`}>lihat di OSM</a></>}</> : "Tidak ada celah terukur (satu kelompok jalur atau di luar ±9 km)."}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

async function call(url: string, init?: RequestInit) {
  const r = await fetch(url, init);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error ?? `Gagal (${r.status})`);
  return j;
}

export function ConnectivityAdmin() {
  const [source, setSource] = useState("");
  const [status, setStatus] = useState<"review" | "confirmed" | "dismissed">("review");
  const [items, setItems] = useState<Item[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [res, setRes] = useState<{ result: Result; from: string; to: string } | null>(null);

  async function run<T>(fn: () => Promise<T>) {
    setBusy(true); setMsg(null);
    try { return await fn(); } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  }
  const load = () => run(async () => {
    const j = await call(`/api/admin/routes/connectivity?source=${encodeURIComponent(source)}&status=${status}`) as { total: number; items: Item[] };
    setItems(j.items); setTotal(j.total);
  });
  const decide = (id: string, decision: "confirm" | "dismiss" | "reset") => run(async () => {
    await call("/api/admin/routes/connectivity", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, decision, note: notes[id] }) });
    setMsg(`Keputusan "${decision}" tersimpan. Rute terdampak ditandai usang; jalankan ulang pencocokan.`);
    await load();
  });
  const test = () => run(async () => setRes(await call("/api/admin/routes/query", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ from: from.trim(), to: to.trim() }) })));

  const input = "rounded-md border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700";
  const btn = "rounded-md border border-zinc-300 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-zinc-700";

  return (
    <div className="flex flex-col gap-10">
      {msg && <p role="status" className="rounded-md bg-zinc-100 px-3 py-2 text-sm dark:bg-zinc-900">{msg}</p>}

      <GapList />

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">Kandidat celah</h2>
        <div className="flex flex-wrap gap-2">
          <input className={`${input} min-w-72 flex-1`} placeholder="ID sumber jalur (uuid)" value={source} onChange={(e) => setSource(e.target.value)} aria-label="ID sumber jalur" />
          <select className={input} value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="Status">
            <option value="review">Perlu review</option><option value="confirmed">Dikonfirmasi</option><option value="dismissed">Ditolak</option>
          </select>
          <button className={btn} disabled={busy || !source} onClick={load}>Muat</button>
        </div>
        {total !== null && <p className="text-sm text-zinc-500">{total} kandidat ({items.length} ditampilkan)</p>}
        <ul className="flex flex-col gap-3">
          {items.map((c) => (
            <li key={c.id} className="rounded-md border border-zinc-200 p-3 text-sm dark:border-zinc-800">
              <p className="font-medium">Jarak ujung {c.distance_m} m · {c.lat.toFixed(5)}, {c.lng.toFixed(5)}</p>
              <p className="text-zinc-500">A: {c.a.name ?? c.a.osm_id} ({c.a.infra_class}, komponen {c.a.component}, {c.a.routing})</p>
              <p className="text-zinc-500">B: {c.b.name ?? c.b.osm_id} ({c.b.infra_class}, komponen {c.b.component}, {c.b.routing})</p>
              {c.review_note && <p className="mt-1">Catatan: {c.review_note}</p>}
              <div className="mt-2 flex flex-wrap gap-2">
                <input className={`${input} min-w-56 flex-1`} placeholder="Alasan (min. 5 karakter)" value={notes[c.id] ?? ""} onChange={(e) => setNotes({ ...notes, [c.id]: e.target.value })} aria-label="Alasan" />
                {c.status !== "confirmed" && <button className={btn} disabled={busy} onClick={() => decide(c.id, "confirm")}>Konfirmasi tautan</button>}
                {c.status !== "dismissed" && <button className={btn} disabled={busy} onClick={() => decide(c.id, "dismiss")}>Tolak</button>}
                {c.status !== "review" && <button className={btn} disabled={busy} onClick={() => decide(c.id, "reset")}>Reset</button>}
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">Uji rute antar stasiun</h2>
        <div className="flex flex-wrap gap-2">
          <input className={input} placeholder="public_id asal (STA-0001)" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Stasiun asal" />
          <input className={input} placeholder="public_id tujuan" value={to} onChange={(e) => setTo(e.target.value)} aria-label="Stasiun tujuan" />
          <button className={btn} disabled={busy || !from || !to} onClick={test}>Uji</button>
        </div>
        {res && (
          <div className="rounded-md border border-zinc-200 p-3 text-sm dark:border-zinc-800">
            <p className="font-medium">{res.from} → {res.to}</p>
            {res.result.status === "matched"
              ? <p>Rute ditemukan: {((res.result.lengthM ?? 0) / 1000).toFixed(2)} km, rasio memutar {res.result.detourRatio?.toFixed(2)}, jaringan {res.result.network}, {res.result.alternatives.length} alternatif.</p>
              : <p role="alert">Unresolved Route — {res.result.status === "needs_review" ? "perlu review" : "tidak ada jalur terverifikasi"} ({res.result.reason}). Tidak ada garis lurus yang dibuat.</p>}
          </div>
        )}
      </section>
    </div>
  );
}
