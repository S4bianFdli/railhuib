import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/rbac";
import { SensusAdmin } from "./sensus-admin";

export const metadata = { title: "Sensus — RailHub Admin" };

export default function SensusAdminPage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col gap-6 px-4 py-10">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Antrean Sensus</h1>
        <p className="text-sm text-zinc-500">
          Tinjau pengajuan, terima/tolak/minta perbaikan, atau gabungkan ke entitas yang sudah ada. Menerima pengajuan membuat entitas berstatus
          <em> belum terverifikasi</em>; verifikasi resmi tidak terjadi otomatis.
        </p>
      </header>
      <Suspense fallback={<p className="text-sm text-zinc-500">Memeriksa akses…</p>}>
        <Gate />
      </Suspense>
    </main>
  );
}

async function Gate() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.role !== "admin" && session.role !== "moderator") return <p role="alert" className="text-sm text-red-700">Halaman ini khusus Admin dan Moderator.</p>;
  return <SensusAdmin isAdmin={session.role === "admin"} />;
}
