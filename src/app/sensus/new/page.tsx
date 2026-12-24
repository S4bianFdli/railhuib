import type { Metadata } from "next";
import Link from "next/link";
import { SensusWizard } from "./wizard";

export const metadata: Metadata = { title: "Ajukan data Sensus — RailHub" };

export default function NewSensusPage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-6 px-4 py-8">
      <header className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Ajukan data Sensus</h1>
          <p className="text-sm text-zinc-500">
            Isi hanya yang Anda ketahui dan bisa disebut sumbernya. Kolom yang tidak diketahui kosongkan atau tandai
            &quot;belum diketahui&quot;. Pengajuan ditinjau Admin sebelum tampil.
          </p>
        </div>
        <Link href="/database" className="text-sm underline">Database</Link>
      </header>
      <SensusWizard />
    </main>
  );
}
