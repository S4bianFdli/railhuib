"use client";

import dynamic from "next/dynamic";

/** Peta (maplibre-gl ±270 KB gzip) dimuat TERPISAH dari cangkang halaman: header & teks tampil lebih dulu di koneksi/perangkat lemah. */
const StationMap = dynamic(() => import("./station-map").then((m) => m.StationMap), {
  ssr: false,
  loading: () => (
    <div role="status" className="flex flex-1 items-center justify-center text-sm text-zinc-500">
      Memuat peta…
    </div>
  ),
});

export function MapLoader() {
  return <StationMap />;
}
