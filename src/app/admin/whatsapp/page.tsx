import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/rbac";
import { WaAdmin } from "./wa-admin";

export const metadata = { title: "Data WhatsApp — RailHub Admin" };

export default function Page() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col gap-8 px-6 py-12">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Sensus dari saluran WhatsApp</h1>
        <p className="text-sm text-zinc-500">Tempel teks dari saluran/grup; sistem mengekstrak nomor KA dan nomor lokomotif sebagai kandidat. Tidak ada yang tersimpan sebelum Anda menyetujuinya.</p>
      </header>
      <Suspense fallback={<p className="text-sm text-zinc-500">Memeriksa akses…</p>}><Gate /></Suspense>
    </main>
  );
}
async function Gate() {
  const s = await getSession();
  if (!s) redirect("/login");
  if (s.role !== "admin") return <p role="alert" className="glass px-4 py-3 text-sm text-red-200">Halaman ini khusus Admin.</p>;
  return <WaAdmin />;
}
