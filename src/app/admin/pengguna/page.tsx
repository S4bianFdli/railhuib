import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/rbac";
import { UsersAdmin } from "./users-admin";

export const metadata = { title: "Pengguna — RailHub Admin" };

export default function Page() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col gap-8 px-6 py-12">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Pengguna</h1>
        <p className="text-sm text-zinc-500">Lihat pengguna, ubah role (user/contributor/admin), beri gelar dan centang biru. Semua perubahan dicatat di audit log. Email hanya terlihat Admin.</p>
      </header>
      <Suspense fallback={<p className="text-sm text-zinc-500">Memeriksa akses…</p>}><Gate /></Suspense>
    </main>
  );
}
async function Gate() {
  const s = await getSession();
  if (!s) redirect("/login");
  if (s.role !== "admin") return <p role="alert" className="glass px-4 py-3 text-sm text-red-200">Halaman ini khusus Admin.</p>;
  return <UsersAdmin selfId={s.userId} />;
}
