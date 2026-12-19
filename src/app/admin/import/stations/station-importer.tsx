"use client";

import { useState } from "react";

type Detail = { idx: number; status: string; matched: string | null };
type Result = {
  mode: "preview" | "commit";
  format: string;
  fileName: string;
  source: { id: string; name: string };
  totalInput: number;
  valid: number;
  rejected: { total: number; byReason: Record<string, number>; samples: { index: number; reason: string }[] };
  warnings: { invalidCodes: number; duplicateCodesDropped?: number; withoutCoordinates?: number; coordinatesWithheld?: number };
  batchId?: string | null;
  db: { counts: Record<string, number>; details: Detail[]; inserted: number };
  error?: string;
};

const STATUS_LABEL: Record<string, string> = {
  new: "Baru",
  exists_osm: "Sudah ada (OSM ID sama) — dilewati",
  code_conflict: "Kode sudah dipakai stasiun lain — dilewati",
  possible_duplicate: "Kemungkinan duplikat — perlu ditinjau, dilewati",
  invalid_type: "Tipe jalur tidak dikenal — dilewati",
  invalid_geometry: "Geometri tidak valid — dilewati",
  out_of_bounds: "Di luar wilayah Indonesia — dilewati",
};

const fileKey = (f: File) => `${f.name}:${f.size}:${f.lastModified}`;

export function StationImporter({
  endpoint = "/api/admin/imports/stations",
  noun = "stasiun",
}: {
  endpoint?: string;
  noun?: string;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<"preview" | "commit" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [previewedKey, setPreviewedKey] = useState<string | null>(null);

  async function send(mode: "preview" | "commit") {
    if (!file) return;
    setBusy(mode);
    setError(null);
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("mode", mode);
      const res = await fetch(endpoint, { method: "POST", body: form });
      const json = (await res.json()) as Result & { error?: string };
      if (!res.ok && !json.db) {
        setError(json.error ?? "Permintaan gagal.");
        return;
      }
      setResult(json);
      if (json.error) setError(json.error);
      if (mode === "preview") setPreviewedKey(fileKey(file));
      else setPreviewedKey(null); // satu pratinjau = satu commit
    } catch {
      setError("Tidak dapat menghubungi server.");
    } finally {
      setBusy(null);
    }
  }

  const newCount = result?.mode === "preview" ? (result.db.counts.new ?? 0) : 0;
  const canCommit = !!file && previewedKey === fileKey(file) && newCount > 0 && !busy;

  function commit() {
    if (!canCommit) return;
    const ok = window.confirm(
      `Sisipkan ${newCount} ${noun} baru dari "${file!.name}"? Semuanya berstatus "unverified". ` +
        "Baris duplikat/konflik tidak akan disentuh.",
    );
    if (ok) void send("commit");
  }

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
        <label className="flex flex-col gap-2 text-sm">
          <span className="font-medium">File (.geojson, .json, .csv — maks 4 MB)</span>
          <input
            type="file"
            accept=".geojson,.json,.csv,application/geo+json,application/json,text/csv"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setResult(null);
              setError(null);
              setPreviewedKey(null);
            }}
            className="text-sm"
          />
        </label>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => void send("preview")}
            disabled={!file || !!busy}
            className="rounded-md border border-zinc-300 px-4 py-2 text-sm font-medium disabled:opacity-50 dark:border-zinc-700"
          >
            {busy === "preview" ? "Memproses…" : "1. Pratinjau"}
          </button>
          <button
            type="button"
            onClick={commit}
            disabled={!canCommit}
            className="rounded-md bg-foreground px-4 py-2 text-sm font-medium text-background disabled:opacity-40"
          >
            {busy === "commit" ? "Menyisipkan…" : `2. Impor ${newCount > 0 ? newCount + " " + noun + " baru" : ""}`}
          </button>
        </div>
        <p className="text-xs text-zinc-500">
          Data OpenStreetMap berlisensi ODbL; atribusi “© OpenStreetMap contributors” wajib tampil pada peta.
          Kolom CSV: name, latitude, longitude (wajib); code, alt_names (pisah |), osm_type, osm_id, source_reference.
        </p>
      </section>

      {error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-300">
          {error}
        </p>
      )}

      {result && <ResultPanel result={result} />}
    </div>
  );
}

