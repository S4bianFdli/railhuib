import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/rbac";
import { RoutesAdmin } from "./routes-admin";

export const metadata = { title: "Review rute — RailHub Admin" };

export default function RoutesAdminPage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-5xl flex-col gap-8 px-6 py-12">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Review rute GAPEKA</h1>
        <p className="text-sm text-zinc-500">
          Mencocokkan tiap pasangan stasiun berurutan pada jadwal dengan jalur rel yang ada di database. Rute tanpa jalur terverifikasi
          <strong> tidak pernah</strong> digantikan garis lurus; ia tetap berstatus belum cocok dan tidak ditampilkan sebagai rute benar di peta.
          Ini simulasi berbasis jadwal, bukan posisi GPS.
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
  return <RoutesAdmin />;
}
