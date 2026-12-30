"use client";

import { useEffect, useState } from "react";
import { SaranaPhotos } from "./sarana-photos";

type Row = Record<string, unknown> & { id: string; public_id: string; verification_status?: string };
type Tab = { key: string; label: string; path: string; title: (r: Row) => string; sub: (r: Row) => string; filters?: { param: string; label: string; options: [string, string][] }[] };

const TABS: Tab[] = [
  { key: "photos", label: "Sarana (foto)", path: "", title: () => "", sub: () => "" },
  {
    key: "loco", label: "Lokomotif", path: "/api/locomotives",
    title: (r) => String(r.loco_number),
    sub: (r) => [r.class, r.loco_type !== "unknown" ? r.loco_type : null, r.depot].filter(Boolean).join(" · "),
    filters: [{ param: "type", label: "Tipe", options: [["", "Semua tipe"], ["diesel_electric", "Diesel-elektrik"], ["diesel_hydraulic", "Diesel-hidrolik"], ["electric", "Listrik"], ["steam", "Uap"]] }],
  },
  {
    key: "rs", label: "Kereta / sarana", path: "/api/rolling-stock",
    title: (r) => String(r.unit_number),
    sub: (r) => [r.category, r.class].filter(Boolean).join(" · "),
    filters: [{ param: "category", label: "Kategori", options: [["", "Semua kategori"], ["passenger", "Penumpang"], ["dining", "Makan"], ["generator", "Pembangkit"], ["baggage", "Bagasi"], ["freight", "Barang"], ["inspection", "Inspeksi"], ["special", "Khusus"]] }],
  },
  { key: "liv", label: "Livery", path: "/api/liveries", title: (r) => String(r.name), sub: (r) => [r.period_start, r.period_end].filter(Boolean).join("–") },
  { key: "frm", label: "Formasi", path: "/api/formations", title: (r) => String(r.name), sub: (r) => String(r.service_name ?? "") },
];

const HIDDEN = new Set(["id", "created_by", "updated_at", "created_at", "number_normalized", "livery_id", "locomotive_id"]);
const PAGE = 30;

function Detail({ row, tab }: { row: Row; tab: Tab }) {
  const [units, setUnits] = useState<{ position: number; publicId: string; unitNumber: string; category: string }[] | null>(null);
  useEffect(() => {
    if (tab.key !== "frm") return;
    const ctrl = new AbortController();
    fetch(`/api/formations/${row.public_id}/units`, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : { units: [] }))
      .then((b) => setUnits(b.units))
      .catch(() => {});
    return () => ctrl.abort();
  }, [row.public_id, tab.key]);

  const entries = Object.entries(row).filter(([k, v]) => !HIDDEN.has(k) && v !== null && v !== "" && typeof v !== "object");
  const rel = [row.livery, row.locomotive].filter((x): x is { publicId: string; name: string } => !!x && typeof x === "object");
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 border-t border-zinc-200 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-900">
      {entries.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-zinc-500">{k}</dt>
          <dd className="break-words">{String(v)}</dd>
        </div>
      ))}
      {rel.map((x) => (
        <div key={x.publicId} className="contents">
          <dt className="text-zinc-500">terkait</dt>
          <dd>{x.publicId} · {x.name}</dd>
        </div>
      ))}
      {tab.key === "frm" && (
        <div className="contents">
          <dt className="text-zinc-500">urutan sarana</dt>
          <dd>
            {units === null ? "Memuat…" : units.length === 0 ? "Belum ada data sarana." : units.map((u) => `${u.position}. ${u.unitNumber} (${u.category})`).join(" → ")}
          </dd>
        </div>
      )}
    </dl>
  );
}

export function DatabaseBrowser() {
  const [tab, setTab] = useState(TABS[0]);
  const [q, setQ] = useState("");
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [offset, setOffset] = useState(0);
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    if (tab.key === "photos") return;
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const p = new URLSearchParams({ limit: String(PAGE), offset: String(offset) });
        if (q.trim()) p.set("q", q.trim());
        for (const [k, v] of Object.entries(filters)) if (v) p.set(k, v);
        const res = await fetch(`${tab.path}?${p}`, { signal: ctrl.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const b = (await res.json()) as { data: Row[]; total: number };
        setRows(b.data);
        setTotal(b.total);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setError("Gagal memuat data.");
      } finally {
        setLoading(false);
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [tab, q, filters, offset]);

  const field = "rounded-md border border-zinc-300 bg-transparent px-2 py-1.5 text-sm dark:border-zinc-700";
  return (
    <div className="flex flex-col gap-4">
      <div role="tablist" className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button
            key={t.key} role="tab" aria-selected={tab.key === t.key} type="button"
            onClick={() => { setTab(t); setFilters({}); setOffset(0); setOpen(null); }}
            className={`rounded-md border px-3 py-1.5 text-sm ${tab.key === t.key ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" : "border-zinc-300 dark:border-zinc-700"}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab.key === "photos" ? <SaranaPhotos /> : <>
      <div className="flex flex-wrap gap-2">
        <input className={`${field} min-w-60 flex-1`} placeholder={`Cari ${tab.label.toLowerCase()}…`} value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} />
        {tab.filters?.map((f) => (
          <select key={f.param} aria-label={f.label} className={field} value={filters[f.param] ?? ""} onChange={(e) => { setFilters({ ...filters, [f.param]: e.target.value }); setOffset(0); }}>
            {f.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        ))}
      </div>
      <p className="text-xs text-zinc-500" aria-live="polite">{loading ? "Memuat…" : `${total} data`}</p>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <ul className="divide-y divide-zinc-200 rounded-md border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
        {rows.map((r) => (
          <li key={r.id}>
            <button type="button" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-zinc-50 dark:hover:bg-zinc-900">
              <span className="flex flex-col">
                <span className="font-medium">{tab.title(r)}</span>
                <span className="text-xs text-zinc-500">{r.public_id}{tab.sub(r) ? ` · ${tab.sub(r)}` : ""}</span>
              </span>
              <span className="shrink-0 rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                {r.verification_status === "verified" ? "Terverifikasi" : "Belum terverifikasi"}
              </span>
            </button>
            {open === r.id && <Detail row={r} tab={tab} />}
          </li>
        ))}
        {!loading && !error && rows.length === 0 && <li className="px-3 py-6 text-center text-sm text-zinc-500">Belum ada data.</li>}
      </ul>
      <div className="flex justify-between text-sm">
        <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))} className="underline disabled:opacity-40">Sebelumnya</button>
        <button type="button" disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)} className="underline disabled:opacity-40">Berikutnya</button>
      </div>
      </>}
    </div>
  );
}
