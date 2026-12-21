"use client";

import { useEffect, useState } from "react";
import type { SimStatus } from "./sim-controller";

type Active = { name: string; gapeka_label: string | null; effective_from: string; tripCount: number } | null;
type Trip = {
  id: string;
  trainNumber: string;
  trainName: string | null;
  origin: { station: { name: string } | null; departs: string | null } | null;
  destination: { station: { name: string } | null; arrives: string | null } | null;
};

/** Daftar jadwal kereta dari dataset GAPEKA aktif. Ini jadwal, bukan posisi GPS. */
export default function TrainTab({ sim, onLite }: { sim: SimStatus; onLite?: (v: boolean | null) => void }) {
  const [state, setState] = useState<"loading" | "error" | "ready">("loading");
  const [active, setActive] = useState<Active>(null);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [q, setQ] = useState("");

  useEffect(() => {
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const a = await fetch("/api/gapeka/active", { signal: ctl.signal });
        if (!a.ok) throw new Error();
        const aj = (await a.json()) as { active: Active };
        setActive(aj.active);
        if (aj.active) {
          const r = await fetch(`/api/gapeka/trips?limit=30&q=${encodeURIComponent(q.trim())}`, { signal: ctl.signal });
          if (!r.ok) throw new Error();
          setTrips(((await r.json()) as { data: Trip[] }).data);
        }
        setState("ready");
      } catch {
        if (!ctl.signal.aborted) setState("error");
      }
    }, q ? 300 : 0);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [q]);

  if (state === "loading") return <p className="p-2 text-xs text-zinc-400">Memuat jadwal…</p>;
  if (state === "error") return <p className="p-2 text-xs text-red-300">Gagal memuat jadwal GAPEKA.</p>;
  if (!active) {
    return (
      <div className="rounded-xl bg-zinc-800 p-3">
        <p className="font-medium">Simulasi berbasis jadwal</p>
        <p className="mt-1 text-xs text-zinc-400">
          Belum ada dataset GAPEKA aktif, jadi belum ada kereta yang dapat ditampilkan. Posisi kereta kelak dihitung dari
          jadwal dan geometri jalur (Schedule-Based Simulation), bukan posisi GPS.
        </p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-zinc-400">
        {active.gapeka_label ?? active.name} · {active.tripCount} perjalanan · jadwal, bukan posisi GPS
      </p>
      <div className="rounded-lg bg-zinc-800 p-2 text-xs text-zinc-300" role="status">
        <p className="font-medium text-zinc-100">Simulasi berbasis jadwal</p>
        {sim.phase === "zoom_in" && <p>Perbesar peta (zoom ≥ 8) untuk melihat kereta. {sim.running} KA berjalan menurut jadwal sekarang.</p>}
        {sim.phase === "none_running" && <p>Tidak ada KA yang berjalan menurut jadwal pada jam ini.</p>}
        {sim.phase === "error" && <p className="text-red-300">Gagal memuat kereta yang berjalan.</p>}
        {sim.phase === "running" && (
          <p>
            {sim.running} KA berjalan menurut jadwal; {sim.shown} tampak di layar.
            {sim.truncated && ` Daftar dipotong server: hanya ${sim.running} dari ${sim.total} KA yang dimuat.`}
            {sim.unresolved > 0 && ` ${sim.unresolved} belum digambar: rutenya belum dicocokkan/divalidasi dengan jalur rel (tidak ditebak).`}
          </p>
        )}
        <p className="mt-1 text-zinc-400">Posisi dihitung dari jadwal dan geometri rute tervalidasi, bukan GPS. Waktu WIB.</p>
        {onLite && (
          <label className="mt-2 flex items-center gap-2">
            <input type="checkbox" checked={!!sim.lite} onChange={(e) => onLite(e.target.checked)} />
            <span>Mode Lite{sim.lite ? " (aktif)" : ""} — lebih sedikit kereta, tanpa label, pembaruan lebih jarang</span>
          </label>
        )}
      </div>
      <input
        value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari nomor atau nama KA…" aria-label="Cari kereta"
        className="w-full rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm placeholder:text-zinc-500"
      />
      <ul className="flex flex-col gap-1">
        {trips.map((t) => (
          <li key={t.id} className="rounded-lg bg-zinc-800 px-3 py-2">
            <p className="font-medium">KA {t.trainNumber}{t.trainName ? ` · ${t.trainName}` : ""}</p>
            <p className="text-xs text-zinc-400">
              {t.origin?.station?.name ?? "?"} {t.origin?.departs ?? ""} → {t.destination?.station?.name ?? "?"} {t.destination?.arrives ?? ""}
            </p>
          </li>
        ))}
        {trips.length === 0 && <li className="p-2 text-xs text-zinc-400">Tidak ada kereta yang cocok.</li>}
      </ul>
    </div>
  );
}
