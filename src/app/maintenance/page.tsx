import { Suspense } from "react";

export const metadata = { title: "Sedang maintenance — RailHub" };

async function Msg({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const { m } = await searchParams;
  return <p className="text-sm text-zinc-400">{m ? m.slice(0, 300) : "Kami sedang memperbarui sistem. Silakan kembali beberapa saat lagi."}</p>;
}

export default function Page({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-3 px-4 sm:px-6 text-center">
      <p className="eyebrow">RailHub</p>
      <h1 className="text-2xl font-semibold">Sedang dalam pemeliharaan</h1>
      <Suspense fallback={null}><Msg searchParams={searchParams} /></Suspense>
    </main>
  );
}
