"use client";

import { useCallback, useEffect, useState } from "react";
import { BASIS_LABEL, CATEGORY_LABEL, INBOX_CATEGORIES, INBOX_STATUS_LABEL, PUB_BASIS, SOURCE_KINDS, SOURCE_RELIABILITY } from "@/lib/inbox/schemas";
import { call } from "./api";

type Row = { id: string; public_id: string; category: string; title: string; status: string; contributor_name: string | null; created_at: string };
type Detail = {
  item: Row & { body: string | null; external_url: string | null; review_message: string | null; source_id: string | null; observed_on: string | null; related: { type: string; ref: string }[] };
  events: { id: number; kind: string; to_status: string | null; message: string | null; visibility: string; created_at: string }[];
  attachments: { id: string; original_name: string | null; mime: string; bytes: number; scan_status: string; url: string | null }[];
  jobs: { id: string; kind: string; status: string; attempts: number; max_attempts: number; last_error: string | null }[];
  publications: { id: string; public_id: string; status: string; revision: number }[];
  suggestedSources: { id: string; name: string; reliability: string }[];
  aiSuggestions: { notice: string; extractions: { id: string; status: string; note: string | null; output: { summary?: string; categorySuggestion?: string | null; entities?: { type: string; text: string; evidence: string }[]; unclear?: string[]; confidence?: number } }[] };
};
type Source = { id: string; public_id: string; name: string; kind: string; url: string | null; reliability: string; notes: string | null; active: boolean };
type Pub = { id: string; public_id: string; title: string; basis: string; status: string; revision: number; correction_note: string | null; withdrawn_reason: string | null };

const inp = "w-full rounded border border-zinc-300 bg-transparent px-2 py-1.5 text-sm dark:border-zinc-700";
const btn = "rounded border border-zinc-400 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-zinc-600";
const btnPrimary = "rounded bg-zinc-900 px-3 py-1.5 text-sm text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900";

export function InboxAdmin() {
  const [tab, setTab] = useState<"queue" | "pubs" | "sources">("queue");
  return (
    <div className="flex flex-col gap-4">
      <nav className="flex gap-2 text-sm">
        {([["queue", "Antrean & arsip"], ["pubs", "Terbitan"], ["sources", "Sumber"]] as const).map(([k, l]) => (
          <button key={k} className={tab === k ? btnPrimary : btn} onClick={() => setTab(k)}>{l}</button>
        ))}
      </nav>
      {tab === "queue" && <Queue />}
      {tab === "pubs" && <Pubs />}
      {tab === "sources" && <Sources />}
    </div>
  );
}

