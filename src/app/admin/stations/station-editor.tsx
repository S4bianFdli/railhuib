"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import * as maplibregl from "maplibre-gl";
import { useCallback, useEffect, useRef, useState } from "react";
import { parseCandidate } from "@/lib/geo/candidates";

maplibregl.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");

type Station = {
  id: string;
  public_id: string;
  name: string;
  code: string | null;
  province: string | null;
  daop_divre: string | null;
  status: string | null;
  latitude: number | null;
  longitude: number | null;
  source_reference: string | null;
  verification_status: "unverified" | "community_assessed" | "verified" | "unresolved";
};

const BOUNDS = { minLat: -11.5, maxLat: 6.5, minLng: 94.5, maxLng: 141.5 };
const PAGE = 50;

export function StationEditor() {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"none" | "all">("none");
  const [items, setItems] = useState<Station[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [sel, setSel] = useState<Station | null>(null);
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [verified, setVerified] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const mapDiv = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const candRef = useRef<maplibregl.Marker | null>(null);

  // ---- daftar ----
  useEffect(() => {
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setLoading(true);
      setListError(null);
      try {
        const params = new URLSearchParams({ limit: String(PAGE), offset: String(offset) });
        if (q.trim()) params.set("q", q.trim());
        if (filter === "none") params.set("coords", "none");
        const res = await fetch(`/api/stations?${params}`, { signal: ctrl.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as { data: Station[]; total: number };
        setItems(body.data);
        setTotal(body.total);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setListError("Gagal memuat daftar stasiun.");
      } finally {
        setLoading(false);
      }
    }, 250);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q, filter, offset]);

  // ---- peta ----
  const setPoint = useCallback((la: number, ln: number) => {
    setLat(la.toFixed(6));
    setLng(ln.toFixed(6));
    const map = mapRef.current;
    if (!map) return;
    if (!markerRef.current) {
      const m = new maplibregl.Marker({ draggable: true, color: "#dc2626" }).setLngLat([ln, la]).addTo(map);
      m.on("dragend", () => {
        const p = m.getLngLat();
        setLat(p.lat.toFixed(6));
        setLng(p.lng.toFixed(6));
      });
      markerRef.current = m;
    } else markerRef.current.setLngLat([ln, la]);
  }, []);

  useEffect(() => {
    if (!mapDiv.current) return;
    const map = new maplibregl.Map({
      container: mapDiv.current,
      style: {
        version: 8,
        sources: {
          osm: {
            type: "raster",
            tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
            tileSize: 256,
            maxzoom: 19,
            attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
          },
        },
        layers: [{ id: "osm", type: "raster", source: "osm" }],
      },
      bounds: [[94.5, -11.5], [141.5, 6.5]],
      fitBoundsOptions: { padding: 10 },
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    map.on("click", (e) => setPoint(e.lngLat.lat, e.lngLat.lng));
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      candRef.current = null;
    };
  }, [setPoint]);

  function select(s: Station) {
    setSel(s);
    setMsg(null);
    setVerified(false);
    markerRef.current?.remove();
    markerRef.current = null;
    candRef.current?.remove();
    candRef.current = null;
    const map = mapRef.current;
    if (s.latitude !== null && s.longitude !== null) {
      setPoint(s.latitude, s.longitude);
      map?.flyTo({ center: [s.longitude, s.latitude], zoom: 13 });
    } else {
      setLat("");
      setLng("");
      const c = parseCandidate(s.source_reference);
      if (c && map) {
        candRef.current = new maplibregl.Marker({ color: "#f59e0b" }).setLngLat([c.lng, c.lat]).addTo(map);
        map.flyTo({ center: [c.lng, c.lat], zoom: 11 });
      }
    }
  }

  const candidate = sel ? parseCandidate(sel.source_reference) : null;

  function validate(): { la: number; ln: number } | string {
    const la = Number(lat.replace(",", "."));
    const ln = Number(lng.replace(",", "."));
    if (!lat.trim() || !lng.trim() || !Number.isFinite(la) || !Number.isFinite(ln)) return "Isi latitude dan longitude (angka).";
    if (la < BOUNDS.minLat || la > BOUNDS.maxLat || ln < BOUNDS.minLng || ln > BOUNDS.maxLng) {
      return "Koordinat di luar wilayah Indonesia.";
    }
    return { la, ln };
  }

  async function save() {
    if (!sel) return;
    const v = validate();
    if (typeof v === "string") return setMsg({ ok: false, text: v });
    setSaving(true);
    setMsg(null);
    try {
      const body: Record<string, unknown> = { latitude: v.la, longitude: v.ln };
      if (verified) body.verificationStatus = "verified";
      const res = await fetch(`/api/stations/${sel.public_id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const e = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(e.error ?? `HTTP ${res.status}`);
      }
      const updated: Station = {
        ...sel,
        latitude: v.la,
        longitude: v.ln,
        verification_status: verified ? "verified" : sel.verification_status,
      };
      setSel(updated);
      setItems((prev) =>
        filter === "none" ? prev.filter((x) => x.id !== sel.id) : prev.map((x) => (x.id === sel.id ? updated : x)),
      );
      if (filter === "none") setTotal((t) => Math.max(0, t - 1));
      candRef.current?.remove();
      candRef.current = null;
      setMsg({ ok: true, text: "Koordinat tersimpan." });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Gagal menyimpan." });
    } finally {
      setSaving(false);
    }
  }

  const input = "w-full rounded-md border border-zinc-300 bg-transparent px-2 py-1.5 text-sm dark:border-zinc-700";

  return (
    <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
      <section className="flex flex-col gap-3">
        <input
          className={input}
          placeholder="Cari nama stasiun…"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOffset(0);
          }}
        />
        <div className="flex gap-2 text-sm">
          {(["none", "all"] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => {
                setFilter(f);
                setOffset(0);
              }}
              className={`rounded-md border px-2 py-1 ${filter === f ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" : "border-zinc-300 dark:border-zinc-700"}`}
            >
              {f === "none" ? "Tanpa koordinat" : "Semua"}
            </button>
          ))}
        </div>
        <p className="text-xs text-zinc-500" aria-live="polite">
          {loading ? "Memuat…" : `${total} stasiun`}
        </p>
        {listError && <p role="alert" className="text-xs text-red-700">{listError}</p>}
        <ul className="max-h-[60vh] divide-y divide-zinc-200 overflow-auto rounded-md border border-zinc-200 text-sm dark:divide-zinc-800 dark:border-zinc-800">
          {items.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => select(s)}
                className={`flex w-full flex-col px-3 py-2 text-left hover:bg-zinc-50 dark:hover:bg-zinc-900 ${sel?.id === s.id ? "bg-zinc-100 dark:bg-zinc-800" : ""}`}
              >
                <span className="font-medium">{s.name}</span>
                <span className="text-xs text-zinc-500">
                  {[s.code, s.province, parseCandidate(s.source_reference) ? "ada kandidat" : null].filter(Boolean).join(" · ")}
                </span>
              </button>
            </li>
          ))}
          {!loading && items.length === 0 && <li className="px-3 py-4 text-zinc-500">Tidak ada stasiun.</li>}
        </ul>
        <div className="flex items-center justify-between text-xs">
          <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))} className="underline disabled:opacity-40">
            Sebelumnya
          </button>
          <button type="button" disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)} className="underline disabled:opacity-40">
            Berikutnya
          </button>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <div className="relative h-[420px] overflow-hidden rounded-md border border-zinc-200 dark:border-zinc-800">
          <div className="absolute inset-0">
            <div ref={mapDiv} className="h-full w-full" />
          </div>
        </div>
        {!sel ? (
          <p className="text-sm text-zinc-500">Pilih stasiun di daftar, lalu klik peta untuk menaruh titik (penanda merah dapat digeser).</p>
        ) : (
          <div className="flex flex-col gap-3 rounded-md border border-zinc-200 p-3 dark:border-zinc-800">
            <div>
              <h2 className="font-semibold">{sel.name}</h2>
              <p className="text-xs text-zinc-500">
                {[sel.public_id, sel.code, sel.province, sel.daop_divre, sel.status, sel.verification_status].filter(Boolean).join(" · ")}
              </p>
            </div>
            {candidate && sel.latitude === null && (
              <div className="rounded-md bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                Kandidat belum pasti ({candidate.note}): {candidate.lat}, {candidate.lng} (penanda kuning). Periksa di peta sebelum diterapkan.{" "}
                <button type="button" className="underline" onClick={() => setPoint(candidate.lat, candidate.lng)}>
                  Terapkan kandidat ke formulir
                </button>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs">Latitude<input className={input} value={lat} onChange={(e) => setLat(e.target.value)} inputMode="decimal" /></label>
              <label className="text-xs">Longitude<input className={input} value={lng} onChange={(e) => setLng(e.target.value)} inputMode="decimal" /></label>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={verified} onChange={(e) => setVerified(e.target.checked)} />
              Tandai terverifikasi (saya sudah memeriksa lokasinya terhadap sumber tepercaya)
            </label>
            <div className="flex items-center gap-3">
              <button type="button" onClick={save} disabled={saving} className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900">
                {saving ? "Menyimpan…" : "Simpan koordinat"}
              </button>
              {msg && <span role="status" className={`text-sm ${msg.ok ? "text-green-700" : "text-red-700"}`}>{msg.text}</span>}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
