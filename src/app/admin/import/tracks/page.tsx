import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/rbac";
import { StationImporter } from "../stations/station-importer";

export const metadata = { title: "Impor jalur — RailHub Admin" };

export default function ImportTracksPage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col gap-8 px-6 py-12">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Impor jalur rel</h1>
        <p className="text-sm text-zinc-500">
          Unggah GeoJSON garis (mis. Overpass Turbo: <code>way[&quot;railway&quot;=&quot;rail&quot;]</code>), maks 4 MB per file — pecah per wilayah bila lebih besar.
          Potongan diimpor apa adanya sebagai &quot;incomplete&quot; dan belum terverifikasi; tidak ada geometri yang digabung atau ditebak.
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
  return <StationImporter endpoint="/api/admin/imports/tracks" noun="potongan jalur" />;
}
