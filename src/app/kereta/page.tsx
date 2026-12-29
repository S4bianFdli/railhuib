import { SiteNav } from "@/components/site-nav";
import { SearchForm } from "./search-form";

export const metadata = { title: "Cari jadwal kereta — RailHub" };

export default function Page() {
  return (
    <>
      <SiteNav />
      <main className="mx-auto flex w-full max-w-xl flex-col gap-4 px-5 pb-20 pt-10">
        <p className="eyebrow">Jadwal kereta</p>
        <h1 className="text-3xl font-semibold tracking-tight">Cari per nomor KA</h1>
        <SearchForm />
        <p className="text-sm text-zinc-400">Untuk jadwal per stasiun, pilih stasiun di peta lalu “Lihat jadwal stasiun”.</p>
      </main>
    </>
  );
}
