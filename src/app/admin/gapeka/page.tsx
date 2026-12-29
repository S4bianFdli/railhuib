import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/rbac";
import { GapekaAdmin } from "./gapeka-admin";

export const metadata = { title: "GAPEKA — RailHub Admin" };

export default function GapekaAdminPage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col gap-8 px-6 py-12">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Dataset GAPEKA</h1>
        <p className="text-sm text-zinc-500">
          Unggah dokumen <code>railhub-gapeka/1</code> (maks 30 MB; dikirim bertahap otomatis). Hasilnya selalu versi <em>draft</em> yang divalidasi; hanya versi bebas galat yang dapat
          diaktifkan, dan aktivasi menukar seluruh dataset sekaligus. Ini data jadwal, bukan posisi GPS.
        </p>
      </header>
      <Suspense fallback={<p className="text-sm text-zinc-500">Memeriksa akses…</p>}>
        <AdminGate />
      </Suspense>
    </main>
  );
}

async function AdminGate() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.role !== "admin") {
    return (
      <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-300">
        Halaman ini khusus Admin.
      </p>
    );
  }
  return <GapekaAdmin />;
}
