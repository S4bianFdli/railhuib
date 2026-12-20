import type { Metadata } from "next";
import Link from "next/link";
import { DatabaseBrowser } from "./database-browser";

export const metadata: Metadata = { title: "Database sarana — RailHub" };

export default function DatabasePage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-5xl flex-col gap-6 px-6 py-10">
      <header className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Database sarana</h1>
          <p className="text-sm text-zinc-500">
            Lokomotif, kereta, livery, dan formasi rangkaian. Seluruh data berstatus belum terverifikasi sampai ditinjau Admin.
          </p>
        </div>
        <Link href="/" className="text-sm underline">Beranda</Link>
      </header>
      <DatabaseBrowser />
    </main>
  );
}
