"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { VerifiedBadge } from "@/components/verified-badge";

type Post = { id: string; author_name: string; author_title: string | null; author_verified: boolean; author_role: string | null; body: string; train_number: string | null; created_at: string; likes: number; rails: number; comments: number; my_reaction: string | null; mine: boolean };
type Cm = { id: string; author_name: string; author_title: string | null; author_verified: boolean; author_role: string | null; body: string; created_at: string; mine: boolean };
const ago = (s: string) => { const m = Math.floor((Date.now() - Date.parse(s)) / 60000); return m < 1 ? "baru saja" : m < 60 ? `${m} mnt lalu` : m < 1440 ? `${Math.floor(m / 60)} jam lalu` : `${Math.floor(m / 1440)} hari lalu`; };

export function Feed() {
  const [sb] = useState(() => createClient() as unknown as SupabaseClient);
  const [posts, setPosts] = useState<Post[]>([]);
  const [signedIn, setSignedIn] = useState(false);
  const [body, setBody] = useState("");
  const [train, setTrain] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data } = await sb.rpc("community_feed_v2", { p_limit: 30 });
    setPosts((data as Post[] | null) ?? []);
  }, [sb]);
  useEffect(() => {
    const t = setTimeout(() => { void load(); sb.auth.getUser().then(({ data }) => setSignedIn(!!data.user)); }, 0);
    return () => clearTimeout(t);
  }, [sb, load]);

  async function post(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMsg(null);
    const { error } = await sb.from("community_posts").insert({ body: body.trim(), train_number: train.trim() || null });
    setBusy(false);
    if (error) return setMsg(error.message.includes("Terlalu banyak") ? error.message : "Gagal mengirim.");
    setBody(""); setTrain(""); void load();
  }
  async function react(p: Post, kind: "like" | "rail") {
    if (!signedIn) return setMsg("Masuk dulu untuk bereaksi.");
    if (p.my_reaction === kind) await sb.from("community_reactions").delete().eq("post_id", p.id);
    else if (p.my_reaction) await sb.from("community_reactions").update({ kind }).eq("post_id", p.id);
    else await sb.from("community_reactions").insert({ post_id: p.id, kind });
    void load();
  }
  async function report(type: "post" | "comment", id: string) {
    if (!signedIn) return setMsg("Masuk dulu untuk melapor.");
    const reason = prompt("Alasan pelaporan (3–300 karakter):");
    if (!reason || reason.trim().length < 3) return;
    const { error } = await sb.from("community_reports").insert({ target_type: type, target_id: id, reason: reason.trim().slice(0, 300) });
    setMsg(error ? (error.code === "23505" ? "Anda sudah melaporkan ini." : "Gagal melapor.") : "Laporan terkirim ke moderator. Terima kasih.");
  }
  async function remove(id: string) {
    if (!confirm("Hapus kiriman ini?")) return;
    await sb.from("community_posts").update({ status: "removed" }).eq("id", id);
    void load();
  }

  return (
    <>
      {signedIn ? (
        <form onSubmit={post} className="glass flex flex-col gap-2 p-4">
          <textarea className="input-glass" rows={3} maxLength={1000} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Bagikan kabar atau pertanyaan railfans…" required />
          <div className="flex flex-wrap items-center gap-2">
            <input className="input-glass w-40" value={train} onChange={(e) => setTrain(e.target.value)} placeholder="No. KA (opsional)" maxLength={12} />
            <button className="btn-signal" disabled={busy || !body.trim()}>Kirim</button>
          </div>
        </form>
      ) : <p className="glass px-4 py-3 text-sm text-zinc-300"><a href="/login" className="text-signal underline">Masuk / daftar</a> untuk memposting, berkomentar, dan bereaksi.</p>}
      {msg && <p role="status" className="text-sm text-amber-300">{msg}</p>}
      <ul className="flex flex-col gap-3">
        {posts.length === 0 && <li className="glass px-4 py-6 text-center text-sm text-zinc-400">Belum ada kiriman. Jadilah yang pertama.</li>}
        {posts.map((p) => (
          <li key={p.id} className="glass flex flex-col gap-2 p-4">
            <div className="text-sm"><strong>{p.author_name}</strong> <VerifiedBadge verified={p.author_verified} title={p.author_title} role={p.author_role} /> <span className="text-xs text-zinc-500">· {ago(p.created_at)}</span></div>
            <p className="whitespace-pre-wrap text-sm">{p.body}</p>
            {p.train_number && <Link href={`/kereta/${encodeURIComponent(p.train_number)}`} className="text-xs text-signal underline">KA {p.train_number}</Link>}
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <button type="button" onClick={() => void react(p, "like")} className={p.my_reaction === "like" ? "text-signal" : "text-zinc-400"}>👍 {p.likes}</button>
              <button type="button" onClick={() => void react(p, "rail")} className={p.my_reaction === "rail" ? "text-signal" : "text-zinc-400"}>🚆 {p.rails}</button>
              <button type="button" onClick={() => void report("post", p.id)} className="text-zinc-500 underline">Laporkan</button>
              {p.mine && <button type="button" onClick={() => void remove(p.id)} className="text-red-300 underline">Hapus</button>}
            </div>
            <Comments sb={sb} postId={p.id} count={p.comments} signedIn={signedIn} onChange={load} onReport={(id) => void report("comment", id)} />
          </li>
        ))}
      </ul>
    </>
  );
}

function Comments({ sb, postId, count, signedIn, onChange, onReport }: { sb: SupabaseClient; postId: string; count: number; signedIn: boolean; onChange: () => void; onReport: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<Cm[]>([]);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => { const { data } = await sb.rpc("community_comment_list_v2", { p_post: postId }); setList((data as Cm[] | null) ?? []); }, [sb, postId]);
  async function send(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    const { error } = await sb.from("community_comments").insert({ post_id: postId, body: text.trim() });
    if (error) return setErr(error.message.includes("Terlalu banyak") ? error.message : "Gagal mengirim komentar.");
    setText(""); void load(); onChange();
  }
  return (
    <div className="text-sm">
      <button type="button" className="text-xs text-zinc-400 underline" onClick={() => { const n = !open; setOpen(n); if (n) void load(); }}>{open ? "Tutup komentar" : `💬 ${count} komentar`}</button>
      {open && (
        <div className="mt-2 flex flex-col gap-2">
          {list.map((c) => (
            <div key={c.id} className="rounded-lg border border-white/10 px-3 py-2">
              <span className="text-xs"><strong>{c.author_name}</strong> <VerifiedBadge verified={c.author_verified} title={c.author_title} role={c.author_role} /> <span className="text-zinc-500">· {ago(c.created_at)}</span></span>
              <p className="whitespace-pre-wrap">{c.body}</p>
              <button type="button" className="text-[11px] text-zinc-500 underline" onClick={() => onReport(c.id)}>Laporkan</button>
            </div>
          ))}
          {signedIn && (
            <form onSubmit={send} className="flex gap-2">
              <input className="input-glass flex-1" maxLength={500} value={text} onChange={(e) => setText(e.target.value)} placeholder="Tulis komentar…" required />
              <button className="btn-ghost" disabled={!text.trim()}>Kirim</button>
            </form>
          )}
          {err && <p className="text-xs text-red-300">{err}</p>}
        </div>
      )}
    </div>
  );
}
