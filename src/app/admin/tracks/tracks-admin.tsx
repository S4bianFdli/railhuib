"use client";

import { useState } from "react";
import { chunkFeatures, runImport, type ChunkResult, type GeoFeature, type Progress } from "@/lib/tracks/import-client";

type Summary = {
  rows: number; promoted: number; gap_candidates: number;
  by_group: Record<string, number>; by_validation: Record<string, number>; by_routing: Record<string, number>;
  by_region: Record<string, number>; review_reasons: Record<string, number>;
};
const btn = "rounded-lg border border-zinc-300 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-zinc-700";

async function post<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `HTTP ${r.status}`);
  return r.json() as Promise<T>;
}

export function TracksAdmin() {
  const [ids, setIds] = useState<{ source: string; batch: string } | null>(null);
  const [fileInfo, setFileInfo] = useState<string>("");
  const [prog, setProg] = useState<Progress | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [msg, setMsg] = useState<string>("");
  const [busy, setBusy] = useState(false);

  const refresh = async (source: string, batch?: string) => {
    const r = await fetch(`/api/admin/tracks/progress?source=${source}${batch ? `&batch=${batch}` : ""}`);
    if (r.ok) setSummary(((await r.json()) as { summary: Summary }).summary);
  };
  const guard = async (fn: () => Promise<void>) => {
    setBusy(true); setMsg("");
    try { await fn(); } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  };

  const onFile = (file: File) => guard(async () => {
    const json = JSON.parse(await file.text()) as { type?: string; features?: GeoFeature[] };
    if (json.type !== "FeatureCollection" || !Array.isArray(json.features)) throw new Error("Berkas harus GeoJSON FeatureCollection.");
    const chunks = chunkFeatures(json.features);
    setFileInfo(`${file.name}: ${json.features.length} fitur → ${chunks.length} potongan`);
    const created = await post<{ source: string; batch: string }>("/api/admin/tracks/source", {
      name: `OSM jalur rel — ${file.name}`, fileName: file.name, url: "https://www.openstreetmap.org/copyright",
    });
    setIds(created);
    const final = await runImport(chunks, (i, features) => post<ChunkResult>("/api/admin/tracks/stage", { ...created, chunk: i, features }), { onProgress: setProg });
    setMsg(final.failed.length ? `Selesai dengan ${final.failed.length} potongan gagal (${final.failed.slice(0, 10).join(", ")}). Pilih berkas yang sama lagi untuk mengulang; yang sudah masuk tidak digandakan.` : "Impor ke staging selesai.");
    await refresh(created.source, created.batch);
  });

  const analyze = () => guard(async () => {
    if (!ids) return;
    for (let i = 0; i < 100; i++) { const r = await post<{ region_remaining?: number }>("/api/admin/tracks/analyze", { source: ids.source, step: "region" }); setMsg(`Wilayah: sisa ${r.region_remaining}`); if (!r.region_remaining) break; }
    for (const step of ["duplicates", "routing_a", "routing_b", "routing_c", "gaps"] as const) { setMsg(`Analisis: ${step}…`);
      // Setiap langkah idempoten: bila kena batas waktu database sesaat, ulangi sampai 3 kali.
      for (let a = 0; ; a++) { try { await post("/api/admin/tracks/analyze", { source: ids.source, step }); break; } catch (e) { if (a >= 2) throw e; setMsg(`Analisis: ${step} diulang (${a + 2}/3)…`); } }
    }
    setMsg("Analisis selesai."); await refresh(ids.source, ids.batch);
  });

  const promote = (dryRun: boolean) => guard(async () => {
    if (!ids) return;
    if (!dryRun && !window.confirm("Promosikan jalur operating yang lolos validasi ke tabel aktif? (dapat dibatalkan lewat unpromote)")) return;
    let total = 0, routable = 0;
    for (let i = 0; i < 50; i++) {
      const r = await post<{ eligible: number; promoted: number; promoted_routable: number; remaining_before: number }>("/api/admin/tracks/promote", { source: ids.source, dryRun, limit: 1000 });
      if (dryRun) { setMsg(`Dry-run: ${r.remaining_before} jalur akan dipromosikan (tidak ada yang ditulis).`); break; }
      total += r.promoted; routable += r.promoted_routable; setMsg(`Dipromosikan ${total} (routable ${routable})…`);
      if (r.eligible === 0) break;
    }
    await refresh(ids.source, ids.batch);
  });

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
        <h2 className="font-medium">1. Impor ke staging</h2>
        <input type="file" accept=".geojson,.json,application/geo+json,application/json" disabled={busy} aria-label="Berkas GeoJSON jalur"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); }} />
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={btn} disabled={busy} onClick={() => guard(async () => {
            const res = await fetch("/data/railway_tracks_java_sumatra.geojson");
            if (!res.ok) throw new Error(`Data bawaan tidak ditemukan (HTTP ${res.status}).`);
            await onFile(new File([await res.blob()], "railway_tracks_java_sumatra.geojson", { type: "application/geo+json" }));
          })}>Muat data bawaan (jalur Jawa &amp; Sumatra, 11,8 MB)</button>
          <button type="button" className={btn} disabled={busy} onClick={() => guard(async () => {
            // Pakai kembali staging yang sudah terisi (tanpa mengimpor ulang) untuk melanjutkan Analisis/Promosi setelah halaman dimuat ulang.
            const created = await post<{ source: string; batch: string }>("/api/admin/tracks/source", {
              name: "OSM jalur rel — railway_tracks_java_sumatra.geojson", fileName: "railway_tracks_java_sumatra.geojson", url: "https://www.openstreetmap.org/copyright",
            });
            setIds(created); await refresh(created.source, created.batch); setMsg("Memakai staging yang sudah ada. Lanjutkan ke Analisis.");
          })}>Lanjutkan dari staging yang ada</button>
          <span className="text-xs text-zinc-500">Memakai alur impor yang sama; aman diulang.</span>
        </div>
        {fileInfo && <p className="text-sm text-zinc-500">{fileInfo}</p>}
        {prog && <p className="text-sm" role="status">Potongan {prog.done}/{prog.total} · baru {prog.totals.inserted} · diubah {prog.totals.updated} · sama {prog.totals.unchanged} · ditolak {prog.totals.rejected}{prog.failed.length ? ` · gagal ${prog.failed.length}` : ""}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
        <h2 className="mr-2 font-medium">2. Validasi &amp; promosi</h2>
        <button className={btn} disabled={busy || !ids} onClick={analyze}>Analisis</button>
        <button className={btn} disabled={busy || !ids} onClick={() => promote(true)}>Dry-run promosi</button>
        <button className={btn} disabled={busy || !ids} onClick={() => promote(false)}>Promosikan</button>
      </div>
      {msg && <p role="status" className="text-sm">{msg}</p>}
      {summary && (
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          {([["Kelompok", summary.by_group], ["Validasi", summary.by_validation], ["Routing", summary.by_routing], ["Wilayah (dari geometri)", summary.by_region], ["Perlu tinjauan (alasan)", summary.review_reasons]] as const).map(([t, o]) => (
            <div key={t} className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
              <p className="font-medium">{t}</p>
              <ul>{Object.entries(o).map(([k, v]) => <li key={k}>{k}: {v}</li>)}</ul>
            </div>
          ))}
          <p>Baris staging: {summary.rows} · dipromosikan: {summary.promoted} · kandidat celah: {summary.gap_candidates}</p>
        </div>
      )}
    </section>
  );
}
