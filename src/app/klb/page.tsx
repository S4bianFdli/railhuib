import type { Metadata } from "next";
import Link from "next/link";
import { SiteNav } from "@/components/site-nav";
import { KlbList } from "./klb-list";

export const metadata: Metadata = { title: "KLB — RailHub" };

export default function KlbPage() {
  return (
    <>
      <SiteNav />
      <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col gap-5 px-4 py-6">
        <header className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold tracking-tight">KLB &amp; perjalanan khusus</h1>
            <p className="text-sm text-zinc-400">Informasi kiriman komunitas yang sudah ditinjau moderator. Bukan pengumuman resmi operator.</p>
          </div>
          <Link href="/klb/kirim" className="btn-signal shrink-0 text-sm">Kirim KLB</Link>
        </header>
        <KlbList />
      </main>
    </>
  );
}
