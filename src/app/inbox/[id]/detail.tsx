"use client";

import { useCallback, useEffect, useState } from "react";
import { CATEGORY_LABEL, INBOX_STATUS_LABEL, type InboxCategory } from "@/lib/inbox/schemas";
import { uploadInboxFile } from "@/lib/inbox/upload-client";

type Item = { id: string; public_id: string; title: string; body: string | null; external_url: string | null; category: InboxCategory; status: string; review_message: string | null; observed_on: string | null; created_at: string };
type Ev = { id: number; kind: string; to_status: string | null; message: string | null; created_at: string };
type Att = { id: string; original_name: string | null; mime: string; bytes: number; scan_status: string; url: string | null };

export function ItemDetail({ id }: { id: string }) {
  const [data, setData] = useState<{ item: Item; events: Ev[]; attachments: Att[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [extra, setExtra] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/inbox/items/${id}`);
    const j = await res.json().catch(() => ({}));
    if (!res.ok) { setErr(res.status === 401 ? "Masuk dulu." : (j.error ?? "Gagal memuat.")); return; }
    setData(j);
  }, [id]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);

  async function complete() {
    if (!data) return;
    setBusy(true); setMsg(null);
    const it = data.item;
    if (extra.trim()) {
      const res = await fetch(`/api/inbox/items/${it.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: [it.body, extra.trim()].filter(Boolean).join("\n\n— Tambahan —\n") }) });
      if (!res.ok) { setMsg((await res.json().catch(() => ({}))).error ?? "Gagal menyimpan."); setBusy(false); return; }
    }
    for (const f of files) { const r = await uploadInboxFile(it.id, f); if (!r.ok) { setMsg(r.error); setBusy(false); return; } }
    const res = await fetch(`/api/inbox/items/${it.id}/resubmit`, { method: "POST" });
    setMsg(res.ok ? "Terkirim ulang untuk ditinjau." : ((await res.json().catch(() => ({}))).error ?? "Gagal mengirim ulang."));
    setExtra(""); setFiles([]); setBusy(false);
    void load();
  }

  if (err) return <p role="alert" className="text-sm text-red-700">{err}</p>;
  if (!data) return <p className="text-sm text-zinc-500">Memuat…</p>;
  const { item, events, attachments } = data;
  return (
    <article className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">{item.title}</h1>
        <p className="text-xs text-zinc-500">{item.public_id} · {CATEGORY_LABEL[item.category]} · <strong>{INBOX_STATUS_LABEL[item.status] ?? item.status}</strong></p>
      </header>
      {item.review_message && <p className="rounded border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-700 dark:bg-amber-950">Catatan peninjau: {item.review_message}</p>}
      {item.body && <p className="whitespace-pre-wrap text-sm">{item.body}</p>}
      {item.external_url && <p className="text-sm break-all">Sumber: <a className="underline" href={item.external_url} rel="noopener noreferrer nofollow" target="_blank">{item.external_url}</a></p>}
      {attachments.length > 0 && (
        <ul className="flex flex-col gap-2 text-sm">
          {attachments.map((a) => (
            <li key={a.id} className="flex flex-col gap-1">
              <span>{a.original_name ?? "berkas"} · {a.mime} · {(a.bytes / 1024).toFixed(0)} KB{a.scan_status === "rejected" ? " · ditolak pemeriksaan" : ""}</span>
              {a.url && a.mime.startsWith("image/") && <img src={a.url} alt={a.original_name ?? "lampiran"} loading="lazy" decoding="async" className="max-h-64 w-auto rounded border object-contain" />}
              {a.url && a.mime === "application/pdf" && <a className="underline" href={a.url} target="_blank" rel="noopener noreferrer">Buka PDF</a>}
            </li>
          ))}
        </ul>
      )}
      {item.status === "needs_more_information" && (
        <section className="flex flex-col gap-2 rounded border border-zinc-300 p-3 dark:border-zinc-700">
          <h2 className="text-sm font-medium">Lengkapi informasi</h2>
          <textarea className="rounded border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700" rows={4} value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="Tambahan keterangan/sumber" />
          <input type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, 5))} />
          <button className="self-start rounded bg-zinc-900 px-3 py-1.5 text-sm text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900" disabled={busy} onClick={() => void complete()}>Kirim ulang</button>
        </section>
      )}
      {msg && <p role="status" className="text-sm">{msg}</p>}
      <section>
        <h2 className="mb-1 text-sm font-medium">Riwayat</h2>
        <ul className="flex flex-col gap-1 text-xs text-zinc-500">
          {events.map((e) => <li key={e.id}>{new Date(e.created_at).toLocaleString("id-ID")} · {e.kind === "status_changed" ? `status → ${INBOX_STATUS_LABEL[e.to_status ?? ""] ?? e.to_status}` : e.kind}{e.message ? ` — ${e.message}` : ""}</li>)}
        </ul>
      </section>
    </article>
  );
}
