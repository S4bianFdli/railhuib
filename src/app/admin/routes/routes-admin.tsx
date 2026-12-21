"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";

const RouteMiniMap = dynamic(() => import("./route-mini-map").then((m) => m.RouteMiniMap), { ssr: false });

type Version = { id: string; public_id: string; name: string; status: string };
type Summary = {
  trips: Record<string, number>; pairs: Record<string, number>;
  stationsWithIssues: { public_id: string; name: string; reason: string; pairs: number }[];
  implausibleSpeed: { from_id: string; from_name: string; to_id: string; to_name: string; km: number; trips: number; max_kmh: number }[];
};
type Row = {
  id: string; status: string; reason: string | null; review_status: string; stale: boolean; stale_reason: string | null;
  length_m: number | null; detour_ratio: number | null;
  from_station: { name: string; public_id: string } | null; to_station: { name: string; public_id: string } | null;
};
type Detail = {
  id: string; status: string; reason: string | null; reviewStatus: string; reviewNote: string | null; stale: boolean; staleReason: string | null;
  lengthM: number | null; straightM: number | null; detourRatio: number | null; snapFromM: number | null; snapToM: number | null;
  trackIds: string[]; algorithm: string; path: [number, number][] | null;
  from: { publicId: string; name: string; lng: number | null; lat: number | null };
  to: { publicId: string; name: string; lng: number | null; lat: number | null };
  history: { at: string; action: string; status: string | null; reason: string | null; review: string | null; note: string | null }[];
};

const REASON: Record<string, string> = {
  NO_COORDS_FROM: "Stasiun asal belum punya koordinat", NO_COORDS_TO: "Stasiun tujuan belum punya koordinat",
  FROM_NOT_ON_TRACK: "Stasiun asal tidak berada di jalur", TO_NOT_ON_TRACK: "Stasiun tujuan tidak berada di jalur",
  NO_TRACK_DATA: "Belum ada data jalur di area ini", NO_PATH: "Jalur terputus / tidak tersambung",
  PATH_IMPLAUSIBLE: "Lintasan memutar tidak wajar", AMBIGUOUS: "Ada lebih dari satu lintasan wajar", TRACKS_TRUNCATED: "Data jalur terlalu padat (terpotong)",
};
const STATUS_LABEL: Record<string, string> = { matched: "Cocok", unmatched: "Belum cocok", needs_review: "Perlu ditinjau" };

async function call(url: string, init?: RequestInit) {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error((body as { error?: string } | null)?.error ?? `Gagal (${res.status})`);
  return body;
}

