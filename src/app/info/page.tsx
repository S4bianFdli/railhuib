import type { Metadata } from "next";
import { Suspense } from "react";
import { InfoFeed } from "./info-feed";

export const metadata: Metadata = { title: "Info perkeretaapian — RailHub", description: "Informasi yang telah ditinjau Admin RailHub, lengkap dengan dasar dan sumbernya." };

export default function InfoPage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col gap-6 px-4 py-8">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Info perkeretaapian</h1>
        <p className="text-sm text-zinc-500">Setiap info menyebut dasarnya: sumber resmi, diperiksa Admin, atau laporan komunitas yang belum diverifikasi resmi. Info dapat dikoreksi atau ditarik; riwayat koreksi ditampilkan.</p>
      </header>
      <Suspense fallback={<p className="text-sm text-zinc-500">Memuat…</p>}>
        <InfoFeed />
      </Suspense>
    </main>
  );
}
