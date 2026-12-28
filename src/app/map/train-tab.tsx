"use client";

import { memo, useState } from "react";
import type { SimActions, SimStatus } from "./sim-controller";
import { SPEEDS, fmtHms } from "@/lib/sim/clock";
import { STATUS_LABEL, type Status } from "@/lib/sim/state";
import type { TrainItem } from "@/lib/sim/filter";

const LIST_CAP = 50;
const STATUS_ORDER: Status[] = ["in_transit", "at_station", "scheduled", "completed", "unresolved_route", "data_unavailable"];
const BADGE: Record<Status, string> = {
  in_transit: "bg-emerald-700", at_station: "bg-sky-700", scheduled: "bg-zinc-600", completed: "bg-zinc-700",
  unresolved_route: "bg-amber-700", data_unavailable: "bg-red-800",
};
const field = "rounded-lg border border-zinc-700 bg-zinc-800 px-2 py-1.5 text-sm";

const t = (s: number | null) => (s === null ? "—" : fmtHms(s).slice(0, 5));
const stopTime = (s: { arr: number | null; dep: number | null }) => t(s.dep ?? s.arr);

/** Simulasi berbasis jadwal (bukan GPS): kontrol waktu, pencarian/filter, dan detail kereta. */
export default function TrainTab({ sim, actions }: { sim: SimStatus; actions: SimActions }) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<Status | "all">("all");
  const [category, setCategory] = useState("all");
  const [region, setRegion] = useState("all");
  const [dateDraft, setDateDraft] = useState("");
  const [timeDraft, setTimeDraft] = useState("");

  const clock = sim.clock;
  const active = sim.active;
  if (sim.phase === "idle" || (!clock && sim.phase === "loading")) return <p className="p-2 text-xs text-zinc-400">Memuat simulasi…</p>;
  if (sim.availability && !sim.availability.ok && sim.availability.code === "NO_ACTIVE_DATASET") {
    return (
      <div className="rounded-xl bg-zinc-800 p-3">
        <p className="font-medium">Simulasi berbasis jadwal</p>
        <p className="mt-1 text-xs text-zinc-400">
          Belum ada dataset GAPEKA aktif, jadi belum ada kereta yang dapat ditampilkan. Posisi kereta dihitung dari jadwal
          dan geometri jalur (Schedule-Based Simulation), bukan posisi GPS.
        </p>
      </div>
    );
  }

  const rows = actions.list({ q, status, category, region });
  const selected = sim.selectedKey ? actions.get(sim.selectedKey) : undefined;
  const apply = () => {
    if (dateDraft) actions.setDate(dateDraft);
    const m = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(timeDraft);
    if (m) actions.setTimeOfDay(+m[1] * 3600 + +m[2] * 60 + +(m[3] ?? 0));
  };

  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-zinc-400">
        {active ? `${active.gapeka_label ?? active.name} · berlaku ${active.effective_from ?? "?"}${active.effective_until ? ` s.d. ${active.effective_until}` : ""} · ${active.tripCount} perjalanan` : "GAPEKA"} · jadwal, bukan posisi GPS
      </p>

      <div className="rounded-lg bg-zinc-800 p-2 text-xs text-zinc-300" role="group" aria-label="Kontrol waktu simulasi">
        <p className="font-medium text-zinc-100">Simulasi berbasis jadwal</p>
        {clock && (
          <p data-testid="sim-clock" className="mt-1 text-sm text-zinc-100">
            {clock.date} {fmtHms(clock.s)} WIB · {clock.playing ? `▶ ${clock.speed}×` : "⏸ jeda"}{clock.live ? " · waktu nyata" : ""}
          </p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <button type="button" className={`${field} min-w-16`} onClick={() => (clock?.playing ? actions.pause() : actions.play())} aria-label={clock?.playing ? "Jeda" : "Putar"}>
            {clock?.playing ? "Jeda" : "Putar"}
          </button>
          <select aria-label="Kecepatan simulasi" className={field} value={clock?.speed ?? 1} onChange={(e) => actions.setSpeed(Number(e.target.value))}>
            {SPEEDS.map((x) => <option key={x} value={x}>{x}×</option>)}
          </select>
          <button type="button" className={field} onClick={() => actions.goLive()}>Sekarang</button>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <input type="date" aria-label="Tanggal simulasi" className={field} value={dateDraft || clock?.date || ""} onChange={(e) => setDateDraft(e.target.value)} />
          <input type="time" step={1} aria-label="Jam simulasi (WIB)" className={field} value={timeDraft || (clock ? fmtHms(clock.s) : "")} onChange={(e) => setTimeDraft(e.target.value)} />
          <button type="button" className={field} onClick={() => { apply(); setDateDraft(""); setTimeDraft(""); }}>Terapkan</button>
        </div>
        <div role="status" className="mt-2">
          {sim.availability && !sim.availability.ok && <p className="text-amber-300">Data tidak tersedia: tanggal simulasi di luar masa berlaku dataset GAPEKA aktif.</p>}
          {sim.phase === "loading" && <p>Memuat perjalanan…</p>}
          {sim.phase === "zoom_in" && <p>Perbesar peta (zoom ≥ 8) untuk melihat kereta. {sim.running} KA berjalan menurut jadwal pada jam ini.</p>}
          {sim.phase === "none_running" && <p>Tidak ada KA yang berjalan menurut jadwal pada jam ini.</p>}
          {sim.phase === "error" && <p className="text-red-300">Gagal memuat kereta yang berjalan.</p>}
          {sim.phase === "running" && (
            <p>
              {sim.running} KA berjalan menurut jadwal; {sim.shown} tampak di layar.
              {sim.truncated && ` Daftar dipotong server: hanya ${sim.loaded} dari ${sim.total} KA yang dimuat.`}
              {sim.unresolved > 0 && ` ${sim.unresolved} belum digambar: rutenya belum dicocokkan/divalidasi dengan jalur rel (tidak ditebak).`}
            </p>
          )}
          {!!sim.overlap?.length && <p className="text-amber-300">Perhatian: nomor KA {sim.overlap.join(", ")} tampil lebih dari satu kali serentak (periksa data GAPEKA).</p>}
        </div>
        <p className="mt-1 text-zinc-400">Posisi dihitung dari jadwal dan geometri rute tervalidasi, bukan GPS. Tidak ada status keterlambatan (tidak ada sumber data keterlambatan aktual). Waktu WIB.</p>
        <label className="mt-2 flex items-center gap-2">
          <input type="checkbox" checked={!!sim.lite} onChange={(e) => actions.setLite(e.target.checked)} />
          <span>Mode Lite{sim.lite ? " (aktif)" : ""} — lebih sedikit kereta, tanpa label, pembaruan lebih jarang</span>
        </label>
      </div>

      {selected && <Detail item={selected} extra={sim.selectedDetail ?? null} onClose={() => actions.select(null)} onFocus={() => actions.focus(selected.key)} />}

      <input
        value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari nomor, nama KA, asal/tujuan, atau stasiun…" aria-label="Cari kereta"
        className="w-full rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm placeholder:text-zinc-500"
      />
      <div className="flex flex-wrap gap-1.5">
        <select aria-label="Filter status" className={field} value={status} onChange={(e) => setStatus(e.target.value as Status | "all")}>
          <option value="all">Semua status{sim.counts ? ` (${sim.loaded})` : ""}</option>
          {STATUS_ORDER.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}{sim.counts ? ` (${sim.counts[s]})` : ""}</option>)}
        </select>
        <select aria-label="Filter kategori" className={field} value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="all">Semua kategori</option>
          {actions.categories().map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select aria-label="Filter wilayah" className={field} value={region} onChange={(e) => setRegion(e.target.value)}>
          <option value="all">Semua wilayah</option>
          {actions.regions().map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      <p className="text-[11px] text-zinc-500">Pencarian mencakup KA pada jendela waktu simulasi yang dimuat; ubah jam/tanggal untuk KA lain.</p>
      <ul className="flex flex-col gap-1" aria-label="Daftar kereta">
        {rows.slice(0, LIST_CAP).map((it) => (
          <Row
            key={it.key} k={it.key} selected={it.key === sim.selectedKey} status={it.info.status}
            title={`KA ${it.trip.trainNumber}${it.trip.trainName ? ` · ${it.trip.trainName}` : ""}`}
            route={`${it.trip.stops[it.info.origin]?.name} ${stopTime(it.trip.stops[it.info.origin])} → ${it.trip.stops[it.info.destination]?.name} ${t(it.trip.stops[it.info.destination].arr ?? it.trip.stops[it.info.destination].dep)}`}
            select={actions.select} focus={actions.focus}
          />
        ))}
        {rows.length === 0 && <li className="p-2 text-xs text-zinc-400">Tidak ada kereta yang cocok.</li>}
        {rows.length > LIST_CAP && <li className="p-1 text-center text-xs text-zinc-500">Menampilkan {LIST_CAP} dari {rows.length}. Persempit pencarian.</li>}
      </ul>
    </div>
  );
}

