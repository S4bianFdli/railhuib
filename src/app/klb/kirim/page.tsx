import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/rbac";
import { KirimForm } from "./kirim-form";

export const metadata: Metadata = { title: "Kirim KLB — RailHub" };

export default function Page() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-5 px-4 py-6">
      <header className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Kirim KLB</h1>
          <p className="text-sm text-zinc-400">Tempel pesan KLB apa adanya. Sistem membacanya jadi draf; moderator meninjau sebelum tampil.</p>
        </div>
        <Link href="/klb" className="text-sm underline">KLB</Link>
      </header>
      <Suspense fallback={<p className="text-sm text-zinc-400">Memeriksa akses…</p>}><Gate /></Suspense>
    </main>
  );
}
async function Gate() {
  const s = await getSession();
  if (!s) redirect("/login");
  if (s.role === "user") return <p role="alert" className="glass px-4 py-3 text-sm">Pengiriman KLB khusus Kontributor, Moderator, dan Admin.</p>;
  return <KirimForm />;
}
