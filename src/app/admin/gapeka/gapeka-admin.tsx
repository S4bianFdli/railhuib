"use client";

import { useCallback, useEffect, useState } from "react";

type Version = {
  id: string; public_id: string; name: string; gapeka_label: string | null; update_mode: string;
  effective_from: string; status: "draft" | "validated" | "active" | "archived"; created_at: string;
};
type Detail = {
  version: Version; tripCount: number;
  coverage: { scope_type: string; scope_value: string }[];
  validation: { phase: string; severity: string; code: string; message: string }[];
};
type UploadResult = {
  version: { publicId: string }; imported: number; copiedFromActive: number;
  rejected: { total: number; unresolvedStations: string[]; nameMismatch: string[] };
  validation: unknown;
};

const MAX_UPLOAD = 30 * 1024 * 1024;
const CHUNK_BYTES = 2.5 * 1024 * 1024;

const STATUS_ID: Record<Version["status"], string> = { draft: "Draft", validated: "Tervalidasi", active: "AKTIF", archived: "Arsip" };

async function call(url: string, init?: RequestInit) {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error((body as { error?: string } | null)?.error ?? `Gagal (${res.status})`);
  return body;
}

export function GapekaAdmin() {
  const [versions, setVersions] = useState<Version[]>([]);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [upload, setUpload] = useState<UploadResult | null>(null);

  const refresh = useCallback(async () => {
    try {
      setVersions(((await call("/api/admin/gapeka/versions")) as { data: Version[] }).data);
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  }, []);
  useEffect(() => {
    let live = true;
    call("/api/admin/gapeka/versions")
      .then((r) => { if (live) setVersions((r as { data: Version[] }).data); })
      .catch((e: Error) => { if (live) setMsg({ ok: false, text: e.message }); });
    return () => { live = false; };
  }, []);

  async function run(label: string, fn: () => Promise<unknown>) {
    setBusy(true); setMsg(null);
    try { await fn(); setMsg({ ok: true, text: label }); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
    setBusy(false);
    await refresh();
  }

  async function open(v: Version) {
    try { setDetail((await call(`/api/admin/gapeka/versions/${v.id}`)) as Detail); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  }

  async function onFile(file: File | undefined, auto = false) {
    if (!file) return;
    if (file.size > MAX_UPLOAD) return setMsg({ ok: false, text: "Berkas lebih dari 30 MB." });
    setUpload(null);
    await run(auto ? "Selesai: data dimuat, divalidasi, dan diaktifkan." : "Versi draft dibuat dan divalidasi (belum aktif).", async () => {
      type Doc = { trips?: { stops?: { station: string }[] }[]; stationNames?: Record<string, string> } & Record<string, unknown>;
      let doc: Doc;
      try { doc = JSON.parse(await file.text()) as Doc; } catch { throw new Error("Berkas bukan JSON yang valid."); }
      const trips = Array.isArray(doc.trips) ? doc.trips : null;
      if (!trips) throw new Error("Dokumen tidak memuat daftar perjalanan (trips).");
      const names = doc.stationNames ?? {};
      if (auto) {
        if (!confirm("Muat ulang data ini, validasi, dan AKTIFKAN jika bebas galat? Draft lama dengan nama yang sama akan dihapus; dataset aktif saat ini diarsipkan.")) throw new Error("Dibatalkan.");
        for (const old of versions.filter((x) => x.status === "draft" && x.name === (doc as { version?: { name?: string } }).version?.name)) await call(`/api/admin/gapeka/versions/${old.id}`, { method: "DELETE" });
      }
      // Permintaan pertama: membuat versi draft tanpa perjalanan. Perjalanan dikirim bertahap (<~3 MB per permintaan).
      const r = (await call("/api/admin/gapeka/versions?chunked=1", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...doc, trips: [] }),
      })) as UploadResult & { version: { id: string } };
      let imported = 0, total = 0;
      const unresolved = new Set<string>(), mismatch = new Set<string>();
      let batch: typeof trips = [], size = 0;
      const flush = async () => {
        if (!batch.length) return;
        const used: Record<string, string> = {};
        for (const t of batch) for (const st of t.stops ?? []) if (names[st.station]) used[st.station] = names[st.station];
        const res = (await call(`/api/admin/gapeka/versions/${r.version.id}/trips`, {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ stationNames: used, trips: batch }),
        })) as { imported: number; rejected: { total: number; unresolvedStations: string[]; nameMismatch: string[] } };
        imported += res.imported; total += res.rejected.total;
        res.rejected.unresolvedStations.forEach((x) => unresolved.add(x));
        res.rejected.nameMismatch.forEach((x) => mismatch.add(x));
        batch = []; size = 0;
        setMsg({ ok: true, text: `Mengunggah… ${imported + total} / ${trips.length} perjalanan` });
      };
      for (const t of trips) {
        const n = JSON.stringify(t).length;
        if (size + n > CHUNK_BYTES || batch.length >= 1500) await flush();
        batch.push(t); size += n;
      }
      await flush();
      const validation = await call(`/api/admin/gapeka/versions/${r.version.id}/validate`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      if (auto) {
        const val = validation as { errors?: number; warnings?: number };
        if ((val.errors ?? 0) > 0) { await open(r.version as unknown as Version); throw new Error(`Validasi menemukan ${val.errors} galat; tidak diaktifkan (data aktif lama tidak berubah). Klik Detail pada versi baru untuk melihat daftarnya.`); }
        await call(`/api/admin/gapeka/versions/${r.version.id}/activate`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      }
      setUpload({ version: r.version, imported, copiedFromActive: r.copiedFromActive, rejected: { total, unresolvedStations: [...unresolved].sort(), nameMismatch: [...mismatch].sort() }, validation });
    });
  }

  const act = (v: Version, kind: "validate" | "activate" | "delete" | "both") => {
    if ((kind === "activate" || kind === "both") && !confirm(`Aktifkan ${v.public_id}? Dataset aktif saat ini akan diarsipkan dan semua pengguna langsung memakai versi ini.`)) return;
    if (kind === "delete" && !confirm(`Hapus draft ${v.public_id}? Tidak dapat dibatalkan.`)) return;
    void run(
      kind === "both" ? `${v.public_id} divalidasi dan sekarang aktif.` : kind === "validate" ? "Validasi ulang selesai." : kind === "activate" ? `${v.public_id} sekarang aktif.` : `${v.public_id} dihapus.`,
      async () => {
        if (kind === "delete") await call(`/api/admin/gapeka/versions/${v.id}`, { method: "DELETE" });
        else if (kind === "both") {
          const val = (await call(`/api/admin/gapeka/versions/${v.id}/validate`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })) as { errors?: number; warnings?: number };
          if ((val.errors ?? 0) > 0) { await open(v); throw new Error(`Validasi menemukan ${val.errors} galat (${val.warnings ?? 0} peringatan); aktivasi dibatalkan, data aktif lama tidak berubah. Lihat daftar galat di bawah (Detail), perbaiki data, lalu muat ulang.`); }
          await call(`/api/admin/gapeka/versions/${v.id}/activate`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
        } else await call(`/api/admin/gapeka/versions/${v.id}/${kind}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
        if (detail?.version.id === v.id) { if (kind === "delete") setDetail(null); else await open(v); }
      },
    );
  };

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-2">
        <label className="text-sm font-medium" htmlFor="gfile">Unggah dokumen GAPEKA (.json, maks. 30 MB)</label>
        <input id="gfile" type="file" accept="application/json,.json" disabled={busy} onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} className="text-sm" />
        <div className="flex flex-wrap items-center gap-2">
          {[
            { file: "gapeka-jawa-2026.json", label: "Muat data bawaan (GAPEKA Jawa 2026, 2.089 perjalanan)" },
            { file: "gapeka-sumatra-2026.json", label: "Muat GAPEKA Sumatra 2026 (404 perjalanan, parsial)" },
            { file: "gapeka-sumatra-2026.json", label: "Muat Sumatra + validasi + AKTIFKAN (otomatis)", auto: true },
          ].map((b) => (
            <button key={b.label} type="button" disabled={busy} className="rounded-lg border border-zinc-300 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-zinc-700"
              onClick={async () => {
                const res = await fetch(`/data/${b.file}`);
                if (!res.ok) return setMsg({ ok: false, text: `Data bawaan tidak ditemukan (HTTP ${res.status}).` });
                await onFile(new File([await res.blob()], b.file, { type: "application/json" }), "auto" in b && b.auto === true);
              }}>{b.label}</button>
          ))}
          <span className="text-xs text-zinc-500">Membuat versi draft lalu memvalidasi; tidak mengaktifkan.</span>
        </div>
        {busy && <p className="text-sm text-zinc-500" role="status">Memproses… (impor ribuan perjalanan bisa memakan waktu)</p>}
        {msg && <p role={msg.ok ? "status" : "alert"} className={`rounded-md px-3 py-2 text-sm ${msg.ok ? "bg-green-50 text-green-800 dark:bg-green-950 dark:text-green-300" : "bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-300"}`}>{msg.text}</p>}
        {upload && (
          <div className="rounded-md border border-zinc-300 p-3 text-sm dark:border-zinc-700">
            <p><strong>{upload.version.publicId}</strong>: {upload.imported} perjalanan diimpor{upload.copiedFromActive ? `, ${upload.copiedFromActive} disalin dari versi aktif` : ""}; <strong>{upload.rejected.total}</strong> ditolak karena stasiun belum cocok.</p>
            {upload.rejected.nameMismatch.length > 0 && <p className="mt-1">Nama tidak cocok dengan database: {upload.rejected.nameMismatch.join(", ")}</p>}
            {upload.rejected.unresolvedStations.length > 0 && (
              <details className="mt-1"><summary className="cursor-pointer">{upload.rejected.unresolvedStations.length} rujukan stasiun belum cocok</summary>
                <p className="mt-1 break-words font-mono text-xs">{upload.rejected.unresolvedStations.join(" ")}</p>
              </details>
            )}
            <p className="mt-1 text-zinc-500">Lengkapi/perbaiki stasiun di database, hapus draft ini, lalu unggah ulang.</p>
          </div>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">Versi</h2>
        {versions.length === 0 ? <p className="text-sm text-zinc-500">Belum ada versi.</p> : (
          <ul className="flex flex-col gap-2">
            {versions.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-2 rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700">
                <span className="font-mono">{v.public_id}</span>
                <span className="font-medium">{v.name}</span>
                <span className="rounded bg-zinc-100 px-2 py-0.5 text-xs dark:bg-zinc-800">{STATUS_ID[v.status]}</span>
                <span className="text-zinc-500">berlaku {v.effective_from}</span>
                <span className="ml-auto flex gap-2">
                  <button type="button" disabled={busy} onClick={() => void open(v)} className="underline underline-offset-2">Detail</button>
                  {(v.status === "draft" || v.status === "validated") && <button type="button" disabled={busy} onClick={() => act(v, "validate")} className="underline underline-offset-2">Validasi</button>}
                  {v.status === "draft" && <button type="button" disabled={busy} onClick={() => act(v, "both")} className="rounded bg-emerald-700 px-2 py-0.5 text-white">Validasi &amp; Aktifkan</button>}
                  {v.status !== "active" && v.status !== "draft" && <button type="button" disabled={busy} onClick={() => act(v, "activate")} className="underline underline-offset-2">{v.status === "archived" ? "Rollback ke ini" : "Aktifkan"}</button>}
                  {v.status === "draft" && <button type="button" disabled={busy} onClick={() => act(v, "delete")} className="text-red-700 underline underline-offset-2">Hapus</button>}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-zinc-500">Unggah/muat data → klik &quot;Validasi &amp; Aktifkan&quot;. Bila validasi menemukan galat, aktivasi ditolak dan pesan galat ditampilkan; dataset aktif lama tetap berjalan.</p>
      </section>

      {detail && (
        <section className="flex flex-col gap-2 rounded-md border border-zinc-300 p-3 text-sm dark:border-zinc-700">
          <h2 className="text-lg font-semibold">{detail.version.public_id} — {detail.tripCount} perjalanan</h2>
          <p className="text-zinc-500">Cakupan: {detail.coverage.map((c) => c.scope_value).join(", ") || "—"}</p>
          {detail.validation.length === 0 ? <p>Tidak ada galat/peringatan tercatat.</p> : (
            <ul className="flex max-h-72 flex-col gap-1 overflow-auto">
              {detail.validation.map((e, i) => (
                <li key={i}><span className={e.severity === "error" ? "font-semibold text-red-700" : "text-amber-700"}>{e.severity === "error" ? "GALAT" : "peringatan"}</span> <span className="font-mono text-xs">{e.code}</span> {e.message}</li>
              ))}
            </ul>
          )}
          {detail.validation.length >= 200 && <p className="text-xs text-zinc-500">Menampilkan 200 pertama.</p>}
        </section>
      )}
    </div>
  );
}