function Queue() {
  const [rows, setRows] = useState<Row[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [status, setStatus] = useState("needs_review,under_verification,approved,needs_more_information");
  const [category, setCategory] = useState("");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async (before?: string) => {
    const p = new URLSearchParams({ limit: "30" });
    if (status) p.set("status", status); if (category) p.set("category", category); if (q.trim()) p.set("q", q.trim()); if (before) p.set("before", before);
    const r = await call<{ data: Row[]; next: string | null }>("GET", `/api/admin/inbox?${p}`);
    if (!r.ok) { setErr(r.error); return; }
    setErr(null); setRows((x) => (before ? [...x, ...r.data.data] : r.data.data)); setNext(r.data.next);
  }, [status, category, q]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);

  if (sel) return <ItemPanel id={sel} onBack={() => { setSel(null); void load(); }} />;
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <select className={inp} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="needs_review,under_verification,approved,needs_more_information">Perlu tindakan</option>
          <option value="">Semua status (arsip)</option>
          {Object.entries(INBOX_STATUS_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select className={inp} value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">Semua jenis</option>
          {INBOX_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
        </select>
        <input className={inp} placeholder="Cari judul / INB-…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
      {!err && rows.length === 0 && <p className="text-sm text-zinc-500">Tidak ada kiriman.</p>}
      <ul className="flex flex-col gap-2">
        {rows.map((r) => (
          <li key={r.id}><button onClick={() => setSel(r.id)} className="flex w-full flex-col gap-1 rounded border border-zinc-200 p-3 text-left text-sm dark:border-zinc-800">
            <span className="font-medium">{r.title}</span>
            <span className="text-xs text-zinc-500">{r.public_id} · {CATEGORY_LABEL[r.category as keyof typeof CATEGORY_LABEL] ?? r.category} · {INBOX_STATUS_LABEL[r.status] ?? r.status} · {r.contributor_name ?? "—"} · {new Date(r.created_at).toLocaleDateString("id-ID")}</span>
          </button></li>
        ))}
      </ul>
      {next && <button className={`${btn} self-start`} onClick={() => void load(next)}>Muat lebih banyak</button>}
    </div>
  );
}

function ItemPanel({ id, onBack }: { id: string; onBack: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [sources, setSources] = useState<Source[]>([]);
  const [msg, setMsg] = useState("");
  const [note, setNote] = useState("");
  const [noteVisible, setNoteVisible] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pub, setPub] = useState<{ title: string; summary: string; body: string; basis: string; validUntil: string } | null>(null);

  const load = useCallback(async () => {
    const [a, s] = await Promise.all([call<Detail>("GET", `/api/admin/inbox/${id}`), call<{ data: Source[] }>("GET", "/api/admin/inbox/sources")]);
    if (!a.ok) { setInfo(a.error); return; }
    setD(a.data); if (s.ok) setSources(s.data.data);
  }, [id]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);

  async function act(action: string, body: object = {}, ok?: string) {
    setBusy(true); setInfo(null);
    const r = await call("POST", `/api/admin/inbox/${id}/${action}`, body);
    setBusy(false);
    if (!r.ok) { setInfo(r.error); return false; }
    setInfo(ok ?? "Berhasil."); setMsg(""); setNote(""); setPub(null); await load(); return true;
  }

  if (!d) return <div><button className={btn} onClick={onBack}>← Kembali</button><p className="mt-2 text-sm">{info ?? "Memuat…"}</p></div>;
  const { item } = d;
  const needMsg = msg.trim().length < 3;
  const src = sources.find((s) => s.id === item.source_id);
  return (
    <article className="flex flex-col gap-4">
      <button className={`${btn} self-start`} onClick={onBack}>← Kembali</button>
      <header className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold">{item.title}</h2>
        <p className="text-xs text-zinc-500">{item.public_id} · {CATEGORY_LABEL[item.category as keyof typeof CATEGORY_LABEL] ?? item.category} · <strong>{INBOX_STATUS_LABEL[item.status] ?? item.status}</strong> · {item.contributor_name ?? "—"}{item.observed_on ? ` · kejadian ${item.observed_on}` : ""}</p>
      </header>
      <section className="rounded border border-zinc-200 p-3 text-sm dark:border-zinc-800">
        <h3 className="mb-1 text-xs font-medium uppercase text-zinc-500">Isi asli (tidak dapat diubah)</h3>
        {item.body && <p className="whitespace-pre-wrap">{item.body}</p>}
        {item.external_url && <p className="mt-2 break-all">Tautan (jangan percaya begitu saja): <a className="underline" href={item.external_url} target="_blank" rel="noopener noreferrer nofollow">{item.external_url}</a></p>}
        {item.related.length > 0 && <p className="mt-2 text-xs text-zinc-500">Terkait: {item.related.map((r) => `${r.type}:${r.ref}`).join(", ")}</p>}
      </section>
      {d.attachments.length > 0 && (
        <section className="flex flex-col gap-2 text-sm">
          <h3 className="text-xs font-medium uppercase text-zinc-500">Lampiran</h3>
          {d.attachments.map((a) => (
            <div key={a.id} className="flex flex-col gap-1">
              <span>{a.original_name ?? "berkas"} · {a.mime} · {(a.bytes / 1024).toFixed(0)} KB · pemeriksaan: <strong>{a.scan_status}</strong></span>
              {a.url && a.mime.startsWith("image/") && <img src={a.url} alt={a.original_name ?? "lampiran"} loading="lazy" decoding="async" className="max-h-72 w-auto rounded border object-contain" />}
              {a.url && a.mime === "application/pdf" && <a className="underline" href={a.url} target="_blank" rel="noopener noreferrer">Buka PDF</a>}
            </div>
          ))}
        </section>
      )}
      <section className="rounded border border-dashed border-zinc-400 p-3 text-sm">
        <h3 className="mb-1 text-xs font-medium uppercase text-zinc-500">Usulan AI — tidak terverifikasi</h3>
        <p className="mb-2 text-xs text-zinc-500">{d.aiSuggestions.notice}</p>
        {d.aiSuggestions.extractions.length === 0 && <p className="text-xs">Belum ada hasil ekstraksi.</p>}
        {d.aiSuggestions.extractions.map((x) => (
          <div key={x.id} className="flex flex-col gap-1">
            <p className="text-xs">Status ekstraksi: {x.status}{x.note ? ` — ${x.note}` : ""}</p>
            {x.output.summary && <p>Ringkasan: {x.output.summary}</p>}
            {x.output.categorySuggestion && <p>Usulan jenis: {CATEGORY_LABEL[x.output.categorySuggestion as keyof typeof CATEGORY_LABEL] ?? x.output.categorySuggestion}</p>}
            {x.output.entities?.map((e, i) => <p key={i} className="text-xs">• {e.type}: {e.text} <span className="text-zinc-500">({e.evidence})</span></p>)}
            {x.output.unclear?.map((u, i) => <p key={i} className="text-xs text-amber-700">? {u}</p>)}
          </div>
        ))}
        {d.jobs.some((j) => j.status === "dead") && d.jobs.filter((j) => j.status === "dead").map((j) => (
          <p key={j.id} className="mt-2 text-xs">Job {j.kind} gagal ({j.last_error}). <button className="underline" onClick={async () => { const r = await call("POST", `/api/admin/inbox/jobs/${j.id}/retry`); setInfo(r.ok ? "Job diantre ulang." : r.error); await load(); }}>Coba lagi</button></p>
        ))}
      </section>
      <section className="flex flex-col gap-2 text-sm">
        <h3 className="text-xs font-medium uppercase text-zinc-500">Sumber informasi</h3>
        <select className={inp} value={item.source_id ?? ""} onChange={(e) => void act("set_source", { sourceId: e.target.value || null }, "Sumber disimpan.")}>
          <option value="">(belum ditetapkan)</option>
          {sources.filter((s) => s.active || s.id === item.source_id).map((s) => <option key={s.id} value={s.id}>{s.name} — {s.reliability}</option>)}
        </select>
        {d.suggestedSources.length > 0 && <p className="text-xs text-zinc-500">Cocok dengan tautan: {d.suggestedSources.map((s) => s.name).join(", ")}</p>}
      </section>
      <section className="flex flex-col gap-2 text-sm">
        <h3 className="text-xs font-medium uppercase text-zinc-500">Keputusan</h3>
        <textarea className={inp} rows={2} placeholder="Pesan untuk pengirim (wajib untuk menolak / meminta info)" value={msg} onChange={(e) => setMsg(e.target.value)} />
        <div className="flex flex-wrap gap-2">
          {item.status === "needs_review" && <button disabled={busy} className={btnPrimary} onClick={() => void act("start", {}, "Verifikasi dimulai.")}>Mulai verifikasi</button>}
          {item.status === "under_verification" && <button disabled={busy} className={btnPrimary} onClick={() => void act("approve", msg.trim() ? { message: msg.trim() } : {}, "Disetujui.")}>Setujui</button>}
          {["needs_review", "under_verification"].includes(item.status) && <button disabled={busy || needMsg} className={btn} onClick={() => void act("request_info", { message: msg.trim() }, "Permintaan informasi dikirim.")}>Minta info tambahan</button>}
          {["received", "needs_review", "needs_more_information", "under_verification", "approved"].includes(item.status) && <button disabled={busy || needMsg} className={btn} onClick={() => void act("reject", { message: msg.trim() }, "Ditolak.")}>Tolak</button>}
          {["received", "approved", "rejected", "published"].includes(item.status) && <button disabled={busy} className={btn} onClick={() => void act("archive", {}, "Diarsipkan.")}>Arsipkan</button>}
          {item.status === "approved" && !pub && <button disabled={busy} className={btnPrimary} onClick={() => setPub({ title: item.title, summary: "", body: item.body ?? "", basis: src?.reliability === "official" ? "official_source" : "admin_verified", validUntil: "" })}>Terbitkan…</button>}
        </div>
        {item.status === "published" && <p className="text-xs text-zinc-500">Sudah diterbitkan ({d.publications.map((p) => `${p.public_id} rev.${p.revision}`).join(", ")}). Koreksi/penarikan di tab Terbitan.</p>}
      </section>
      {pub && (
        <section className="flex flex-col gap-2 rounded border border-zinc-300 p-3 text-sm dark:border-zinc-700">
          <h3 className="font-medium">Penerbitan ke halaman Info</h3>
          <p className="text-xs text-zinc-500">Teks publik ditulis Admin dan terpisah dari isi asli. Pastikan tidak memuat data pribadi.</p>
          <input className={inp} placeholder="Judul publik" value={pub.title} maxLength={160} onChange={(e) => setPub({ ...pub, title: e.target.value })} />
          <textarea className={inp} rows={2} placeholder="Ringkasan (wajib, maks 500)" value={pub.summary} maxLength={500} onChange={(e) => setPub({ ...pub, summary: e.target.value })} />
          <textarea className={inp} rows={5} placeholder="Isi publik" value={pub.body} maxLength={8000} onChange={(e) => setPub({ ...pub, body: e.target.value })} />
          <select className={inp} value={pub.basis} onChange={(e) => setPub({ ...pub, basis: e.target.value })}>{PUB_BASIS.map((b) => <option key={b} value={b}>{BASIS_LABEL[b]}</option>)}</select>
          <label className="text-xs">Berlaku sampai (opsional) <input className={inp} type="date" value={pub.validUntil} onChange={(e) => setPub({ ...pub, validUntil: e.target.value })} /></label>
          <button disabled={busy || pub.title.trim().length < 3 || pub.summary.trim().length < 3} className={`${btnPrimary} self-start`} onClick={() => void act("publish", { title: pub.title.trim(), summary: pub.summary.trim(), body: pub.body.trim() || undefined, basis: pub.basis, validUntil: pub.validUntil || undefined }, "Diterbitkan.")}>Terbitkan sekarang</button>
        </section>
      )}
      <section className="flex flex-col gap-2 text-sm">
        <h3 className="text-xs font-medium uppercase text-zinc-500">Catatan peninjau</h3>
        <textarea className={inp} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={noteVisible} onChange={(e) => setNoteVisible(e.target.checked)} /> Tampilkan ke pengirim</label>
        <button disabled={busy || note.trim().length < 2} className={`${btn} self-start`} onClick={() => void act("note", { message: note.trim(), visibleToSubmitter: noteVisible }, "Catatan disimpan.")}>Simpan catatan</button>
      </section>
      {info && <p role="status" className="text-sm">{info}</p>}
      <section>
        <h3 className="mb-1 text-xs font-medium uppercase text-zinc-500">Riwayat</h3>
        <ul className="flex flex-col gap-1 text-xs text-zinc-500">
          {d.events.map((e) => <li key={e.id}>{new Date(e.created_at).toLocaleString("id-ID")} · {e.kind === "status_changed" ? `status → ${INBOX_STATUS_LABEL[e.to_status ?? ""] ?? e.to_status}` : e.kind}{e.visibility === "internal" ? " (internal)" : ""}{e.message ? ` — ${e.message}` : ""}</li>)}
        </ul>
      </section>
    </article>
  );
}

function Pubs() {
  const [rows, setRows] = useState<Pub[]>([]);
  const [info, setInfo] = useState<string | null>(null);
  const load = useCallback(async () => { const r = await call<{ data: Pub[] }>("GET", "/api/admin/inbox/publications"); if (r.ok) setRows(r.data.data); else setInfo(r.error); }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);
  async function withdraw(p: Pub) {
    const reason = window.prompt(`Alasan menarik "${p.title}" (wajib, akan dicatat):`); if (!reason || reason.trim().length < 3) return;
    const r = await call("POST", `/api/admin/inbox/publications/${p.id}/withdraw`, { reason: reason.trim() }); setInfo(r.ok ? "Terbitan ditarik." : r.error); await load();
  }
  async function revise(p: Pub) {
    const title = window.prompt("Judul baru:", p.title); if (!title) return;
    const summary = window.prompt("Ringkasan baru:"); if (!summary) return;
    const correction = window.prompt("Catatan koreksi (tampil publik):"); if (!correction) return;
    const r = await call("POST", `/api/admin/inbox/publications/${p.id}/revise`, { title, summary, correction }); setInfo(r.ok ? "Koreksi diterbitkan." : r.error); await load();
  }
  return (
    <div className="flex flex-col gap-2">
      {info && <p role="status" className="text-sm">{info}</p>}
      {rows.length === 0 && <p className="text-sm text-zinc-500">Belum ada terbitan.</p>}
      {rows.map((p) => (
        <div key={p.id} className="flex flex-col gap-1 rounded border border-zinc-200 p-3 text-sm dark:border-zinc-800">
          <span className="font-medium">{p.title}</span>
          <span className="text-xs text-zinc-500">{p.public_id} · {BASIS_LABEL[p.basis]} · {p.status === "published" ? `terbit rev.${p.revision}` : `DITARIK: ${p.withdrawn_reason}`}{p.correction_note ? ` · koreksi: ${p.correction_note}` : ""}</span>
          {p.status === "published" && <div className="flex gap-2"><button className={btn} onClick={() => void revise(p)}>Koreksi</button><button className={btn} onClick={() => void withdraw(p)}>Tarik</button></div>}
        </div>
      ))}
    </div>
  );
}

function Sources() {
  const [rows, setRows] = useState<Source[]>([]);
  const [f, setF] = useState({ name: "", kind: "other", url: "", reliability: "unrated", notes: "" });
  const [info, setInfo] = useState<string | null>(null);
  const load = useCallback(async () => { const r = await call<{ data: Source[] }>("GET", "/api/admin/inbox/sources"); if (r.ok) setRows(r.data.data); else setInfo(r.error); }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);
  async function add() {
    const r = await call("POST", "/api/admin/inbox/sources", { name: f.name.trim(), kind: f.kind, url: f.url.trim() || undefined, reliability: f.reliability, notes: f.notes.trim() || undefined });
    setInfo(r.ok ? "Sumber ditambahkan." : r.error); if (r.ok) setF({ name: "", kind: "other", url: "", reliability: "unrated", notes: "" }); await load();
  }
  async function patch(s: Source, body: object) { const r = await call("PATCH", `/api/admin/inbox/sources/${s.id}`, body); setInfo(r.ok ? "Disimpan." : r.error); await load(); }
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-2 rounded border border-zinc-200 p-3 text-sm sm:grid-cols-2 dark:border-zinc-800">
        <input className={inp} placeholder="Nama sumber" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <input className={inp} placeholder="https://… (opsional)" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} />
        <select className={inp} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{SOURCE_KINDS.map((k) => <option key={k}>{k}</option>)}</select>
        <select className={inp} value={f.reliability} onChange={(e) => setF({ ...f, reliability: e.target.value })}>{SOURCE_RELIABILITY.map((k) => <option key={k}>{k}</option>)}</select>
        <input className={`${inp} sm:col-span-2`} placeholder="Catatan (opsional)" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        <button className={`${btnPrimary} self-start`} disabled={f.name.trim().length < 2} onClick={() => void add()}>Tambah sumber</button>
      </div>
      {info && <p role="status" className="text-sm">{info}</p>}
      {rows.map((s) => (
        <div key={s.id} className="flex flex-col gap-1 rounded border border-zinc-200 p-3 text-sm dark:border-zinc-800">
          <span className="font-medium">{s.name} {!s.active && <em className="text-xs text-zinc-500">(nonaktif)</em>}</span>
          <span className="text-xs text-zinc-500">{s.public_id} · {s.kind} · {s.url ?? "tanpa tautan"}</span>
          <div className="flex flex-wrap items-center gap-2">
            <select className="rounded border border-zinc-300 bg-transparent px-2 py-1 text-xs dark:border-zinc-700" value={s.reliability} onChange={(e) => void patch(s, { reliability: e.target.value })}>{SOURCE_RELIABILITY.map((k) => <option key={k}>{k}</option>)}</select>
            <button className={btn} onClick={() => void patch(s, { active: !s.active })}>{s.active ? "Nonaktifkan" : "Aktifkan"}</button>
          </div>
        </div>
      ))}
    </div>
  );
}
