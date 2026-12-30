import { SiteNav } from "@/components/site-nav";
import { GalleryView } from "./gallery-view";

export const metadata = { title: "Galeri sarana — RailHub" };

export default function GaleriPage() {
  return (
    <>
      <SiteNav />
      <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-5 pb-20 pt-10">
        <header className="flex flex-col gap-2">
          <p className="eyebrow">Galeri</p>
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Galeri sarana perkeretaapian</h1>
          <p className="max-w-2xl text-sm text-zinc-400">Lokomotif, KRL, KRD, KRDE, dan sarana khusus/istimewa. Foto dari pengguna disetujui admin dulu; nama fotografer selalu ditampilkan.</p>
        </header>
        <GalleryView />
      </main>
    </>
  );
}
