/** Logika status KA dari jadwal (BUKAN GPS), dipakai halaman /kereta dan bot WhatsApp. */
export type Stop = { id: string; name: string; code: string | null; arr: number | null; dep: number | null; pass: boolean };
export type Phase = "before" | "at" | "between" | "done";

export const hm = (s: number | null) => (s === null ? "—" : `${String(Math.floor((s % 86400) / 3600)).padStart(2, "0")}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}${s >= 86400 ? "+1" : ""}`);

export function wib(now: number) {
  const d = new Date(now + 7 * 3600_000);
  return { s: d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds(), dow: (d.getUTCDay() + 6) % 7, date: d.toISOString().slice(0, 10) };
}

export function progress(stops: Stop[], t: number): { phase: Phase; idx: number } {
  const first = stops[0].dep ?? stops[0].arr ?? 0, last = stops[stops.length - 1].arr ?? stops[stops.length - 1].dep ?? 0;
  if (t < first) return { phase: "before", idx: 0 };
  if (t > last) return { phase: "done", idx: stops.length - 1 };
  for (let i = 0; i < stops.length; i++) {
    const a = stops[i].arr ?? stops[i].dep ?? 0, d = stops[i].dep ?? stops[i].arr ?? 0;
    if (t >= a && t <= d && !stops[i].pass) return { phase: "at", idx: i };
    const nx = stops[i + 1];
    if (nx && t > d && t < (nx.arr ?? nx.dep ?? 0)) return { phase: "between", idx: i };
  }
  return { phase: "between", idx: 0 };
}

export type Override = { kind: string; minutes: number; note: string | null } | null;

export function describe(stops: Stop[], nowS: number, ov: Override, runsToday: boolean) {
  const shift = ov && ov.kind !== "cancelled" ? (ov.kind === "delayed" ? ov.minutes : -ov.minutes) * 60 : 0;
  const p = progress(stops, nowS - shift);
  const label = ov?.kind === "cancelled" ? "Dibatalkan hari ini"
    : !runsToday ? "Tidak beroperasi hari ini"
    : p.phase === "before" ? `Belum berangkat dari ${stops[0].name}`
    : p.phase === "done" ? `Sudah tiba di ${stops[stops.length - 1].name}`
    : p.phase === "at" ? `Berhenti di ${stops[p.idx].name}`
    : `Antara ${stops[p.idx].name} dan ${stops[p.idx + 1]?.name ?? "—"}`;
  const nextIdx = p.phase === "before" ? 0 : p.phase === "at" ? Math.min(p.idx + 1, stops.length - 1) : p.phase === "between" ? p.idx + 1 : -1;
  let next: { name: string; time: string } | null = null;
  if (runsToday && ov?.kind !== "cancelled" && nextIdx >= 0) {
    for (let i = nextIdx; i < stops.length; i++) if (!stops[i].pass) { const tt = stops[i].arr ?? stops[i].dep; next = { name: stops[i].name, time: hm(tt === null ? null : tt + shift) }; break; }
  }
  return { label, phase: p.phase, idx: p.idx, next };
}

export function delayText(ov: Override): string | null {
  if (!ov) return null;
  if (ov.kind === "cancelled") return `Dibatalkan${ov.note ? ` — ${ov.note}` : ""}`;
  return `${ov.kind === "delayed" ? "Terlambat" : "Lebih awal"} ${ov.minutes} menit${ov.note ? ` — ${ov.note}` : ""}`;
}
