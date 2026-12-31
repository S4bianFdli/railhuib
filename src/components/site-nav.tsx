import { Suspense } from "react";
import Link from "next/link";
import { getSession } from "@/lib/auth/rbac";
import { Logo } from "./logo";

const links = [
  { href: "/map", label: "Peta" },
  { href: "/kereta", label: "Jadwal KA" },
  { href: "/database", label: "Database" },
  { href: "/sensus", label: "Sensus" },
  { href: "/klb", label: "KLB" },
  { href: "/galeri", label: "Galeri" },
  { href: "/komunitas", label: "Komunitas" },
  { href: "/info", label: "Info" },
];

async function Account() {
  const session = await getSession();
  return session
    ? <Link href="/inbox" className="btn-ghost text-sm">Akun saya</Link>
    : <a href="/login" className="btn-signal text-sm">Masuk</a>;
}

/** Bilah navigasi kaca untuk halaman pengguna. Tautan admin sengaja tidak ada di sini. */
export function SiteNav() {
  return (
    <header className="glass glass-strong sticky top-3 z-30 mx-auto mt-3 flex w-[min(96%,64rem)] flex-wrap items-center justify-between gap-2 px-4 py-2.5">
      <Link href="/" aria-label="Beranda RailHub"><Logo /></Link>
      <nav aria-label="Utama" className="order-3 flex w-full gap-1 overflow-x-auto text-sm sm:order-none sm:w-auto">
        {links.map((l) => <Link key={l.href} href={l.href} className="rounded-lg px-3 py-1.5 text-zinc-300 hover:bg-white/5 hover:text-white">{l.label}</Link>)}
      </nav>
      <Suspense fallback={<span className="w-16" />}><Account /></Suspense>
    </header>
  );
}
