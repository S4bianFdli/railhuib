import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/rbac";
import { SiteNav } from "@/components/site-nav";
import { UploadForm } from "./upload-form";

export const metadata = { title: "Unggah foto sarana — RailHub" };

export default function UploadPage() {
  return (
    <>
      <SiteNav />
      <main className="mx-auto flex w-full max-w-xl flex-col gap-5 px-5 pb-20 pt-10">
        <h1 className="text-3xl font-semibold tracking-tight">Unggah foto sarana</h1>
        <Suspense fallback={<p className="text-sm text-zinc-500">Memeriksa akses…</p>}><Gate /></Suspense>
      </main>
    </>
  );
}

async function Gate() {
  const s = await getSession();
  if (!s) redirect("/login");
  if (s.role !== "admin" && s.role !== "contributor") {
    return <p role="alert" className="glass px-4 py-3 text-sm text-amber-200">Unggah galeri hanya untuk Kontributor dan Admin. Hubungi Admin untuk menjadi kontributor.</p>;
  }
  return <UploadForm />;
}
