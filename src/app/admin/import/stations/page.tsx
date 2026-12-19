import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/rbac";
import { StationImporter } from "./station-importer";

export const metadata = { title: "Impor stasiun — RailHub Admin" };

export default function ImportStationsPage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col gap-8 px-6 py-12">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Impor stasiun</h1>
        <p className="text-sm text-zinc-500">
          Unggah GeoJSON (mis. ekspor Overpass Turbo) atau CSV. Selalu jalankan pratinjau dulu;
          data baru hanya disisipkan setelah Anda mengonfirmasi.
        </p>
      </header>
      {/* Pembacaan sesi memakai cookies sehingga harus berada di dalam Suspense (cacheComponents). */}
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
  return <StationImporter />;
}