function ResultPanel({ result }: { result: Result }) {
  const committed = result.mode === "commit";
  return (
    <section aria-live="polite" className="flex flex-col gap-5">
      <h2 className="text-lg font-semibold">
        {committed ? "Hasil impor" : "Hasil pratinjau (belum ada data yang diubah)"}
      </h2>

      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <Stat label="Entri di file" value={result.totalInput} />
        <Stat label="Lolos validasi" value={result.valid} />
        <Stat label="Ditolak" value={result.rejected.total} />
        {committed ? <Stat label="Disisipkan" value={result.db.inserted} /> : <Stat label="Akan disisipkan" value={result.db.counts.new ?? 0} />}
      </dl>

      {committed && result.batchId && (
        <p className="text-xs text-zinc-500">ID batch: <code>{result.batchId}</code> · Sumber: {result.source.name}</p>
      )}

      <div>
        <h3 className="mb-2 text-sm font-medium">Hasil pencocokan dengan database</h3>
        <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 text-sm dark:divide-zinc-800 dark:border-zinc-800">
          {Object.entries(STATUS_LABEL).map(([k, label]) => (
            <li key={k} className="flex justify-between px-3 py-2">
              <span>{label}</span>
              <span className="tabular-nums">{result.db.counts[k] ?? 0}</span>
            </li>
          ))}
        </ul>
      </div>

      {result.rejected.total > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-medium">Ditolak saat validasi file</h3>
          <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 text-sm dark:divide-zinc-800 dark:border-zinc-800">
            {Object.entries(result.rejected.byReason).map(([reason, n]) => (
              <li key={reason} className="flex justify-between px-3 py-2">
                <span>{reason}</span>
                <span className="tabular-nums">{n}</span>
              </li>
            ))}
          </ul>
          {result.warnings.invalidCodes > 0 && (
            <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">
              {result.warnings.invalidCodes} kode stasiun tidak valid diabaikan (stasiun tetap diproses tanpa kode).
            </p>
          )}
        </div>
      )}

      {(result.warnings.duplicateCodesDropped || result.warnings.withoutCoordinates || result.warnings.coordinatesWithheld) ? (
        <ul className="list-disc pl-5 text-xs text-amber-700 dark:text-amber-400">
          {result.warnings.withoutCoordinates ? <li>{result.warnings.withoutCoordinates} stasiun diimpor tanpa koordinat (tidak tampil di peta sampai diisi dan diverifikasi).</li> : null}
          {result.warnings.coordinatesWithheld ? <li>{result.warnings.coordinatesWithheld} koordinat kandidat tidak dipakai karena kecocokan belum pasti; kandidat dicatat di referensi sumber.</li> : null}
          {result.warnings.duplicateCodesDropped ? <li>{result.warnings.duplicateCodesDropped} kode dibuang karena dipakai lebih dari satu stasiun di file.</li> : null}
          {result.warnings.invalidCodes > 0 ? <li>{result.warnings.invalidCodes} kode tidak valid diabaikan.</li> : null}
        </ul>
      ) : null}

      {result.db.details.length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-medium">Perlu ditinjau (maks. 200 pertama)</h3>
          <div className="max-h-80 overflow-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-zinc-50 text-xs uppercase text-zinc-500 dark:bg-zinc-900">
                <tr>
                  <th className="px-3 py-2">No. entri</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Cocok dengan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {result.db.details.map((d) => (
                  <tr key={`${d.idx}-${d.status}`}>
                    <td className="px-3 py-2 tabular-nums">{d.idx + 1}</td>
                    <td className="px-3 py-2">{STATUS_LABEL[d.status] ?? d.status}</td>
                    <td className="px-3 py-2 font-mono text-xs">{d.matched ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-zinc-200 px-3 py-2 dark:border-zinc-800">
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="text-xl font-semibold tabular-nums">{value}</dd>
    </div>
  );
}
