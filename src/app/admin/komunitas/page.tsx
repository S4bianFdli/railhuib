import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/rbac";
import { ModAdmin } from "./mod-admin";

export const metadata = { title: "Moderasi komunitas — RailHub Admin" };

export default function Page() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col gap-8 px-6 py-12">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Moderasi komunitas</h1>
        <p className="text-sm text-zinc-500">Laporan terbuka dari anggota. Sembunyikan konten yang melanggar atau tolak laporan. Tindakan tercatat dan hanya Admin yang berwenang (ditegakkan RLS).</p>
      </header>
      <Suspense fallback={<p className="text-sm text-zinc-500">Memeriksa akses…</p>}><Gate /></Suspense>
    </main>
  );
}
async function Gate() {
  const s = await getSession();
  if (!s) redirect("/login");
  if (s.role !== "admin" && s.role !== "moderator") return <p role="alert" className="glass px-4 py-3 text-sm text-red-200">Halaman ini khusus Admin dan Moderator.</p>;
  return <ModAdmin />;
}
