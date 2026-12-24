import type { Metadata } from "next";
import Link from "next/link";
import { InboxList } from "./inbox-list";

export const metadata: Metadata = { title: "Kotak masuk informasi — RailHub" };

export default function InboxPage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col gap-6 px-4 py-8">
      <header className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Kiriman informasi saya</h1>
          <p className="text-sm text-zinc-500">Kirim kabar, tangkapan layar, atau dokumen perkeretaapian. Admin meninjau sebelum apa pun diterbitkan.</p>
        </div>
        <Link href="/inbox/new" className="rounded bg-zinc-900 px-3 py-2 text-sm font-medium text-white dark:bg-zinc-100 dark:text-zinc-900">Kirim informasi</Link>
      </header>
      <InboxList />
    </main>
  );
}
