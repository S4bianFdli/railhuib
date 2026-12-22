const modules = [
  { name: "Autentikasi & role", status: "Fondasi siap", done: true },
  { name: "Impor stasiun (unggah GeoJSON/CSV)", status: "Siap diuji", done: true },
  { name: "Peta stasiun (OpenStreetMap)", status: "Siap diuji", done: true },
  { name: "Database sarana", status: "Phase 4", done: false },
  { name: "GAPEKA Manager", status: "Phase 5", done: false },
  { name: "Simulasi berbasis jadwal", status: "Phase 6", done: false },
  { name: "RailHub Sensus", status: "Phase 7", done: false },
];

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col gap-10 px-6 py-20">
      <header className="flex flex-col gap-3">
        <h1 className="text-4xl font-semibold tracking-tight">RailHub</h1>
        <p className="text-lg text-zinc-600 dark:text-zinc-400">
          Connecting Railway Information
        </p>
        <p className="text-sm text-zinc-500">
          Platform informasi perkeretaapian Indonesia dan komunitas Railfans.
          Proyek ini sedang dibangun bertahap; hanya fitur bertanda siap yang
          sudah berfungsi.
        </p>
      </header>

      <nav aria-label="Akses" className="flex gap-4 text-sm">
        <a href="/login" className="underline underline-offset-4">Masuk / Daftar</a>
        <a href="/database" className="underline underline-offset-4">Database sarana</a>
        <a href="/map" className="underline underline-offset-4">Peta stasiun</a>
        <a href="/admin/gapeka" className="underline underline-offset-4">Admin: dataset GAPEKA</a>
        <a href="/admin/routes" className="underline underline-offset-4">Admin: review rute</a>
        <a href="/admin/tracks" className="underline underline-offset-4">Admin: impor jalur rel</a>
        <a href="/admin/stations" className="underline underline-offset-4">Admin: editor stasiun</a>
        <a href="/admin/import/tracks" className="underline underline-offset-4">Admin: impor jalur</a>
        <a href="/admin/import/stations" className="underline underline-offset-4">Admin: impor stasiun</a>
      </nav>

      <section aria-labelledby="status" className="flex flex-col gap-3">
        <h2 id="status" className="text-sm font-medium uppercase tracking-wide text-zinc-500">
          Status pengembangan
        </h2>
        <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
          {modules.map((m) => (
            <li key={m.name} className="flex items-center justify-between px-4 py-3">
              <span>{m.name}</span>
              <span
                className={
                  m.done
                    ? "rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                    : "rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-medium text-zinc-600 dark:bg-zinc-900 dark:text-zinc-400"
                }
              >
                {m.status}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