export function RoutesAdmin() {
  const [versions, setVersions] = useState<Version[]>([]);
  const [version, setVersion] = useState("");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState(""), [review, setReview] = useState(""), [stale, setStale] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [progress, setProgress] = useState<{ done: number; remaining: number; counts: Record<string, number>; failed: number } | null>(null);
  const [running, setRunning] = useState(false);
  const stopRef = useRef(false);

  useEffect(() => {
    let live = true;
    call("/api/admin/gapeka/versions").then((r) => {
      if (!live) return;
      const vs = (r as { data: Version[] }).data;
      setVersions(vs);
      setVersion((vs.find((v) => v.status === "active") ?? vs[0])?.id ?? "");
    }).catch((e: Error) => live && setMsg({ ok: false, text: e.message }));
    return () => { live = false; };
  }, []);

  const fetchSummary = useCallback((v: string) => call(`/api/admin/routes/summary?version=${v}`).then((r) => (r as { data: Summary }).data), []);
  const fetchRows = useCallback(() => {
    const qs = new URLSearchParams({ limit: "100" });
    if (status) qs.set("status", status);
    if (review) qs.set("review", review);
    if (stale) qs.set("stale", "1");
    return call(`/api/admin/routes/matches?${qs}`).then((r) => r as { data: Row[]; total: number });
  }, [status, review, stale]);
  const loadSummary = useCallback(async (v: string) => {
    if (!v) return;
    try { setSummary(await fetchSummary(v)); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  }, [fetchSummary]);
  const loadRows = useCallback(async () => {
    try { const r = await fetchRows(); setRows(r.data); setTotal(r.total); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  }, [fetchRows]);
  useEffect(() => {
    if (!version) return;
    let live = true;
    fetchSummary(version).then((r) => live && setSummary(r)).catch((e: Error) => live && setMsg({ ok: false, text: e.message }));
    return () => { live = false; };
  }, [version, fetchSummary]);
  useEffect(() => {
    let live = true;
    fetchRows().then((r) => { if (live) { setRows(r.data); setTotal(r.total); } }).catch((e: Error) => live && setMsg({ ok: false, text: e.message }));
    return () => { live = false; };
  }, [fetchRows]);

  async function runMatching() {
    setRunning(true); stopRef.current = false; setMsg(null);
    const counts: Record<string, number> = {}; let done = 0, failed = 0, remaining = 1;
    try {
      while (remaining > 0 && !stopRef.current) {
        const r = (await call("/api/admin/routes/match", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version, limit: 10 }),
        })) as { processed: number; failed: number; remaining: number; counts: Record<string, number> };
        done += r.processed; failed += r.failed; remaining = r.remaining;
        for (const [k, n] of Object.entries(r.counts)) counts[k] = (counts[k] ?? 0) + n;
        setProgress({ done, remaining, counts: { ...counts }, failed });
        if (r.processed === 0) break; // tidak ada kemajuan: hindari putaran tak berujung
      }
      setMsg({ ok: remaining === 0, text: remaining === 0 ? "Pencocokan selesai." : "Pencocokan dihentikan; sisa pasangan dapat dilanjutkan kapan saja." });
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
    setRunning(false);
    await Promise.all([loadSummary(version), loadRows()]);
  }

  async function open(id: string) {
    try { setDetail(((await call(`/api/admin/routes/matches/${id}`)) as { data: Detail }).data); setNote(""); }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  }
  async function decide(decision: "approve" | "reject" | "reset") {
    if (!detail) return;
    try {
      await call(`/api/admin/routes/matches/${detail.id}/review`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision, note: note || undefined }) });
      setMsg({ ok: true, text: "Keputusan tersimpan dan tercatat di riwayat." });
      await Promise.all([open(detail.id), loadRows(), loadSummary(version)]);
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  }

  const usable = detail && !detail.stale && ((detail.status === "matched" && detail.reviewStatus !== "rejected") || (detail.status === "needs_review" && detail.reviewStatus === "approved"));
  const card = "rounded-md border border-zinc-200 p-3 dark:border-zinc-800";
  return (
    <div className="flex flex-col gap-8">
      {msg && <p role={msg.ok ? "status" : "alert"} className={`rounded-md px-3 py-2 text-sm ${msg.ok ? "bg-green-50 text-green-800 dark:bg-green-950 dark:text-green-300" : "bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-300"}`}>{msg.text}</p>}

      <section className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">Versi GAPEKA
          <select value={version} onChange={(e) => setVersion(e.target.value)} className="rounded-md border border-zinc-300 bg-transparent px-2 py-1.5 dark:border-zinc-700">
            {versions.map((v) => <option key={v.id} value={v.id}>{v.name} ({v.public_id}) — {v.status}</option>)}
          </select>
        </label>
        <button disabled={!version || running} onClick={runMatching} className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900">Jalankan pencocokan</button>
        {running && <button onClick={() => (stopRef.current = true)} className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700">Hentikan</button>}
        {progress && <p className="text-sm text-zinc-500">Diproses {progress.done}, sisa {progress.remaining}{progress.failed ? `, gagal ${progress.failed}` : ""} — {Object.entries(progress.counts).map(([k, n]) => `${k}: ${n}`).join(" · ")}</p>}
      </section>

      {summary && (
        <section aria-label="Ringkasan" className="grid gap-3 sm:grid-cols-2">
          <div className={card}><h2 className="mb-2 text-sm font-medium">Perjalanan menurut status rute</h2>
            <ul className="text-sm">{["matched", "partially_matched", "needs_review", "unmatched"].map((k) => <li key={k} data-testid={`trips-${k}`}>{k}: <strong>{summary.trips[k] ?? 0}</strong></li>)}</ul></div>
          <div className={card}><h2 className="mb-2 text-sm font-medium">Pasangan stasiun</h2>
            <ul className="text-sm">{Object.entries(summary.pairs).map(([k, n]) => <li key={k}>{k}: <strong>{n}</strong></li>)}</ul></div>
          <div className={card}><h2 className="mb-2 text-sm font-medium">Stasiun bermasalah ({summary.stationsWithIssues.length})</h2>
            <ul className="max-h-48 overflow-auto text-sm">{summary.stationsWithIssues.map((s, i) => <li key={i}>{s.name} <span className="text-zinc-500">({s.public_id}) — {REASON[s.reason] ?? s.reason}, {s.pairs} pasangan</span></li>)}
              {!summary.stationsWithIssues.length && <li className="text-zinc-500">Tidak ada.</li>}</ul></div>
          <div className={card}><h2 className="mb-2 text-sm font-medium">Kecepatan jadwal mustahil ({summary.implausibleSpeed.length})</h2>
            <p className="mb-1 text-xs text-zinc-500">Jarak lurus antar stasiun terlalu jauh untuk waktu tempuhnya — biasanya koordinat/identitas stasiun salah.</p>
            <ul className="max-h-48 overflow-auto text-sm">{summary.implausibleSpeed.map((s, i) => <li key={i}>{s.from_name} → {s.to_name}: {s.km} km, ≥{s.max_kmh} km/jam, {s.trips} KA</li>)}
              {!summary.implausibleSpeed.length && <li className="text-zinc-500">Tidak ada.</li>}</ul></div>
        </section>
      )}

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">Hasil pencocokan ({total})</h2>
        <div className="flex flex-wrap gap-3 text-sm">
          <select aria-label="Filter status" value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-md border border-zinc-300 bg-transparent px-2 py-1 dark:border-zinc-700">
            <option value="">Semua status</option>{Object.entries(STATUS_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <select aria-label="Filter tinjauan" value={review} onChange={(e) => setReview(e.target.value)} className="rounded-md border border-zinc-300 bg-transparent px-2 py-1 dark:border-zinc-700">
            <option value="">Semua tinjauan</option><option value="auto">Otomatis</option><option value="approved">Disetujui</option><option value="rejected">Ditolak</option></select>
          <label className="flex items-center gap-1"><input type="checkbox" checked={stale} onChange={(e) => setStale(e.target.checked)} /> Hanya yang usang</label>
        </div>
        <div className="overflow-x-auto"><table className="w-full text-left text-sm">
          <thead className="text-zinc-500"><tr><th className="py-1 pr-3">Dari → Ke</th><th className="pr-3">Status</th><th className="pr-3">Alasan</th><th className="pr-3">Tinjauan</th><th></th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id} className="border-t border-zinc-200 dark:border-zinc-800">
              <td className="py-1 pr-3">{r.from_station?.name} → {r.to_station?.name}</td>
              <td className="pr-3">{STATUS_LABEL[r.status]}{r.stale ? " (usang)" : ""}</td>
              <td className="pr-3">{r.reason ? REASON[r.reason] ?? r.reason : "—"}</td>
              <td className="pr-3">{r.review_status}</td>
              <td><button onClick={() => open(r.id)} className="underline underline-offset-4">Periksa</button></td>
            </tr>))}
            {!rows.length && <tr><td colSpan={5} className="py-3 text-zinc-500">Belum ada hasil. Jalankan pencocokan terlebih dulu.</td></tr>}
          </tbody></table></div>
      </section>

      {detail && (
        <section aria-label="Detail rute" className="flex flex-col gap-3 rounded-md border border-zinc-300 p-4 dark:border-zinc-700">
          <h2 className="text-lg font-medium">{detail.from.name} → {detail.to.name}</h2>
          <p className="text-sm">Status: <strong>{STATUS_LABEL[detail.status]}</strong>{detail.reason ? ` — ${REASON[detail.reason] ?? detail.reason}` : ""} · tinjauan: {detail.reviewStatus}{detail.stale ? ` · USANG (${detail.staleReason})` : ""}</p>
          {detail.path
            ? <RouteMiniMap path={detail.path} from={{ ...detail.from }} to={{ ...detail.to }} usable={!!usable} />
            : <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">Tidak ada geometri: rute ini tidak akan digambar. Perbaiki koordinat stasiun atau impor data jalur, lalu jalankan pencocokan ulang.</p>}
          {detail.path && !usable && <p className="text-sm text-amber-700 dark:text-amber-300">Garis putus-putus = kandidat BELUM disetujui; tidak tampil di peta publik.</p>}
          <dl className="grid grid-cols-2 gap-x-4 text-sm sm:grid-cols-4">
            <div><dt className="text-zinc-500">Panjang</dt><dd>{detail.lengthM ? `${(detail.lengthM / 1000).toFixed(2)} km` : "—"}</dd></div>
            <div><dt className="text-zinc-500">Jarak lurus</dt><dd>{detail.straightM ? `${(detail.straightM / 1000).toFixed(2)} km` : "—"}</dd></div>
            <div><dt className="text-zinc-500">Rasio memutar</dt><dd>{detail.detourRatio ? detail.detourRatio.toFixed(2) : "—"}</dd></div>
            <div><dt className="text-zinc-500">Tempel ke jalur</dt><dd>{detail.snapFromM != null ? `${Math.round(detail.snapFromM)} m / ${Math.round(detail.snapToM ?? 0)} m` : "—"}</dd></div>
          </dl>
          {!detail.stale && (
            <div className="flex flex-col gap-2">
              <label className="text-sm">Catatan (wajib ≥5 karakter untuk menolak atau menyetujui rute yang perlu ditinjau)
                <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={1000} className="mt-1 w-full rounded-md border border-zinc-300 bg-transparent p-2 dark:border-zinc-700" /></label>
              <div className="flex gap-2">
                <button disabled={!detail.path} onClick={() => decide("approve")} className="rounded-md bg-green-700 px-3 py-1.5 text-sm text-white disabled:opacity-50">Setujui</button>
                <button onClick={() => decide("reject")} className="rounded-md bg-red-700 px-3 py-1.5 text-sm text-white">Tolak</button>
                <button onClick={() => decide("reset")} className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700">Reset ke otomatis</button>
              </div>
            </div>)}
          {detail.stale && <p className="text-sm text-amber-700 dark:text-amber-300">Hasil usang (data stasiun/jalur berubah). Jalankan pencocokan ulang sebelum meninjau.</p>}
          <div><h3 className="text-sm font-medium">Riwayat perubahan</h3>
            <ul className="text-sm text-zinc-600 dark:text-zinc-400">{detail.history.map((h, i) => <li key={i}>{new Date(h.at).toLocaleString("id-ID")} — {h.action}: {h.status}{h.reason ? `/${h.reason}` : ""}, tinjauan {h.review}{h.note ? ` — “${h.note}”` : ""}</li>)}</ul></div>
        </section>)}
    </div>
  );
}
