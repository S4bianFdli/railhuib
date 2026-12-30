import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/rbac";
import { StatusAdmin } from "./status-admin";

export const metadata = { title: "Status KA harian — RailHub Admin" };

export default function Page() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col gap-8 px-6 py-12">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Status KA harian</h1>
        <p className="text-sm text-zinc-500">Catat KA/KLB terlambat, lebih awal, atau dibatalkan pada tanggal tertentu. Peta menggeser/menyembunyikan kereta sesuai status; GAPEKA tidak diubah. Berlaku untuk tanggal layanan (WIB) dan dibersihkan otomatis setelah 3 hari.</p>
      </header>
      <Suspense fallback={<p className="text-sm text-zinc-500">Memeriksa akses…</p>}><Gate /></Suspense>
    </main>
  );
}
async function Gate() {
  const s = await getSession();
  if (!s) redirect("/login");
  if (s.role !== "admin" && s.role !== "moderator") return <p role="alert" className="glass px-4 py-3 text-sm text-red-200">Halaman ini khusus Admin dan Moderator.</p>;
  return <StatusAdmin />;
}
