"use client";
import { useCallback, useEffect, useMemo, useState } from "react";

type Seg = { id: string; reasons: string; review_status: string; infra_class: string; length_m: number; geojson: { type: string; coordinates: [number, number][] } };
type Area = { name: string; bbox: [number, number, number, number] };
const AREAS: Area[] = [{ name: "Purwosari–Wonogiri (Batara Kresna)", bbox: [110.78, -7.82, 110.93, -7.55] }];
const COLOR: Record<string, string> = { none: "#fbbf24", approved: "#34d399", excluded: "#6b7280" };

export function RelReview() {
  const [area, setArea] = useState(AREAS[0]);
  const [segs, setSegs] = useState<Seg[]>([]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [w, s, e, n] = area.bbox;
    const r = await fetch(`/api/admin/tracks/review?west=${w}&south=${s}&east=${e}&north=${n}`);
    if (!r.ok) return setMsg({ ok: false, text: "Gagal memuat segmen." });
    setSegs(((await r.json()) as { data: Seg[] }).data ?? []);
  }, [area]);
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);

  async function decide(decision: "approved" | "excluded" | "none") {
    if (!sel.size) return;
    if (decision === "approved" && !confirm(`Setujui ${sel.size} segmen sebagai jalur yang boleh dilalui kereta? Pastikan bentuknya sesuai rel asli.`)) return;
    setBusy(true); setMsg(null);
    const r = await fetch("/api/admin/tracks/review", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: [...sel], decision }) });
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: "Gagal menyimpan keputusan." });
    setMsg({ ok: true, text: `Tersimpan untuk ${sel.size} segmen. Lanjutkan: /admin/tracks → Analisis → Promosikan, lalu /admin/routes → cocokkan rute.` });
    setSel(new Set()); void load();
  }

  const view = useMemo(() => {
    const pts = segs.flatMap((s) => s.geojson.coordinates);
    if (!pts.length) return null;
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const W = 600, H = 420, k = Math.min(W / (x1 - x0 || 1), H / (y1 - y0 || 1)) * 0.92;
    const px = (x: number) => 20 + (x - x0) * k, py = (y: number) => H - 20 - (y - y0) * k;
    return { W, H, path: (s: Seg) => s.geojson.coordinates.map((c, i) => `${i ? "L" : "M"}${px(c[0]).toFixed(1)},${py(c[1]).toFixed(1)}`).join("") };
  }, [segs]);

  const toggle = (id: string) => setSel((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const km = (m: number) => (m / 1000).toFixed(1);

  return (
    <div className="flex flex-col gap-4 text-sm">
      <p className="text-zinc-400">Segmen rel dari OSM yang ditahan sistem karena komponennya tidak punya jalur &quot;main&quot; (umumnya lintas cabang). Menyetujui = Anda menyatakan bentuknya sesuai rel asli. Peta di bawah tanpa latar; periksa juga di Peta utama. Kuning = menunggu, hijau = disetujui, abu = dikecualikan.</p>
      <select className="input-glass" value={area.name} onChange={(e) => setArea(AREAS.find((a) => a.name === e.target.value) ?? AREAS[0])}>{AREAS.map((a) => <option key={a.name}>{a.name}</option>)}</select>
      {view && (
        <svg viewBox={`0 0 ${view.W} ${view.H}`} className="w-full rounded-lg border border-zinc-700 bg-zinc-950" role="img" aria-label="Pratinjau segmen rel">
          {segs.map((s) => <path key={s.id} d={view.path(s)} fill="none" stroke={sel.has(s.id) ? "#38bdf8" : COLOR[s.review_status] ?? "#fbbf24"} strokeWidth={sel.has(s.id) ? 4 : 2.5} strokeLinecap="round" />)}
        </svg>
      )}
      <div className="flex flex-wrap gap-2">
        <button className="btn-ghost" onClick={() => setSel(new Set(segs.map((s) => s.id)))}>Pilih semua</button>
        <button className="btn-ghost" onClick={() => setSel(new Set())}>Kosongkan</button>
        <button className="btn-signal" disabled={busy || !sel.size} onClick={() => void decide("approved")}>Setujui ({sel.size})</button>
        <button className="btn-ghost" disabled={busy || !sel.size} onClick={() => void decide("excluded")}>Kecualikan</button>
        <button className="btn-ghost" disabled={busy || !sel.size} onClick={() => void decide("none")}>Batalkan keputusan</button>
      </div>
      {msg && <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-green-300" : "text-red-300"}>{msg.text}</p>}
      <ul className="flex flex-col gap-1.5">
        {segs.length === 0 && <li className="text-zinc-500">Tidak ada segmen yang menunggu tinjauan di area ini.</li>}
        {segs.map((s) => (
          <li key={s.id} className="glass flex items-center gap-3 px-3 py-2">
            <input type="checkbox" checked={sel.has(s.id)} onChange={() => toggle(s.id)} aria-label={`Pilih segmen ${s.id.slice(0, 8)}`} />
            <span className="font-mono text-xs">{s.id.slice(0, 8)}</span>
            <span>{km(s.length_m)} km</span>
            <span className="text-zinc-500">{s.infra_class} · {s.reasons || "—"}</span>
            <span className="ml-auto rounded px-2 py-0.5 text-xs" style={{ background: "#0006", color: COLOR[s.review_status] }}>{s.review_status === "none" ? "menunggu" : s.review_status}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
