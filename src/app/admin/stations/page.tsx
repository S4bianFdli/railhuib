import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/rbac";
import { StationEditor } from "./station-editor";

export const metadata = { title: "Editor stasiun — RailHub Admin" };

export default function StationsAdminPage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-6xl flex-col gap-6 px-6 py-8">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Editor stasiun</h1>
        <p className="text-sm text-zinc-500">
          Lengkapi koordinat dengan mengeklik peta atau menerapkan kandidat. Setiap perubahan tercatat di riwayat.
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
  return <StationEditor />;
}
