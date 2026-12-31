import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/rbac";
import { KlbReview } from "./klb-review";

export const metadata = { title: "Tinjau KLB komunitas — RailHub Admin" };

export default function Page() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col gap-6 px-4 py-8">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Tinjau KLB komunitas</h1>
        <p className="text-sm text-zinc-400">Periksa tanggal jalan dan stasiun yang tidak dikenali sebelum menerbitkan. KLB terbit berlabel info komunitas, bukan resmi.</p>
      </header>
      <Suspense fallback={<p className="text-sm text-zinc-400">Memeriksa akses…</p>}><Gate /></Suspense>
    </main>
  );
}
async function Gate() {
  const s = await getSession();
  if (!s) redirect("/login");
  if (s.role !== "admin" && s.role !== "moderator") return <p role="alert" className="glass px-4 py-3 text-sm text-red-200">Halaman ini khusus Admin dan Moderator.</p>;
  return <KlbReview />;
}
