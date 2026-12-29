import { Suspense } from "react";
import { getSession } from "@/lib/auth/rbac";
import Link from "next/link";
import { connection } from "next/server";
import { SiteNav } from "@/components/site-nav";
import { createClient } from "@/lib/supabase/server";
import { QuickSearch } from "./quick-search";

type Feature = { href: string; name: string; desc: string; tag: string };

const publicFeatures: Feature[] = [
  { href: "/kereta", tag: "JADWAL", name: "Jadwal per nomor KA", desc: "Cari nomor KA: urutan stasiun, jam, status sekarang, dan ikuti kereta." },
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

type Pub = { public_id: string; title: string; summary: string | null; published_at: string };
type Sar = { train_number: string; unit_number: string; livery_text: string | null; sarana_kind: string };

/** Ringkasan langsung dari data nyata: KA berjalan menurut GAPEKA, info terbaru, sensus terbaru. Gagal memuat -> bagian disembunyikan (tidak ada angka karangan). */
async function Live() {
  await connection(); // data waktu-nyata: jangan di-prerender
  const supabase = await createClient();
  // eslint-disable-next-line react-hooks/purity -- sengaja: waktu saat permintaan (setelah connection())
  const w = new Date(Date.now() + 7 * 3600_000);
  const nowS = w.getUTCHours() * 3600 + w.getUTCMinutes() * 60 + w.getUTCSeconds(), dow = (w.getUTCDay() + 6) % 7;
  const [run, pubs, sar] = await Promise.all([
    supabase.rpc("gapeka_running_trips" as never, { p_now_s: nowS, p_dow: dow } as never),
    supabase.from("inbox_publications" as never).select("public_id, title, summary, published_at").eq("status", "published").order("published_at", { ascending: false }).limit(3),
    supabase.rpc("train_sighting_summary_v2" as never),
  ]);
  const running = (run.data as { total?: number } | null)?.total ?? null;
  const pub = (pubs.data as unknown as Pub[] | null) ?? [];
  const sensus = ((sar.data as unknown as Sar[] | null) ?? []).slice(0, 5);
  return (
    <>
      {running !== null && (
        <section className="glass flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <p className="text-sm"><span className="text-2xl font-semibold text-signal">{running}</span> <span className="text-zinc-300">kereta sedang berjalan menurut GAPEKA saat ini</span></p>
          <Link href="/map" className="btn-ghost text-sm">Lihat di peta</Link>
        </section>
      )}
      <div className="grid gap-6 sm:grid-cols-2">
        <section className="flex flex-col gap-2">
          <h2 className="eyebrow">Informasi terbaru</h2>
          {pub.length === 0 ? <p className="glass px-4 py-3 text-sm text-zinc-400">Belum ada informasi yang diterbitkan.</p> : (
            <ul className="flex flex-col gap-2">{pub.map((p) => <li key={p.public_id}><Link href={`/info#${p.public_id}`} className="glass glass-hover block px-4 py-3 text-sm"><strong>{p.title}</strong>{p.summary && <span className="block text-xs text-zinc-400">{p.summary.slice(0, 110)}</span>}</Link></li>)}</ul>
          )}
        </section>
        <section className="flex flex-col gap-2">
          <h2 className="eyebrow">Sensus sarana terbaru</h2>
          {sensus.length === 0 ? <p className="glass px-4 py-3 text-sm text-zinc-400">Belum ada sensus. <Link href="/sensus" className="text-signal underline">Cara kerja sensus</Link></p> : (
            <ul className="flex flex-col gap-2">{sensus.map((s) => <li key={s.train_number} className="glass px-4 py-2 text-sm"><Link href={`/kereta/${encodeURIComponent(s.train_number)}`} className="font-medium hover:underline">KA {s.train_number}</Link> · {s.unit_number}{s.livery_text ? ` · ${s.livery_text}` : ""} <span className="text-xs text-zinc-500">(penilaian komunitas)</span></li>)}</ul>
          )}
        </section>
      </div>
    </>
  );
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
        <QuickSearch />
        <Suspense fallback={null}><Live /></Suspense>
        <FeatureList title="Jelajahi" items={publicFeatures} />
        <Suspense fallback={<p className="text-sm text-zinc-500">Memuat…</p>}>
          <Personal />
        </Suspense>
      </main>
    </>
  );
}
