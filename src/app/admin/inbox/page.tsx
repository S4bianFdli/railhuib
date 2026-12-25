import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/rbac";
import { InboxAdmin } from "./inbox-admin";

export const metadata = { title: "Kotak masuk informasi — RailHub Admin" };

export default function InboxAdminPage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col gap-6 px-4 py-10">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Pusat verifikasi informasi</h1>
        <p className="text-sm text-zinc-500">
          Tinjau kiriman, tetapkan sumber, setujui, lalu terbitkan ke halaman Info. Usulan AI hanya bantuan baca — tidak pernah mengubah status atau menyatakan informasi benar.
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
  if (session.role !== "admin") return <p role="alert" className="text-sm text-red-700">Halaman ini khusus Admin.</p>;
  return <InboxAdmin />;
}
