"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { imageForAi, uploadPhoto } from "@/lib/sensus/photo-client";
import { MODULE_LABEL, PAYLOAD, SENSUS_MODULES, type SensusModule } from "@/lib/sensus/schemas";

const LABEL: Record<string, string> = {
  number: "Nomor", class: "Seri / kelas", manufacturer: "Pabrikan", buildYear: "Tahun pembuatan", operator: "Operator",
  operationalStatus: "Status operasi", livery: "Livery", notes: "Catatan", locoType: "Jenis lokomotif", depot: "Depo",
  subclass: "Subkelas", wagonType: "Tipe gerbong", kind: "Jenis", carCount: "Jumlah kereta", name: "Nama",
  serviceName: "Nama layanan", locomotive: "Lokomotif", cars: "Nomor kereta (pisahkan koma)", validFrom: "Berlaku sejak",
  description: "Deskripsi", periodStart: "Periode mulai (tahun)", periodEnd: "Periode akhir (tahun)",
};
const ENUMS: Record<string, string[]> = {
  operationalStatus: ["active", "stored", "under_repair", "withdrawn", "preserved"],
  locoType: ["diesel_electric", "diesel_hydraulic", "electric", "steam", "other", "unknown"],
  kind: ["inspection", "special"],
};
const NUMERIC = new Set(["buildYear", "carCount", "periodStart", "periodEnd"]);
const REQUIRED = new Set(["number", "name"]);

function newKey() {
  return crypto.randomUUID();
}

