import { Suspense } from "react";
import { getSession } from "@/lib/auth/rbac";

type Feature = { href: string; name: string; desc: string };

const publicFeatures: Feature[] = [
  { href: "/map", name: "Peta stasiun", desc: "Stasiun dan jalur rel di peta OpenStreetMap." },
  { href: "/database", name: "Database sarana", desc: "Lokomotif, kereta/gerbong, livery, dan formasi." },
  { href: "/sensus", name: "RailHub Sensus", desc: "Lihat dan kirim data sarana; penilaian komunitas." },
  { href: "/info", name: "Info perkeretaapian", desc: "Informasi yang sudah ditinjau Admin, lengkap dengan dasar dan sumbernya." },
];

const memberFeatures: Feature[] = [
  { href: "/sensus/new", name: "Kirim data Sensus", desc: "Ajukan data sarana baru, dengan foto." },
  { href: "/inbox", name: "Kiriman informasi saya", desc: "Pantau status kiriman dan pemberitahuan." },
  { href: "/inbox/new", name: "Kirim informasi", desc: "Kirim kabar, tangkapan layar, atau dokumen perkeretaapian." },
];

const adminFeatures: Feature[] = [
  { href: "/admin/inbox", name: "Pusat verifikasi informasi", desc: "Tinjau kiriman, sumber, terbitan, dan koreksi." },
  { href: "/admin/sensus", name: "Antrean Sensus", desc: "Terima, tolak, atau gabungkan pengajuan data sarana." },
  { href: "/admin/gapeka", name: "Dataset GAPEKA", desc: "Kelola, validasi, dan aktifkan dataset jadwal." },
  { href: "/admin/routes", name: "Review rute", desc: "Tinjau hasil pencocokan rute." },
  { href: "/admin/routes/connectivity", name: "Konektivitas rute", desc: "Periksa keterhubungan jaringan rute." },
  { href: "/admin/tracks", name: "Jalur rel", desc: "Kelola data jalur rel." },
  { href: "/admin/stations", name: "Editor stasiun", desc: "Ubah data stasiun." },
  { href: "/admin/import/stations", name: "Impor stasiun", desc: "Unggah dan pratinjau stasiun sebelum disimpan." },
  { href: "/admin/import/tracks", name: "Impor jalur", desc: "Unggah dan pratinjau jalur rel." },
];

function FeatureList({ title, items }: { title: string; items: Feature[] }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-medium uppercase tracking-wide text-zinc-500">{title}</h2>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {items.map((f) => (
          <li key={f.href}>
            <a href={f.href} className="flex h-full flex-col gap-1 rounded-lg border border-zinc-200 p-4 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900">
              <span className="font-medium">{f.name}</span>
              <span className="text-sm text-zinc-500">{f.desc}</span>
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
      <p className="text-sm text-zinc-500">
        <a href="/login" className="underline underline-offset-4">Masuk / daftar</a> untuk mengirim data dan informasi.
      </p>
    );
  }
  return (
    <>
      <FeatureList title="Kontribusi saya" items={memberFeatures} />
      {session.role === "admin" && <FeatureList title="Admin" items={adminFeatures} />}
    </>
  );
}

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col gap-10 px-6 py-16">
      <header className="flex flex-col gap-3">
        <h1 className="text-4xl font-semibold tracking-tight">RailHub</h1>
        <p className="text-lg text-zinc-600 dark:text-zinc-400">Connecting Railway Information</p>
        <p className="text-sm text-zinc-500">Platform informasi perkeretaapian Indonesia dan komunitas Railfans.</p>
      </header>
      <FeatureList title="Jelajahi" items={publicFeatures} />
      <Suspense fallback={<p className="text-sm text-zinc-500">Memuat…</p>}>
        <Personal />
      </Suspense>
    </main>
  );
}
