import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/rbac";
import { TracksAdmin } from "./tracks-admin";

export const metadata = { title: "Impor jalur rel — RailHub Admin" };

export default function TracksAdminPage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col gap-8 px-6 py-12">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Impor &amp; validasi jalur rel</h1>
        <p className="text-sm text-zinc-500">
          Data masuk ke <strong>staging</strong> lebih dulu. Hanya jalur <em>operating</em> yang lolos validasi yang dipromosikan; hanya segmen
          berstatus <em>validated</em> yang boleh dilalui Route Engine (<code>is_routable</code>). Tidak ada geometri buatan dan tidak ada segmen yang
          disambung karena berdekatan. Sumber: © OpenStreetMap contributors (ODbL).
        </p>
      </header>
      <Suspense fallback={<p className="text-sm text-zinc-500">Memeriksa akses…</p>}>
        <AdminGate />
      </Suspense>
    </main>
  );
}

async function AdminGate() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.role !== "admin") {
    return <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-300">Halaman ini khusus Admin.</p>;
  }
  return <TracksAdmin />;
}
