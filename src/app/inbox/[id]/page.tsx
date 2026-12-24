import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ItemDetail } from "./detail";

export const metadata: Metadata = { title: "Kiriman — RailHub" };

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ItemDetail id={id} />;
}

export default function InboxItemPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-6 px-4 py-8">
      <Link href="/inbox" className="text-sm underline">← Kiriman saya</Link>
      <Suspense fallback={<p className="text-sm text-zinc-500">Memuat…</p>}>
        <Body params={params} />
      </Suspense>
    </main>
  );
}