function Detail({ item, extra, onClose, onFocus }: { item: TrainItem; extra: SimStatus["selectedDetail"] | null; onClose: () => void; onFocus: () => void }) {
  const { trip, info } = item;
  const S = trip.stops;
  const at = (i: number | null) => (i === null ? "—" : `${S[i].name} (${t(S[i].arr ?? S[i].dep)}${S[i].arr !== null && S[i].dep !== null && S[i].arr !== S[i].dep ? `–${t(S[i].dep)}` : ""})`);
  return (
    <section aria-label="Detail kereta" className="rounded-lg border border-zinc-600 bg-zinc-800 p-2 text-xs">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-zinc-100">KA {trip.trainNumber}{trip.trainName ? ` · ${trip.trainName}` : ""}</p>
          <p className="text-zinc-400">{[trip.category, trip.region].filter(Boolean).join(" · ") || "Kategori tidak tercatat"}</p>
        </div>
        <button type="button" onClick={onClose} className="rounded border border-zinc-600 px-2 py-0.5" aria-label="Tutup detail">Tutup</button>
      </div>
      <p className="mt-1"><span className={`rounded px-1.5 py-0.5 ${BADGE[info.status]}`}>{STATUS_LABEL[info.status]}</span></p>
      {info.reason && <p className="mt-1 text-amber-300">Alasan: {info.reason}</p>}
      {info.geometryPending && <p className="mt-1 text-zinc-400">Geometri rute sedang dimuat…</p>}
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5">
        <dt className="text-zinc-500">Asal</dt><dd>{at(info.origin)}</dd>
        <dt className="text-zinc-500">Tujuan</dt><dd>{at(info.destination)}</dd>
        {info.current !== null && (<><dt className="text-zinc-500">Di stasiun</dt><dd>{at(info.current)}</dd></>)}
        <dt className="text-zinc-500">Stasiun sebelumnya</dt><dd>{at(info.prev)}</dd>
        <dt className="text-zinc-500">Stasiun berikutnya</dt><dd>{at(info.next)}</dd>
        <dt className="text-zinc-500">Kecepatan</dt>
        <dd>{info.status === "at_station" ? "0 km/jam (berhenti)" : extra?.speedKmh != null ? `± ${extra.speedKmh} km/jam (perkiraan dari jadwal)` : "—"}</dd>
        <dt className="text-zinc-500">Lokomotif</dt>
        <dd>Data belum tersedia — GAPEKA tidak memuat penugasan lokomotif. <a className="underline" href="/database">Database lokomotif</a></dd>
      </dl>
      <button type="button" onClick={onFocus} className="mt-2 rounded border border-zinc-600 px-2 py-0.5">Pusatkan peta</button>
      <p className="mt-2 text-zinc-500">Rute (garis merah di peta) hanya ruas yang tervalidasi; ruas lain tidak ditebak. Sumber: GAPEKA aktif. Simulasi berbasis jadwal, bukan GPS.</p>
    </section>
  );
}

/** Baris daftar: memo atas nilai primitif agar detik berjalan tidak merender ulang puluhan baris yang tak berubah. */
const Row = memo(function Row({ k, selected, status, title, route, select, focus }: {
  k: string; selected: boolean; status: Status; title: string; route: string; select: (k: string | null) => void; focus: (k: string) => void;
}) {
  return (
    <li>
      <button type="button" onClick={() => { select(k); focus(k); }}
        className={`w-full rounded-lg px-3 py-2 text-left ${selected ? "bg-zinc-700 ring-1 ring-blue-500" : "bg-zinc-800"}`}>
        <span className="flex items-center justify-between gap-2">
          <span className="font-medium">{title}</span>
          <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${BADGE[status]}`}>{STATUS_LABEL[status]}</span>
        </span>
        <span className="block text-xs text-zinc-400">{route}</span>
      </button>
    </li>
  );
});
