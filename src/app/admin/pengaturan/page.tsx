import { Suspense } from "react";
import { redirect } from "next/navigation";
import { SiteNav } from "@/components/site-nav";
import { getSession } from "@/lib/auth/rbac";
import { MaintenanceAdmin } from "./maintenance-admin";

export const metadata = { title: "Pengaturan situs — RailHub" };

async function Gate() {
  const s = await getSession();
  if (!s) redirect("/login");
  if (s.role !== "admin") return <p role="alert" className="glass px-4 py-3 text-sm text-red-200">Halaman ini khusus Admin.</p>;
  return <MaintenanceAdmin />;
}

export default function Page() {
  return (
    <>
      <SiteNav />
      <main className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-5 pb-20 pt-10">
        <h1 className="text-2xl font-semibold tracking-tight">Pengaturan situs</h1>
        <Suspense fallback={<p className="text-sm text-zinc-500">Memeriksa akses…</p>}><Gate /></Suspense>
      </main>
    </>
  );
}
