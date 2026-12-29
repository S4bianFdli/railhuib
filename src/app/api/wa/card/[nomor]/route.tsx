import { ImageResponse } from "next/og";
import type { NextRequest } from "next/server";
import { summarize, type TripRow } from "@/lib/wa/bot";
import { createClient } from "@/lib/supabase/server";

/** GET /api/wa/card/[nomor] — kartu status KA (PNG) untuk dikirim bot WhatsApp. Publik; hanya data GAPEKA/ status publik. */
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/wa/card/[nomor]">) {
  const { nomor } = await ctx.params;
  if (!/^[A-Za-z0-9]{1,6}$/.test(nomor)) return new Response("Bad request", { status: 400 });
  const supabase = await createClient();
  const { data } = await supabase.rpc("train_schedule" as never, { p_number: nomor } as never);
  const { data: st } = await supabase.rpc("trip_status_today" as never);
  const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  const ov = ((st as { train_number: string; service_date: string; kind: string; minutes: number; note: string | null }[] | null) ?? []).find((x) => x.train_number === nomor && x.service_date === today) ?? null;
  const s = summarize((data as unknown as TripRow[]) ?? [], ov, Date.now());
  const bad = ov?.kind === "cancelled", warn = !!ov;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 48, background: "linear-gradient(135deg,#0b1220,#16233b)", color: "#f8fafc", fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 26, color: "#fbbf24" }}><span>RAILHUB</span><span>{s ? "Status dari jadwal GAPEKA" : ""}</span></div>
        {s ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ fontSize: 64, fontWeight: 700 }}>KA {s.number}</div>
            <div style={{ fontSize: 34, color: "#cbd5e1" }}>{s.name ?? ""} {s.from} → {s.to}</div>
            <div style={{ fontSize: 38, color: bad ? "#f87171" : "#4ade80" }}>{s.label}</div>
            {s.next && <div style={{ fontSize: 30 }}>Berikutnya: {s.next.name} · {s.next.time}</div>}
            {warn && s.delay && <div style={{ fontSize: 30, color: bad ? "#f87171" : "#fbbf24" }}>{s.delay}</div>}
          </div>
        ) : (
          <div style={{ fontSize: 44 }}>KA {nomor} tidak ada di GAPEKA aktif</div>
        )}
        <div style={{ fontSize: 22, color: "#94a3b8" }}>Bukan GPS · jadwal lengkap di situs RailHub</div>
      </div>
    ),
    { width: 1000, height: 520, headers: { "Cache-Control": "public, max-age=30, s-maxage=30" } },
  );
}
