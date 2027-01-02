"use client";
import { useCallback, useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";

type R = { report_id: string; target_type: "post" | "comment" | "chat"; target_id: string; reason: string; reported_at: string; target_body: string | null; target_status: string | null; author_name: string; snapshot: string | null };

export function ModAdmin() {
  const [sb] = useState(() => createClient() as unknown as SupabaseClient);
  const [rows, setRows] = useState<R[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => { const { data } = await sb.rpc("admin_community_reports_v2"); setRows((data as R[] | null) ?? []); }, [sb]);
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);

  async function act(r: R, hide: boolean) {
    const { data: u } = await sb.auth.getUser();
    if (hide) {
      const { error } = r.target_type === "chat"
        ? await sb.from("chat_messages").delete().eq("id", r.target_id)
        : await sb.from(r.target_type === "post" ? "community_posts" : "community_comments").update({ status: "hidden" }).eq("id", r.target_id);
      if (error) return setMsg(r.target_type === "chat" ? "Gagal menghapus pesan." : "Gagal menyembunyikan.");
    }
    const { error } = await sb.from("community_reports").update({ status: hide ? "resolved" : "dismissed", handled_by: u.user?.id, handled_at: new Date().toISOString() }).eq("id", r.report_id);
    setMsg(error ? "Gagal memperbarui laporan." : hide ? "Konten disembunyikan, laporan selesai." : "Laporan ditolak.");
    void load();
  }

  return (
    <>
      {msg && <p role="status" className="text-sm text-amber-300">{msg}</p>}
      {rows.length === 0 && <p className="text-sm text-zinc-500">Tidak ada laporan terbuka.</p>}
      <ul className="flex flex-col gap-3">
        {rows.map((r) => (
          <li key={r.report_id} className="glass flex flex-col gap-2 p-4 text-sm">
            <p className="text-xs text-zinc-500">{r.target_type === "post" ? "Kiriman" : r.target_type === "chat" ? "Pesan chat" : "Komentar"} oleh {r.author_name} · status {r.target_status ?? "?"} · dilaporkan {new Date(r.reported_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })}</p>
            <p className="whitespace-pre-wrap">{r.target_body ?? r.snapshot ?? "(konten tidak ditemukan)"}</p>
            <p className="text-xs text-amber-300">Alasan: {r.reason}</p>
            <div className="flex gap-3"><button className="btn-signal" onClick={() => void act(r, true)}>{r.target_type === "chat" ? "Hapus pesan" : "Sembunyikan"}</button><button className="btn-ghost" onClick={() => void act(r, false)}>Tolak laporan</button></div>
          </li>
        ))}
      </ul>
    </>
  );
}
