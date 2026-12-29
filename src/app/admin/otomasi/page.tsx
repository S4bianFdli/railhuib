import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/rbac";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Status otomasi — RailHub Admin" };

type Job = { name: string; schedule: string; active: boolean; last_run: string | null; last_status: string | null; failed_1d: number };
type Check = { id: number; checked_at: string; http_status: number | null; active_gapeka: boolean; running_trips: number | null; cron_failed_1d: number; cron_stale: boolean; ok: boolean };

const fmt = (s: string | null) => (s ? new Date(s).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }) + " WIB" : "—");

export default function Page() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col gap-8 px-6 py-12">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Status otomasi 24 jam</h1>
        <p className="text-sm text-zinc-500">Tugas terjadwal berjalan di database (pg_cron) tanpa perlu Admin online. Aktivasi GAPEKA dan persetujuan data tetap manual.</p>
      </header>
      <Suspense fallback={<p className="text-sm text-zinc-500">Memuat…</p>}><Body /></Suspense>
    </main>
  );
}

async function Body() {
  const s = await getSession();
  if (!s) redirect("/login");
  if (s.role !== "admin") return <p role="alert" className="glass px-4 py-3 text-sm text-red-200">Halaman ini khusus Admin.</p>;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("automation_status" as never);
  if (error || !data) return <p role="alert" className="glass px-4 py-3 text-sm text-red-200">Status belum dapat dimuat.</p>;
  const { jobs, checks } = data as { jobs: Job[]; checks: Check[] };
  const last = checks[0];
  return (
    <>
      <section className="glass flex flex-col gap-1 px-4 py-3">
        <p className="eyebrow">Pemeriksaan terakhir</p>
        <p className="text-sm">{last ? `${fmt(last.checked_at)} — ${last.ok ? "SEHAT" : "PERLU PERHATIAN"}` : "Belum ada pemeriksaan (jalan tiap 10 menit)."}</p>
        {last && <p className="text-xs text-zinc-500">Perjalanan berjalan sekarang: {last.running_trips ?? "—"} · GAPEKA aktif: {last.active_gapeka ? "ya" : "TIDAK"} · cron gagal 24 jam: {last.cron_failed_1d}</p>}
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">Tugas terjadwal</h2>
        <ul className="flex flex-col gap-2">
          {jobs.map((j) => (
            <li key={j.name} className="glass px-4 py-3 text-sm">
              <span className="font-medium">{j.name}</span> <span className="text-zinc-500">({j.schedule}{j.active ? "" : ", nonaktif"})</span>
              <div className="text-xs text-zinc-500">Terakhir: {fmt(j.last_run)} · status: {j.last_status ?? "—"} · gagal 24 jam: {j.failed_1d}</div>
            </li>
          ))}
        </ul>
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">Riwayat pemeriksaan</h2>
        <div className="glass overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead><tr className="text-zinc-500"><th className="p-2">Waktu</th><th>HTTP</th><th>GAPEKA</th><th>Berjalan</th><th>Cron gagal</th><th>Hasil</th></tr></thead>
            <tbody>{checks.map((c) => (
              <tr key={c.id} className="border-t border-white/10"><td className="p-2">{fmt(c.checked_at)}</td><td>{c.http_status ?? "…"}</td><td>{c.active_gapeka ? "aktif" : "tidak"}</td><td>{c.running_trips ?? "—"}</td><td>{c.cron_failed_1d}{c.cron_stale ? " (macet)" : ""}</td><td>{c.ok ? "ok" : "periksa"}</td></tr>
            ))}</tbody>
          </table>
        </div>
      </section>
    </>
  );
}
