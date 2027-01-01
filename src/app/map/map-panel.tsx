"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import TrainTab from "./train-tab";
import type { SimActions, SimStatus } from "./sim-controller";

export type StationItem = {
  id: string;
  name: string;
  code: string | null;
  province: string | null;
  lng: number;
  lat: number;
  props: Record<string, string | null>;
};

type Props = {
  phase: "loading" | "ready" | "error";
  stations: StationItem[];
  onSelect: (s: StationItem) => void;
  sim: SimStatus;
  actions: SimActions;
};

function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number) {
  const r = Math.PI / 180;
  const dLat = (bLat - aLat) * r;
  const dLng = (bLng - aLng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

const ICON = "h-6 w-6 fill-none stroke-current stroke-[1.7]";
const SHORTCUTS: { label: string; href?: string; note?: string; icon: React.ReactNode }[] = [
  { label: "Stasiun dekat", icon: <svg viewBox="0 0 24 24" className={ICON} strokeLinecap="round" strokeLinejoin="round"><path d="M12 21s-6-5.6-6-10a6 6 0 1 1 12 0c0 4.4-6 10-6 10z" /><circle cx="12" cy="11" r="2.2" /></svg> },
  { label: "Sarana", href: "/database", icon: <svg viewBox="0 0 24 24" className={ICON} strokeLinecap="round" strokeLinejoin="round"><rect x="5" y="3.5" width="14" height="12.5" rx="3" /><path d="M5 10h14M9 19.5l-2 1.5M15 19.5l2 1.5" /><circle cx="9" cy="13" r=".6" /><circle cx="15" cy="13" r=".6" /></svg> },
  { label: "Galeri", href: "/galeri", icon: <svg viewBox="0 0 24 24" className={ICON} strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="5" width="17" height="14" rx="2.5" /><circle cx="9" cy="10" r="1.6" /><path d="M4 17l5-4.5 4 3.5 3-2.5 4 3.5" /></svg> },
];

export function MapPanel({ phase, stations, onSelect, sim, actions }: Props) {
  const [tab, setTab] = useState<"train" | "station">("train");
  const [q, setQ] = useState("");
  const [near, setNear] = useState<{ s: StationItem; km: number }[] | null>(null);
  const [geoMsg, setGeoMsg] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  // memilih kereta (klik ikon di peta) membuka panel & tab Kereta agar detailnya langsung terlihat
  const [lastSel, setLastSel] = useState<string | null>(null);
  if ((sim.selectedKey ?? null) !== lastSel) {
    setLastSel(sim.selectedKey ?? null);
    if (sim.selectedKey) { setTab("train"); setCollapsed(false); }
  }

  const results = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return [];
    return stations
      .filter((s) => s.name.toLowerCase().includes(t) || (s.code ?? "").toLowerCase() === t)
      .slice(0, 40);
  }, [q, stations]);

  function findNearby() {
    setTab("station");
    setQ("");
    setGeoMsg(null);
    if (!navigator.geolocation) return setGeoMsg("Peramban tidak mendukung lokasi.");
    if (stations.length === 0) return setGeoMsg("Data stasiun belum dimuat.");
    setGeoMsg("Mencari lokasi Anda…");
    // Lokasi hanya dipakai di peramban untuk menghitung jarak; tidak dikirim ke server.
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        const list = stations
          .map((s) => ({ s, km: haversineKm(latitude, longitude, s.lat, s.lng) }))
          .sort((a, b) => a.km - b.km)
          .slice(0, 8);
        setNear(list);
        setGeoMsg(null);
      },
      () => setGeoMsg("Izin lokasi ditolak atau lokasi tidak tersedia."),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    );
  }

  const tabBtn = (key: "train" | "station", label: string) => (
    <button
      type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
      className={`flex-1 rounded-full px-3 py-1.5 text-sm font-medium ${tab === key ? "bg-signal text-zinc-900" : "text-zinc-300"}`}
    >
      {label}
    </button>
  );

  return (
    <aside
      aria-label="Menu peta"
      className="absolute inset-x-0 bottom-0 z-10 flex max-h-[50dvh] flex-col gap-3 rounded-t-2xl bg-zinc-900/95 p-3 text-zinc-100 shadow-xl backdrop-blur md:inset-y-3 md:left-3 md:right-auto md:max-h-none md:w-[360px] md:rounded-2xl"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold">Peta kereta se-Indonesia</h2>
        <button type="button" onClick={() => setCollapsed(!collapsed)} aria-expanded={!collapsed} className="text-xs text-zinc-400 underline md:hidden">
          {collapsed ? "Buka" : "Tutup"}
        </button>
      </div>
      {!collapsed && (
        <>
          <div role="tablist" className="flex gap-1 rounded-full bg-zinc-800 p-1">
            {tabBtn("train", "Kereta")}
            {tabBtn("station", "Stasiun")}
          </div>

          <ul className="flex items-start gap-2 overflow-x-auto pb-2 text-center text-[11px]">
            {SHORTCUTS.map((s) => {
              const inner = (
                <>
                  <span aria-hidden className="flex h-12 w-12 items-center justify-center rounded-xl bg-zinc-800 text-lg">
                    {s.icon}
                  </span>
                  <span className="mt-1 block leading-tight">{s.label}</span>
                  {s.note && <span className="block text-[10px] text-zinc-500">{s.note}</span>}
                </>
              );
              return (
                <li key={s.label} className="w-16 shrink-0">
                  {s.href ? (
                    <Link href={s.href} className="block">{inner}</Link>
                  ) : s.note ? (
                    <div className="block opacity-60" aria-disabled="true">{inner}</div>
                  ) : (
                    <button type="button" onClick={findNearby} className="block w-full">{inner}</button>
                  )}
                </li>
              );
            })}
          </ul>

          <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden break-words text-sm">
            {tab === "train" ? (
              <TrainTab sim={sim} actions={actions} />
            ) : (
              <div className="flex flex-col gap-2">
                <input
                  value={q}
                  onChange={(e) => { setQ(e.target.value); setNear(null); }}
                  placeholder="Cari nama atau kode stasiun…"
                  aria-label="Cari stasiun"
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm placeholder:text-zinc-500"
                />
                {geoMsg && <p role="status" className="text-xs text-amber-300">{geoMsg}</p>}
                {near && !q && (
                  <>
                    <p className="text-xs text-zinc-400">Terdekat dari lokasi Anda (hanya stasiun berkoordinat)</p>
                    <ul>
                      {near.map(({ s, km }) => (
                        <li key={s.id}>
                          <button type="button" onClick={() => onSelect(s)} className="flex w-full items-center justify-between rounded-lg px-2 py-2 text-left hover:bg-zinc-800">
                            <span>{s.name}<span className="block text-xs text-zinc-500">{[s.code, s.province].filter(Boolean).join(" · ")}</span></span>
                            <span className="text-xs text-zinc-300">{km < 10 ? km.toFixed(1) : Math.round(km)} km</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {q && (
                  <ul>
                    {results.map((s) => (
                      <li key={s.id}>
                        <button type="button" onClick={() => onSelect(s)} className="flex w-full flex-col rounded-lg px-2 py-2 text-left hover:bg-zinc-800">
                          <span>{s.name}</span>
                          <span className="text-xs text-zinc-500">{[s.code, s.province].filter(Boolean).join(" · ")}</span>
                        </button>
                      </li>
                    ))}
                    {results.length === 0 && <li className="px-2 py-3 text-xs text-zinc-400">Tidak ada stasiun berkoordinat yang cocok.</li>}
                  </ul>
                )}
              </div>
            )}
          </div>
          <p className="text-[11px] text-zinc-500" aria-live="polite">
            {phase === "loading" && "Memuat stasiun…"}
            {phase === "error" && "Gagal memuat data stasiun."}
            {phase === "ready" && `${stations.length} stasiun berkoordinat · data belum terverifikasi`}
          </p>
        </>
      )}
    </aside>
  );
}
