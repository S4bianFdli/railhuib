import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/rbac";
import { ConnectivityAdmin } from "./connectivity-admin";

export const metadata = { title: "Konektivitas rute — RailHub Admin" };

export default function ConnectivityPage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col gap-8 px-6 py-12">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Review konektivitas jalur</h1>
        <p className="text-sm text-zinc-500">
          Segmen tidak pernah disambung karena berdekatan. Pasangan ujung segmen yang berjarak ≤ 15 m hanya dicatat sebagai kandidat; hanya
          tautan yang Anda <strong>konfirmasi</strong> (dengan alasan) yang masuk graf Route Engine. Rute yang tak dapat diverifikasi tampil sebagai
          <strong> Unresolved Route</strong>, bukan garis lurus.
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
    return <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-300">Halaman ini khusus Admin.</p>;
  }
  return <ConnectivityAdmin />;
}
