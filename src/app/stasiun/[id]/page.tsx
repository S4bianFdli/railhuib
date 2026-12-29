import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { SiteNav } from "@/components/site-nav";
import { createClient } from "@/lib/supabase/server";

type Row = {
  train_number: string; train_name: string | null; category: string | null; arrival_s: number | null; departure_s: number | null;
  is_pass: boolean; origin: string | null; destination: string | null; operating_days: number; valid_from: string | null; valid_until: string | null;
};
const DOW = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];
const hm = (s: number | null) => (s === null ? "—" : `${String(Math.floor((s % 86400) / 3600)).padStart(2, "0")}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}${s >= 86400 ? "+1" : ""}`);
const days = (m: number) => (m === 127 ? "Setiap hari" : DOW.filter((_, i) => m & (1 << i)).join(", "));

export const metadata = { title: "Jadwal stasiun — RailHub" };

export default function Page({ params }: PageProps<"/stasiun/[id]">) {
  return (
    <>
      <SiteNav />
      <main className="mx-auto flex w-full max-w-4xl flex-col gap-5 px-5 pb-20 pt-10">
        <Suspense fallback={<p className="text-sm text-zinc-500">Memuat jadwal…</p>}><Content params={params} /></Suspense>
      </main>
    </>
  );
}

async function Content({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^STA-\d+$/.test(id)) notFound();
  const supabase = await createClient();
  const { data: st } = await supabase.from("railway_stations").select("public_id, name, code, province").eq("public_id", id).maybeSingle();
  if (!st) notFound();
  const { data, error } = await supabase.rpc("station_schedule" as never, { p_station: id } as never);
  const rows = (error ? [] : (data as unknown as Row[])) ?? [];
  return (
    <>
      <header className="flex flex-col gap-1">
        <p className="eyebrow">Jadwal stasiun</p>
        <h1 className="text-3xl font-semibold tracking-tight">{st.name}{st.code ? ` (${st.code})` : ""}</h1>
        <p className="text-sm text-zinc-400">{st.province ?? ""} · menurut GAPEKA aktif (jadwal, bukan posisi GPS). “Lewat” = kereta melintas langsung tanpa berhenti.</p>
      </header>
      {error && <p role="alert" className="glass px-4 py-3 text-sm text-red-300">Jadwal gagal dimuat.</p>}
      {!error && rows.length === 0 && <p className="glass px-4 py-6 text-center text-sm text-zinc-400">Tidak ada kereta di GAPEKA aktif yang melewati stasiun ini.</p>}
      {rows.length > 0 && (
        <div className="glass overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wider text-zinc-400"><tr><th className="p-3">Tiba</th><th className="p-3">Berangkat</th><th className="p-3">KA</th><th className="p-3">Relasi</th><th className="p-3">Hari</th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`${r.train_number}-${i}`} className="border-t border-white/5">
                  <td className="p-3 font-mono">{r.is_pass ? "Lewat" : hm(r.arrival_s)}</td>
                  <td className="p-3 font-mono">{r.is_pass ? hm(r.departure_s ?? r.arrival_s) : hm(r.departure_s)}</td>
                  <td className="p-3"><Link href={`/kereta/${encodeURIComponent(r.train_number)}`} className="hover:underline"><strong>{r.train_number}</strong></Link> <span className="text-zinc-400">{r.train_name ?? ""}</span></td>
                  <td className="p-3 text-zinc-300">{r.origin} → {r.destination}</td>
                  <td className="p-3 text-zinc-400">{days(r.operating_days)}{r.valid_from ? ` · ${r.valid_from}${r.valid_until && r.valid_until !== r.valid_from ? ` s.d ${r.valid_until}` : ""}` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
