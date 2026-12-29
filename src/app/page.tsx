import { Suspense } from "react";
import { getSession } from "@/lib/auth/rbac";
import { SiteNav } from "@/components/site-nav";

type Feature = { href: string; name: string; desc: string; tag: string };

const publicFeatures: Feature[] = [
  { href: "/map", tag: "LIVE", name: "Peta & posisi kereta", desc: "Posisi KA menurut jadwal GAPEKA secara waktu nyata di atas jaringan rel." },
  { href: "/galeri", tag: "FOTO", name: "Galeri sarana", desc: "Lokomotif, KRL, KRD, KRDE, dan sarana khusus lengkap dengan nama fotografer." },
  { href: "/database", tag: "DATA", name: "Database sarana", desc: "Lokomotif, kereta/gerbong, livery, dan formasi." },
  { href: "/sensus", tag: "KOMUNITAS", name: "RailHub Sensus", desc: "Lihat dan kirim data sarana; penilaian komunitas." },
  { href: "/info", tag: "INFO", name: "Info perkeretaapian", desc: "Informasi yang sudah ditinjau Admin, lengkap dengan dasar dan sumbernya." },
];

const memberFeatures: Feature[] = [
  { href: "/sensus/new", tag: "KIRIM", name: "Kirim data Sensus", desc: "Ajukan data sarana baru, dengan foto." },
  { href: "/inbox", tag: "STATUS", name: "Kiriman informasi saya", desc: "Pantau status kiriman dan pemberitahuan." },
  { href: "/inbox/new", tag: "KIRIM", name: "Kirim informasi", desc: "Kirim kabar, tangkapan layar, atau dokumen perkeretaapian." },
];

function FeatureList({ title, items }: { title: string; items: Feature[] }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="eyebrow">{title}</h2>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {items.map((f) => (
          <li key={f.href}>
            <a href={f.href} className="glass glass-hover flex h-full flex-col gap-1.5 p-4">
              <span className="text-[10px] font-semibold tracking-[0.2em] text-signal">{f.tag}</span>
              <span className="text-base font-semibold">{f.name}</span>
              <span className="text-sm text-zinc-400">{f.desc}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

async function Personal() {
  const session = await getSession();
  if (!session) {
    return (
      <p className="glass px-4 py-3 text-sm text-zinc-300">
        <a href="/login" className="text-signal underline underline-offset-4">Masuk / daftar</a> untuk mengirim sensus dan informasi — tanpa konfirmasi email.
      </p>
    );
  }
  return <FeatureList title="Kontribusi saya" items={memberFeatures} />;
}

export default function Home() {
  return (
    <>
      <SiteNav />
      <main className="mx-auto flex w-full max-w-4xl flex-col gap-10 px-5 pb-20 pt-12">
        <header className="flex flex-col gap-4">
          <p className="eyebrow">Connecting Railway Information</p>
          <h1 className="text-balance text-4xl font-semibold leading-[1.05] tracking-tight sm:text-6xl">
            Semua kereta Indonesia, <span className="text-signal">satu jalur</span> informasi.
          </h1>
          <p className="max-w-2xl text-pretty text-zinc-400">
            Platform informasi perkeretaapian dan komunitas railfans: posisi kereta dari jadwal, sarana dan lokomotifnya, foto, dan sensus yang dinilai bersama.
          </p>
          <div className="flex flex-wrap gap-3">
            <a href="/map" className="btn-signal">Buka peta</a>
            <a href="/galeri" className="btn-ghost">Lihat galeri</a>
          </div>
        </header>
        <FeatureList title="Jelajahi" items={publicFeatures} />
        <Suspense fallback={<p className="text-sm text-zinc-500">Memuat…</p>}>
          <Personal />
        </Suspense>
      </main>
    </>
  );
}
