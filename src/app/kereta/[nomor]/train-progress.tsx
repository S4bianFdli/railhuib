"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

export type Stop = { id: string; name: string; code: string | null; arr: number | null; dep: number | null; pass: boolean };
type Props = { trainNumber: string; trainName: string | null; stops: Stop[]; operatingDays: number; validFrom: string | null; validUntil: string | null };

const hm = (s: number | null) => (s === null ? "—" : `${String(Math.floor((s % 86400) / 3600)).padStart(2, "0")}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}${s >= 86400 ? "+1" : ""}`);
const FOLLOW = "railhub-follow";

function wib(now: number) {
  const d = new Date(now + 7 * 3600_000); // WIB
  return { s: d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds(), dow: (d.getUTCDay() + 6) % 7, date: d.toISOString().slice(0, 10) };
}

/** Status dari jadwal (BUKAN GPS): belum berangkat / di antara dua stasiun / berhenti / sudah tiba. */
function progress(stops: Stop[], t: number) {
  const first = stops[0].dep ?? stops[0].arr ?? 0, last = stops[stops.length - 1].arr ?? stops[stops.length - 1].dep ?? 0;
  if (t < first) return { phase: "before" as const, idx: 0 };
  if (t > last) return { phase: "done" as const, idx: stops.length - 1 };
  for (let i = 0; i < stops.length; i++) {
    const a = stops[i].arr ?? stops[i].dep ?? 0, d = stops[i].dep ?? stops[i].arr ?? 0;
    if (t >= a && t <= d && !stops[i].pass) return { phase: "at" as const, idx: i };
    const nx = stops[i + 1];
    if (nx && t > d && t < (nx.arr ?? nx.dep ?? 0)) return { phase: "between" as const, idx: i };
  }
  return { phase: "between" as const, idx: 0 };
}

export function TrainProgress({ trainNumber, trainName, stops, operatingDays, validFrom, validUntil }: Props) {
  const [now, setNow] = useState<number | null>(null);
  const [follow, setFollow] = useState(false);
  const [perm, setPerm] = useState<string>("default");
  const [st, setSt] = useState<{ kind: string; minutes: number; note: string | null } | null>(null);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15_000);
    const t0 = setTimeout(() => {
      setNow(Date.now());
      try { setFollow((JSON.parse(localStorage.getItem(FOLLOW) ?? "[]") as string[]).includes(trainNumber)); } catch { /* abaikan */ }
      if (typeof Notification !== "undefined") setPerm(Notification.permission);
    }, 0);
    return () => { clearInterval(id); clearTimeout(t0); };
  }, [trainNumber]);

  useEffect(() => {
    let live = true;
    fetch("/api/trip-status").then((r) => (r.ok ? r.json() : null)).then((j: { data: { train_number: string; service_date: string; kind: string; minutes: number; note: string | null }[] | null } | null) => {
      if (!live || !j?.data) return;
      const today = wib(Date.now()).date;
      const m = j.data.find((x) => x.train_number === trainNumber && x.service_date === today);
      setSt(m ? { kind: m.kind, minutes: m.minutes, note: m.note } : null);
    }).catch(() => {});
    return () => { live = false; };
  }, [trainNumber]);

  const w = now === null ? null : wib(now);
  const runsToday = w ? (operatingDays & (1 << w.dow)) !== 0 && (!validFrom || w.date >= validFrom) && (!validUntil || w.date <= validUntil) : true;
  const shift = st && st.kind !== "cancelled" ? (st.kind === "delayed" ? st.minutes : -st.minutes) * 60 : 0;
  const p = useMemo(() => (w ? progress(stops, w.s - shift) : null), [w, stops, shift]);
  const label = st?.kind === "cancelled" ? "Dibatalkan hari ini" : !p ? "…" : !runsToday ? "Tidak beroperasi hari ini" : p.phase === "before" ? `Belum berangkat dari ${stops[0].name}` : p.phase === "done" ? `Sudah tiba di ${stops[stops.length - 1].name}` : p.phase === "at" ? `Berhenti di ${stops[p.idx].name}` : `Antara ${stops[p.idx].name} dan ${stops[p.idx + 1]?.name ?? "—"}`;

  // Notifikasi lokal selama halaman terbuka: berubah status/posisi → pemberitahuan peramban.
  useEffect(() => {
    if (!follow || !p || !runsToday || typeof Notification === "undefined" || Notification.permission !== "granted") return;
    const key = `${p.phase}:${p.idx}`;
    const mem = `railhub-last-${trainNumber}`;
    try {
      if (sessionStorage.getItem(mem) === key) return;
      const first = sessionStorage.getItem(mem) === null;
      sessionStorage.setItem(mem, key);
      if (!first) new Notification(`KA ${trainNumber} ${trainName ?? ""}`.trim(), { body: label });
    } catch { /* abaikan */ }
  }, [follow, p, runsToday, trainNumber, trainName, label]);

  async function toggle() {
    if (!follow && typeof Notification !== "undefined" && Notification.permission === "default") setPerm(await Notification.requestPermission());
    const next = !follow;
    setFollow(next);
    try {
      const cur = new Set(JSON.parse(localStorage.getItem(FOLLOW) ?? "[]") as string[]);
      if (next) cur.add(trainNumber); else cur.delete(trainNumber);
      localStorage.setItem(FOLLOW, JSON.stringify([...cur]));
    } catch { /* abaikan */ }
  }

  return (
    <>
      <div className="glass flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div>
          <p className="eyebrow">Status (dari jadwal)</p>
          <p className="text-base font-medium" aria-live="polite">{label}</p>
          {st && st.kind !== "cancelled" && <p className="text-xs text-amber-300">{st.kind === "delayed" ? `Terlambat ${st.minutes} menit` : `Lebih awal ${st.minutes} menit`}{st.note ? ` — ${st.note}` : ""}; jam di daftar masih jadwal asli.</p>}
        </div>
        <button type="button" onClick={toggle} className={follow ? "btn-signal" : "btn-ghost"}>{follow ? "Berhenti mengikuti" : "Ikuti kereta ini"}</button>
      </div>
      {follow && <p className="text-xs text-zinc-400">{perm === "granted" ? "Notifikasi muncul saat KA berpindah posisi, selama halaman ini terbuka di peramban Anda. Notifikasi saat peramban tertutup belum tersedia." : "Izin notifikasi belum diberikan oleh peramban; status tetap terlihat di halaman ini."}</p>}
      <ol className="glass divide-y divide-white/5">
        {stops.map((s, i) => {
          const here = p && runsToday && ((p.phase === "at" && p.idx === i) || (p.phase === "between" && p.idx === i));
          return (
            <li key={`${s.id}-${i}`} className={`flex items-center gap-3 px-4 py-2.5 text-sm ${here ? "bg-white/10" : ""}`}>
              <span className="w-24 font-mono text-xs text-zinc-400">{s.pass ? `lewat ${hm(s.dep ?? s.arr)}` : `${hm(s.arr)} / ${hm(s.dep)}`}</span>
              <Link href={`/stasiun/${s.id}`} className={s.pass ? "text-zinc-400 hover:underline" : "font-medium hover:underline"}>{s.name}{s.code ? ` (${s.code})` : ""}</Link>
              {here && p && <span className="ml-auto text-xs text-amber-300">{p.phase === "at" ? "● di sini" : "● berangkat dari sini →"}</span>}
            </li>
          );
        })}
      </ol>
    </>
  );
}
