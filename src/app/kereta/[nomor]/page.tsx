import { Suspense } from "react";
import { notFound } from "next/navigation";
import { SiteNav } from "@/components/site-nav";
import { createClient } from "@/lib/supabase/server";
import { TrainProgress, type Stop } from "./train-progress";

type Row = {
  trip_id: string; train_number: string; train_name: string | null; category: string | null; operating_days: number;
  valid_from: string | null; valid_until: string | null; seq: number; station_public_id: string; station_name: string; station_code: string | null;
  arrival_s: number | null; departure_s: number | null; is_pass: boolean;
};

export const metadata = { title: "Jadwal & posisi kereta — RailHub" };

export default function Page({ params }: PageProps<"/kereta/[nomor]">) {
  return (
    <>
      <SiteNav />
      <main className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-5 pb-20 pt-10">
        <Suspense fallback={<p className="text-sm text-zinc-500">Memuat jadwal…</p>}><Content params={params} /></Suspense>
      </main>
    </>
  );
}

async function Content({ params }: { params: Promise<{ nomor: string }> }) {
  const { nomor } = await params;
  if (!/^[A-Za-z0-9\-\/ ]{1,12}$/.test(nomor)) notFound();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("train_schedule" as never, { p_number: decodeURIComponent(nomor) } as never);
  const rows = (error ? [] : (data as unknown as Row[])) ?? [];
  if (error) return <p role="alert" className="glass px-4 py-3 text-sm text-red-300">Jadwal gagal dimuat.</p>;
  if (rows.length === 0) return <p className="glass px-4 py-6 text-center text-sm text-zinc-400">KA {nomor} tidak ada di GAPEKA aktif.</p>;
  const trips = new Map<string, Row[]>();
  for (const r of rows) trips.set(r.trip_id, [...(trips.get(r.trip_id) ?? []), r]);
  return (
    <>
      {[...trips.values()].map((rs) => {
        const h = rs[0];
        const stops: Stop[] = rs.map((r) => ({ id: r.station_public_id, name: r.station_name, code: r.station_code, arr: r.arrival_s, dep: r.departure_s, pass: r.is_pass }));
        return (
          <section key={h.trip_id} className="flex flex-col gap-3">
            <header className="flex flex-col gap-1">
              <p className="eyebrow">{h.category ?? "Kereta"}</p>
              <h1 className="text-3xl font-semibold tracking-tight">KA {h.train_number} {h.train_name ?? ""}</h1>
              <p className="text-sm text-zinc-400">{stops[0].name} → {stops[stops.length - 1].name} · posisi dihitung dari jadwal GAPEKA, bukan GPS.</p>
            </header>
            <TrainProgress trainNumber={h.train_number} trainName={h.train_name} stops={stops} operatingDays={h.operating_days} validFrom={h.valid_from} validUntil={h.valid_until} />
          </section>
        );
      })}
    </>
  );
}
