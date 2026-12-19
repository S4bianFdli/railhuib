import type { Metadata } from "next";
import Link from "next/link";
import { StationMap } from "./station-map";

export const metadata: Metadata = { title: "Peta stasiun — RailHub" };

export default function MapPage() {
  return (
    <main className="flex h-screen w-full flex-col">
      <header className="flex items-center justify-between gap-4 border-b border-zinc-200 px-4 py-2 dark:border-zinc-800">
        <div>
          <h1 className="text-base font-semibold">Peta stasiun</h1>
          <p className="text-xs text-zinc-500">
            Data belum terverifikasi. Stasiun tanpa koordinat belum ditampilkan; garis putus-putus = potongan jalur dari OSM (belum lengkap), tampil mulai zoom sedang.
          </p>
        </div>
        <Link href="/" className="text-sm underline">Beranda</Link>
      </header>
      <StationMap />
    </main>
  );
}
