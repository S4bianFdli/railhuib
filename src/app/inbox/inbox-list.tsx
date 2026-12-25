"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { CATEGORY_LABEL, INBOX_STATUS_LABEL, type InboxCategory } from "@/lib/inbox/schemas";

type Row = { id: string; public_id: string; category: InboxCategory; title: string; status: string; created_at: string };

type Note = { id: string; kind: string; item_id: string | null; title: string; body: string | null; read_at: string | null; created_at: string };

function Notifications() {
  const [notes, setNotes] = useState<Note[]>([]);
  const [unread, setUnread] = useState(0);
  const load = useCallback(async () => {
    const res = await fetch("/api/notifications");
    if (!res.ok) return;
    const j = await res.json();
    setNotes(j.data); setUnread(j.unread);
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);
  if (notes.length === 0) return null;
  return (
    <details className="rounded border border-zinc-200 p-3 text-sm dark:border-zinc-800" open={unread > 0}>
      <summary className="cursor-pointer font-medium">Pemberitahuan{unread > 0 ? ` (${unread} baru)` : ""}</summary>
      <ul className="mt-2 flex flex-col gap-2">
        {notes.slice(0, 10).map((n) => (
          <li key={n.id} className={n.read_at ? "text-zinc-500" : ""}>
            {n.item_id ? <Link className="underline" href={`/inbox/${n.item_id}`}>{n.title}</Link> : n.title}
            {n.body && <span className="block text-xs">{n.body}</span>}
          </li>
        ))}
      </ul>
      {unread > 0 && <button className="mt-2 rounded border px-2 py-1 text-xs" onClick={async () => { await fetch("/api/notifications/read", { method: "POST" }); await load(); }}>Tandai sudah dibaca</button>}
    </details>
  );
}

export function InboxList() {
  const [rows, setRows] = useState<Row[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (before?: string) => {
    const p = new URLSearchParams({ limit: "20" });
    if (before) p.set("before", before);
    const res = await fetch(`/api/inbox/items?${p}`);
    const j = await res.json().catch(() => ({}));
    setLoading(false);
    if (!res.ok) { setErr(res.status === 401 ? "Masuk dulu untuk melihat kiriman Anda." : (j.error ?? "Gagal memuat.")); return; }
    setErr(null);
    setRows((r) => (before ? [...r, ...j.data] : j.data));
    setNext(j.next);
  }, []);
  // Pengambilan data awal: setState terjadi setelah await.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);

  if (loading) return <p className="text-sm text-zinc-500">Memuat…</p>;
  return (
    <div className="flex flex-col gap-3">
      <Notifications />
      {err && <p role="alert" className="text-sm text-red-700">{err} {err.startsWith("Masuk") && <Link href="/login" className="underline">Masuk</Link>}</p>}
      {!err && rows.length === 0 && <p className="text-sm text-zinc-500">Belum ada kiriman.</p>}
      <ul className="flex flex-col gap-2">
        {rows.map((r) => (
          <li key={r.id}>
            <Link href={`/inbox/${r.id}`} className="flex flex-col gap-1 rounded border border-zinc-200 p-3 text-sm dark:border-zinc-800">
              <span className="font-medium">{r.title}</span>
              <span className="text-xs text-zinc-500">{r.public_id} · {CATEGORY_LABEL[r.category]} · {INBOX_STATUS_LABEL[r.status] ?? r.status} · {new Date(r.created_at).toLocaleDateString("id-ID")}</span>
            </Link>
          </li>
        ))}
      </ul>
      {next && <button className="self-start rounded border px-3 py-1.5 text-sm" onClick={() => void load(next)}>Muat lebih banyak</button>}
    </div>
  );
}
