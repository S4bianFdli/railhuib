import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/rbac";
import { GaleriAdmin } from "./galeri-admin";

export const metadata = { title: "Galeri & aturan sarana — RailHub Admin" };

export default function Page() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col gap-8 px-6 py-12">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Galeri & aturan KA → sarana</h1>
        <p className="text-sm text-zinc-500">Moderasi foto (sembunyikan/tolak) dan aturan pencocokan: nama/nomor KA ke seri lokomotif, depo, dan livery.</p>
      </header>
      <Suspense fallback={<p className="text-sm text-zinc-500">Memeriksa akses…</p>}><Gate /></Suspense>
    </main>
  );
}
async function Gate() {
  const s = await getSession();
  if (!s) redirect("/login");
  if (s.role !== "admin" && s.role !== "moderator") return <p role="alert" className="glass px-4 py-3 text-sm text-red-200">Halaman ini khusus Admin dan Moderator.</p>;
  return <GaleriAdmin />;
}
