"use client";
import { useCallback, useEffect, useState } from "react";
import { VerifiedBadge } from "@/components/verified-badge";

type U = { id: string; email: string | null; username: string | null; display_name: string | null; title: string | null; verified: boolean; role: string | null; banned?: boolean; created_at: string; last_sign_in_at: string | null };
const fmt = (s: string | null) => (s ? new Date(s).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta" }) : "—");

export function UsersAdmin({ selfId }: { selfId: string }) {
  const [users, setUsers] = useState<U[]>([]);
  const [q, setQ] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async (query: string) => {
    const r = await fetch(`/api/admin/users/list?q=${encodeURIComponent(query)}`, { cache: "no-store" });
    if (!r.ok) return setMsg({ ok: false, text: "Daftar pengguna gagal dimuat." });
    setUsers(((await r.json()) as { data: U[] | null }).data ?? []);
  }, []);
  useEffect(() => { const t = setTimeout(() => void load(q), 250); return () => clearTimeout(t); }, [q, load]);

  async function badge(u: U, title: string | null, verified: boolean) {
    setBusy(u.id);
    const r = await fetch(`/api/admin/users/${u.id}/badge`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ title, verified }) });
    setBusy(null);
    setMsg(r.ok ? { ok: true, text: "Disimpan." } : { ok: false, text: ((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? "Gagal menyimpan." });
    void load(q);
  }
  async function ban(u: U, banned: boolean) {
    const reason = banned ? prompt("Alasan ban (opsional):") : "";
    if (reason === null) return;
    if (banned && !confirm(`Ban ${u.display_name || u.username || u.email}? Akun tidak bisa masuk dan tidak bisa menulis.`)) return;
    setBusy(u.id);
    const r = await fetch(`/api/admin/users/${u.id}/ban`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ banned, reason: reason || undefined }) });
    setBusy(null);
    setMsg(r.ok ? { ok: true, text: banned ? "Pengguna di-ban." : "Ban dicabut." } : { ok: false, text: ((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? "Gagal." });
    void load(q);
  }
  async function role(u: U, next: string) {
    if (u.id === selfId && next !== "admin" && !confirm("Anda menurunkan role akun Anda sendiri. Lanjutkan?")) return;
    setBusy(u.id);
    const r = await fetch(`/api/admin/users/${u.id}/role`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ role: next }) });
    setBusy(null);
    setMsg(r.ok ? { ok: true, text: "Role diubah." } : { ok: false, text: ((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? "Gagal mengubah role." });
    void load(q);
  }

  return (
    <>
      <input className="input-glass" placeholder="Cari email, username, atau nama…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Cari pengguna" />
      {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-green-300" : "text-red-300"}`}>{msg.text}</p>}
      <ul className="flex flex-col gap-3">
        {users.map((u) => <Row key={u.id} u={u} busy={busy === u.id} onBadge={badge} onRole={role} onBan={ban} />)}
        {users.length === 0 && <li className="text-sm text-zinc-500">Tidak ada pengguna.</li>}
      </ul>
    </>
  );
}

function Row({ u, busy, onBadge, onRole, onBan }: { u: U; busy: boolean; onBadge: (u: U, t: string | null, v: boolean) => void; onRole: (u: U, r: string) => void; onBan: (u: U, b: boolean) => void }) {
  const [title, setTitle] = useState(u.title ?? "");
  return (
    <li className="glass flex flex-col gap-2 px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span><strong>{u.display_name || u.username || "(tanpa nama)"}</strong> <VerifiedBadge verified={u.verified} title={u.title} /></span>
        <span className="text-xs text-zinc-500">{u.email} · daftar {fmt(u.created_at)} · login terakhir {fmt(u.last_sign_in_at)}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select className="input-glass w-auto" value={u.role ?? "user"} disabled={busy} onChange={(e) => onRole(u, e.target.value)} aria-label="Role">
          <option value="user">user</option><option value="contributor">contributor</option><option value="moderator">moderator</option><option value="admin">admin</option>
        </select>
        <input className="input-glass w-48" value={title} maxLength={40} placeholder="Gelar (mis. Railfans Jogja)" onChange={(e) => setTitle(e.target.value)} aria-label="Gelar" />
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={u.verified} disabled={busy} onChange={(e) => onBadge(u, title.trim() || null, e.target.checked)} /> Centang biru</label>
        <button type="button" className="btn-ghost" disabled={busy} onClick={() => onBadge(u, title.trim() || null, u.verified)}>Simpan gelar</button>
        {u.role !== "admin" && <button type="button" className="btn-ghost text-red-300" disabled={busy} onClick={() => onBan(u, !u.banned)}>{u.banned ? "Cabut ban" : "Ban"}</button>}
        {u.banned && <span className="rounded bg-red-900/70 px-2 py-0.5 text-xs">DI-BAN</span>}
      </div>
    </li>
  );
}
