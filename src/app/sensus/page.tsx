import type { Metadata } from "next";
import Link from "next/link";
import { SensusList } from "./sensus-list";
import { SiteNav } from "@/components/site-nav";

const STEPS: [string, string][] = [
  ["Pengguna menemukan sarana", "Railfans melihat lokomotif atau rangkaian kereta ketika melakukan pengamatan."],
  ["Mengirim laporan", "Pengguna mengirim laporan Sensus Sarana (buka kartu kereta di peta, lalu “Isi sensus”). Foto dikirim lewat Galeri oleh kontributor/admin."],
  ["Data penampakan dicatat", "Laporan menjadi kontribusi komunitas dan dapat berisi informasi sarana yang dilaporkan."],
  ["Validasi data", "Validitas laporan penting. Pengguna dilarang memalsukan nomor sarana maupun lokasi. Pengguna lain menilai Sesuai/Tidak sesuai; ini penilaian komunitas, bukan verifikasi resmi."],
  ["Data menjadi bagian dari komunitas", "Kontribusi dan laporan sighting dapat menjadi bagian dari informasi publik platform. Data penampakan di kartu kereta dihapus otomatis setelah KA tiba di tujuan."],
];

export const metadata: Metadata = { title: "Sensus — RailHub" };

export default function SensusPage() {
  return (
    <>
    <SiteNav />
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col gap-6 px-4 py-8">
      <header className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Sensus sarana</h1>
          <p className="text-sm text-zinc-500">Data kiriman komunitas yang sudah diterima Admin. Diterima bukan berarti terverifikasi resmi.</p>
        </div>
        <Link href="/sensus/new" className="rounded bg-zinc-900 px-3 py-2 text-sm font-medium text-white dark:bg-zinc-100 dark:text-zinc-900">Ajukan data</Link>
      </header>
      <section aria-label="Cara kerja Sensus Sarana" className="glass p-4">
        <h2 className="eyebrow">Cara kerja Sensus Sarana</h2>
        <ol className="mt-3 flex flex-col gap-3">
          {STEPS.map(([t, d], i) => (
            <li key={t} className="flex gap-3">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-signal text-sm font-bold text-black">{i + 1}</span>
              <span><strong className="block">{t}</strong><span className="text-sm text-zinc-400">{d}</span></span>
            </li>
          ))}
        </ol>
      </section>
      <SensusList />
    </main>
    </>
  );
}