export function SensusWizard() {
  const [mod, setModule] = useState<SensusModule>("locomotive");
  const [values, setValues] = useState<Record<string, string>>({});
  const [unknown, setUnknown] = useState<Set<string>>(new Set());
  const [source, setSource] = useState("");
  const [note, setNote] = useState("");
  const [observedOn, setObservedOn] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [rights, setRights] = useState<"own" | "licensed" | "permission" | "unknown">("own");
  const [ai, setAi] = useState<{ fields: Record<string, { value: unknown; confidence: number; evidence: string }>; ambiguities: string[] } | null>(null);
  const [aiMsg, setAiMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string; login?: boolean } | null>(null);
  // Satu kunci per percobaan pengajuan: klik ganda / ulang jaringan tidak membuat entri ganda.
  const idemKey = useRef<string | null>(null);

  const fields = useMemo(() => Object.keys(PAYLOAD[mod].shape), [mod]);

  async function askAi() {
    if (!files[0]) return;
    setBusy(true); setAi(null); setAiMsg(null);
    try {
      const res = await fetch("/api/sensus/ai/extract", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ module: mod, imageBase64: await imageForAi(files[0]) }),
      });
      const j = await res.json().catch(() => ({}));
      if (res.status === 401) setAiMsg("Masuk dulu untuk memakai bantuan AI.");
      else if (!res.ok) setAiMsg(j.error ?? "AI gagal.");
      else setAi(j.proposal);
    } catch { setAiMsg("AI gagal diproses. Isi manual."); }
    setBusy(false);
  }
  function applyAiField(k: string, v: unknown) {
    setValues((cur) => ({ ...cur, [k]: Array.isArray(v) ? v.join(", ") : String(v) }));
    setUnknown((u) => { const n = new Set(u); n.delete(k); return n; });
  }

  async function send(submit: boolean) {
    setBusy(true);
    setMsg(null);
    const payload: Record<string, unknown> = {};
    for (const f of fields) {
      const raw = (values[f] ?? "").trim();
      if (!raw || unknown.has(f)) continue;
      payload[f] = f === "cars" ? raw.split(",").map((s) => s.trim()).filter(Boolean) : NUMERIC.has(f) ? Number(raw) : raw;
    }
    const body = {
      module: mod, action: "create_entity", payload, unknownFields: [...unknown],
      sourceReference: source.trim(), evidenceNote: note.trim() || undefined, observedOn: observedOn || undefined, submit,
    };
    try {
      const res = await fetch("/api/sensus/submissions", {
        method: "POST", headers: { "content-type": "application/json", "idempotency-key": (idemKey.current ??= newKey()) }, body: JSON.stringify(body),
      });
      const j = await res.json().catch(() => ({}));
      if (res.status === 401) setMsg({ kind: "err", text: "Anda perlu masuk dulu untuk mengajukan data.", login: true });
      else if (!res.ok) {
        const detail = Array.isArray(j.issues) ? ": " + j.issues.map((i: { message: string }) => i.message).join("; ") : "";
        setMsg({ kind: "err", text: (j.error ?? "Gagal mengirim.") + detail });
      } else {
        const failed: string[] = [];
        for (const f of files) {
          const r = await uploadPhoto(j.id, f, { rights });
          if (!r.ok) failed.push(r.error);
        }
        setMsg({ kind: failed.length ? "err" : "ok", text: `${submit ? "Terkirim" : "Draft tersimpan"}: ${j.public_id}. ${submit ? "Menunggu tinjauan Admin." : ""}${failed.length ? " Foto gagal: " + failed.join(" | ") : ""}` });
        setFiles([]);
        setValues({}); setUnknown(new Set()); setSource(""); setNote(""); setObservedOn(""); idemKey.current = null;
      }
    } catch {
      setMsg({ kind: "err", text: "Jaringan bermasalah. Coba lagi — kiriman ulang aman (tidak akan ganda)." });
    } finally {
      setBusy(false);
    }
  }

  const input = "w-full rounded border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700";
  return (
    <form className="flex flex-col gap-5" onSubmit={(e) => { e.preventDefault(); void send(true); }}>
      <label className="flex flex-col gap-1 text-sm font-medium">
        Jenis data
        <select className={input} value={mod} onChange={(e) => { setModule(e.target.value as SensusModule); setValues({}); setUnknown(new Set()); }}>
          {SENSUS_MODULES.map((m) => <option key={m} value={m}>{MODULE_LABEL[m]}</option>)}
        </select>
      </label>

      <div className="grid gap-4 sm:grid-cols-2">
        {fields.map((f) => {
          const isUnknown = unknown.has(f);
          return (
            <div key={f} className="flex flex-col gap-1">
              <label className="text-sm font-medium" htmlFor={`f-${f}`}>
                {LABEL[f] ?? f}{REQUIRED.has(f) && " *"}
              </label>
              {ENUMS[f] ? (
                <select id={`f-${f}`} className={input} disabled={isUnknown} value={values[f] ?? ""} onChange={(e) => setValues({ ...values, [f]: e.target.value })}>
                  <option value="">—</option>
                  {ENUMS[f].map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : (
                <input id={`f-${f}`} className={input} disabled={isUnknown} inputMode={NUMERIC.has(f) ? "numeric" : undefined}
                  type={f === "validFrom" ? "date" : "text"} value={values[f] ?? ""} onChange={(e) => setValues({ ...values, [f]: e.target.value })} />
              )}
              {!REQUIRED.has(f) && (
                <label className="flex items-center gap-2 text-xs text-zinc-500">
                  <input type="checkbox" checked={isUnknown}
                    onChange={(e) => { const s = new Set(unknown); if (e.target.checked) s.add(f); else s.delete(f); setUnknown(s); }} />
                  belum diketahui
                </label>
              )}
            </div>
          );
        })}
      </div>

      <label className="flex flex-col gap-1 text-sm font-medium">
        Sumber / dasar informasi *
        <input className={input} value={source} onChange={(e) => setSource(e.target.value)} placeholder="mis. foto sendiri di Stasiun Gambir, 12 Des 2026" />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm font-medium">
          Tanggal pengamatan
          <input type="date" className={input} value={observedOn} onChange={(e) => setObservedOn(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Catatan bukti
          <input className={input} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </div>

      <div className="flex flex-col gap-2">
        <label className="flex flex-col gap-1 text-sm font-medium">
          Foto (opsional, maks 6)
          <input type="file" accept="image/jpeg,image/png,image/webp" multiple
            onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, 6))} />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Hak atas foto
          <select className={input} value={rights} onChange={(e) => setRights(e.target.value as typeof rights)}>
            <option value="own">Foto saya sendiri</option>
            <option value="licensed">Berlisensi</option>
            <option value="permission">Dengan izin pemilik</option>
            <option value="unknown">Tidak diketahui</option>
          </select>
        </label>
        {files.length > 0 && (
          <button type="button" disabled={busy} onClick={() => void askAi()} className="self-start rounded border border-zinc-300 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-zinc-700">
            Bantu isi dari foto pertama (AI)
          </button>
        )}
        {aiMsg && <p role="status" className="text-sm text-red-700">{aiMsg}</p>}
        {ai && (
          <div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-700 dark:bg-amber-950">
            <p className="font-medium">Usulan AI — periksa sendiri, tidak terisi otomatis</p>
            <ul className="mt-2 flex flex-col gap-1">
              {Object.entries(ai.fields).map(([k, f]) => (
                <li key={k} className="flex flex-wrap items-center gap-2">
                  <span>{LABEL[k] ?? k}: <strong>{Array.isArray(f.value) ? f.value.join(", ") : String(f.value)}</strong> ({Math.round(f.confidence * 100)}%{f.evidence ? ` · ${f.evidence}` : ""})</span>
                  <button type="button" className="underline" onClick={() => applyAiField(k, f.value)}>Pakai</button>
                </li>
              ))}
              {Object.keys(ai.fields).length === 0 && <li>AI tidak menemukan data yang jelas terbaca.</li>}
            </ul>
            {ai.ambiguities.length > 0 && <ul className="mt-2 list-disc pl-5 text-xs">{ai.ambiguities.map((a) => <li key={a}>{a}</li>)}</ul>}
          </div>
        )}
        <p className="text-xs text-zinc-500">Foto dikecilkan dan metadata (termasuk lokasi GPS) dihapus di perangkat Anda sebelum diunggah. Foto baru tampil publik setelah pengajuan diterima dan disetujui Admin.</p>
      </div>
      {msg && (
        <p role="status" className={`text-sm ${msg.kind === "ok" ? "text-green-700" : "text-red-700"}`}>
          {msg.text} {msg.login && <Link href="/login" className="underline">Masuk</Link>}
        </p>
      )}
      <div className="flex gap-3">
        <button type="submit" disabled={busy} className="rounded bg-zinc-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900">
          Kirim untuk ditinjau
        </button>
        <button type="button" disabled={busy} onClick={() => void send(false)} className="rounded border border-zinc-300 px-4 py-2 text-sm disabled:opacity-50 dark:border-zinc-700">
          Simpan draft
        </button>
      </div>
      <p className="text-xs text-zinc-500">Nama tampilan profil Anda akan ditampilkan sebagai kontributor pada data yang diterima. </p>
    </form>
  );
}
