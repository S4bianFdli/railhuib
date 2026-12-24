"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { CATEGORY_LABEL, INBOX_CATEGORIES, type InboxCategory } from "@/lib/inbox/schemas";
import { uploadInboxFile } from "@/lib/inbox/upload-client";

export function NewInboxForm() {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [category, setCategory] = useState<InboxCategory>("other");
  const [url, setUrl] = useState("");
  const [observedOn, setObservedOn] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string; login?: boolean; id?: string } | null>(null);
  const idem = useRef<string | null>(null); // satu kunci per percobaan: klik ganda/ulang jaringan aman

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      const res = await fetch("/api/inbox/items", {
        method: "POST", headers: { "content-type": "application/json", "idempotency-key": (idem.current ??= crypto.randomUUID()) },
        body: JSON.stringify({ title, body: body.trim() || undefined, category, externalUrl: url.trim() || undefined, observedOn: observedOn || undefined }),
      });
      const j = await res.json().catch(() => ({}));
      if (res.status === 401) { setMsg({ kind: "err", text: "Anda perlu masuk dulu.", login: true }); return; }
      if (!res.ok) {
        const d = Array.isArray(j.issues) ? ": " + j.issues.map((i: { message: string }) => i.message).join("; ") : "";
        setMsg({ kind: "err", text: (j.error ?? "Gagal mengirim.") + d }); return;
      }
      const failed: string[] = [];
      for (const f of files) { const r = await uploadInboxFile(j.id, f); if (!r.ok) failed.push(r.error); }
      setMsg({ kind: failed.length ? "err" : "ok", id: j.id, text: `Terkirim: ${j.public_id}.${failed.length ? " Lampiran gagal: " + failed.join(" | ") : ""}` });
      idem.current = null; setTitle(""); setBody(""); setUrl(""); setObservedOn(""); setFiles([]);
    } catch {
      setMsg({ kind: "err", text: "Jaringan bermasalah. Coba lagi — kiriman ulang aman (tidak akan ganda)." });
    } finally { setBusy(false); }
  }

  const input = "w-full rounded border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700";
  return (
    <form className="flex flex-col gap-4" onSubmit={submit}>
      <label className="flex flex-col gap-1 text-sm font-medium">Judul *
        <input className={input} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} required />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">Jenis informasi
        <select className={input} value={category} onChange={(e) => setCategory(e.target.value as InboxCategory)}>
          {INBOX_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">Isi / keterangan
        <textarea className={input} rows={6} value={body} onChange={(e) => setBody(e.target.value)} maxLength={8000} />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">Tautan sumber (https)
        <input className={input} type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">Tanggal kejadian/terbit
        <input className={input} type="date" value={observedOn} onChange={(e) => setObservedOn(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">Lampiran (maks 5; JPEG/PNG/WebP/PDF, 10 MB)
        <input type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, 5))} />
      </label>
      <p className="text-xs text-zinc-500">Gambar dikecilkan dan metadata (termasuk lokasi GPS) dihapus di perangkat Anda. Tautan hanya disimpan; sistem tidak membukanya. Isi teks atau tautan wajib ada.</p>
      {msg && <p role="status" className={`text-sm ${msg.kind === "ok" ? "text-green-700" : "text-red-700"}`}>{msg.text} {msg.login && <Link href="/login" className="underline">Masuk</Link>} {msg.id && <Link href={`/inbox/${msg.id}`} className="underline">Lihat</Link>}</p>}
      <button type="submit" disabled={busy} className="self-start rounded bg-zinc-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900">{busy ? "Mengirim…" : "Kirim"}</button>
    </form>
  );
}
