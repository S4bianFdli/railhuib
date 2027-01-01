import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/rbac";

export const metadata = { title: "Panel Admin — RailHub" };

type Item = { href: string; name: string; desc: string };

const setup: Item[] = [
  { href: "/admin/tracks", name: "1. Jalur rel", desc: "Muat data bawaan, analisis, lalu promosikan." },
  { href: "/admin/gapeka", name: "2. Dataset GAPEKA", desc: "Muat data bawaan Jawa 2026, validasi, lalu aktifkan." },
  { href: "/admin/routes", name: "3. Review rute", desc: "Jalankan dan tinjau pencocokan rute." },
];

const tools: Item[] = [
  { href: "/admin/inbox", name: "Pusat verifikasi informasi", desc: "Tinjau kiriman, sumber, terbitan, dan koreksi." },
  { href: "/admin/sensus", name: "Antrean Sensus", desc: "Terima, tolak, atau gabungkan pengajuan data sarana." },
  { href: "/admin/routes/connectivity", name: "Konektivitas rute", desc: "Periksa keterhubungan jaringan rute." },
  { href: "/admin/galeri", name: "Galeri & aturan sarana", desc: "Moderasi foto dan aturan KA → seri lokomotif." },
  { href: "/admin/sarana", name: "Livery lokomotif", desc: "Daftar livery khusus yang bisa dipilih saat mengunggah foto lokomotif." },
  { href: "/admin/klb", name: "KLB dari teks", desc: "Tempel pengumuman KLB → versi GAPEKA draft parsial." },
  { href: "/admin/otomasi", name: "Status otomasi", desc: "Tugas terjadwal 24 jam, pemeriksaan kesehatan, riwayat." },
  { href: "/admin/komunitas", name: "Moderasi komunitas", desc: "Tinjau laporan konten komunitas; sembunyikan yang melanggar." },
  { href: "/admin/pengguna", name: "Pengguna", desc: "Daftar pengguna, role (termasuk Moderator), gelar, centang biru, dan ban." },
  { href: "/admin/rel-tinjauan", name: "Tinjauan rel", desc: "Setujui segmen rel cabang yang ditahan sistem (mis. Purwosari–Wonogiri)." },
  { href: "/admin/pengaturan", name: "Pengaturan situs", desc: "Mode maintenance." },
  { href: "/admin/sensus-center", name: "Command Center Sensus", desc: "Antrean laporan, tinjauan massal, dan kesehatan pemrosesan." },
  { href: "/admin/klb-komunitas", name: "Tinjau KLB komunitas", desc: "Setujui atau tolak draf KLB kiriman kontributor." },
  { href: "/admin/status-kereta", name: "Status KA harian", desc: "Catat KA/KLB terlambat, lebih awal, atau batal per tanggal." },
  { href: "/admin/whatsapp", name: "Data WhatsApp", desc: "Tempel teks saluran, ekstrak sensus lokomotif." },
  { href: "/admin/stations", name: "Editor stasiun", desc: "Ubah data stasiun." },
  { href: "/admin/import/stations", name: "Impor stasiun", desc: "Unggah dan pratinjau stasiun sebelum disimpan." },
  { href: "/admin/import/tracks", name: "Impor jalur (lama)", desc: "Pengimpor lama, batas 4 MB. Untuk berkas besar pakai Jalur rel." },
];

function List({ title, items }: { title: string; items: Item[] }) {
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

async function Gate() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.role === "moderator") {
    const mod = tools.filter((t) => ["/admin/status-kereta", "/admin/galeri", "/admin/komunitas", "/admin/klb-komunitas", "/admin/sensus", "/admin/sensus-center"].includes(t.href));
    return <List title="Alat Moderator" items={mod} />;
  }
  if (session.role !== "admin") {
    return <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-300">Halaman ini khusus Admin.</p>;
  }
  return (
    <>
      <List title="Siapkan data tracking (urut)" items={setup} />
      <List title="Alat Admin" items={tools} />
      <p className="text-sm text-zinc-500"><Link href="/" className="underline underline-offset-4">Kembali ke beranda</Link></p>
    </>
  );
}

export default function AdminHome() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col gap-8 px-6 py-12">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Panel Admin</h1>
        <p className="text-sm text-zinc-500">Khusus Admin dan Moderator. Izin diperiksa ulang di server dan database pada setiap aksi.</p>
      </header>
      <Suspense fallback={<p className="text-sm text-zinc-500">Memeriksa akses…</p>}>
        <Gate />
      </Suspense>
    </main>
  );
}
