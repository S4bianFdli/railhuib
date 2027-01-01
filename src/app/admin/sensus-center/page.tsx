import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/rbac";
import { SensusCenter } from "./sensus-center";

export const metadata = { title: "Command Center Sensus — RailHub Admin" };

export default function Page() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col gap-5 px-4 py-8">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Command Center Sensus</h1>
        <p className="text-sm text-zinc-400">Antrean laporan, tinjauan massal, dan kesehatan pemrosesan. Menerima laporan bukan verifikasi resmi.</p>
      </header>
      <Suspense fallback={<p className="text-sm text-zinc-400">Memeriksa akses…</p>}><Gate /></Suspense>
    </main>
  );
}
async function Gate() {
  const s = await getSession();
  if (!s) redirect("/login");
  if (s.role !== "admin" && s.role !== "moderator") return <p role="alert" className="glass px-4 py-3 text-sm text-red-200">Halaman ini khusus Admin dan Moderator.</p>;
  return <SensusCenter />;
}
