import type * as maplibregl from "maplibre-gl";

const S = 2; // skala piksel (layar retina)

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w * S; c.height = h * S;
  const g = c.getContext("2d")!;
  g.scale(S, S);
  return { c, g };
}
function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

/** Ikon kereta (tampak depan): badan berwarna, kaca depan, lampu, roda. */
function trainIcon(color: string, ring: string) {
  const { g } = canvas(30, 30);
  g.fillStyle = ring; g.beginPath(); g.arc(15, 15, 14, 0, Math.PI * 2); g.fill();
  g.fillStyle = color; g.beginPath(); g.arc(15, 15, 12, 0, Math.PI * 2); g.fill();
  g.fillStyle = "#fff"; rr(g, 9, 7, 12, 12, 3); g.fill();
  g.fillStyle = color; rr(g, 10.5, 9, 9, 5, 1.5); g.fill();
  g.fillStyle = "#fde047"; g.beginPath(); g.arc(12, 16.5, 1.2, 0, 7); g.arc(18, 16.5, 1.2, 0, 7); g.fill();
  g.fillStyle = "#fff"; g.fillRect(9.5, 20, 3, 2); g.fillRect(17.5, 20, 3, 2);
  return g.getImageData(0, 0, 30 * S, 30 * S);
}

/** Ikon stasiun: bangunan beratap dengan palang kereta. */
function stationIcon(color: string) {
  const { g } = canvas(22, 22);
  g.fillStyle = "#111"; rr(g, 1, 1, 20, 20, 5); g.fill();
  g.fillStyle = color; rr(g, 2.2, 2.2, 17.6, 17.6, 4); g.fill();
  g.fillStyle = "#fff"; g.beginPath(); g.moveTo(11, 5); g.lineTo(18, 10); g.lineTo(4, 10); g.closePath(); g.fill();
  g.fillRect(5.5, 10.5, 11, 5.5);
  g.fillStyle = color; g.fillRect(9.8, 12, 2.4, 4);
  g.fillStyle = "#fff"; g.fillRect(4, 16.5, 14, 1.6);
  return g.getImageData(0, 0, 22 * S, 22 * S);
}

export function addMapIcons(map: maplibregl.Map) {
  const add = (id: string, img: ImageData) => { if (!map.hasImage(id)) map.addImage(id, img, { pixelRatio: S }); };
  add("icon-train", trainIcon("#dc2626", "#ffffff"));
  add("icon-train-sel", trainIcon("#1d4ed8", "#fde047"));
  add("icon-station", stationIcon("#f59e0b"));
}

function hue(s: string) { let h = 0; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; }

/**
 * Ikon lokomotif per seri (tampak samping). Tanpa livery: badan abu-abu gelap standar.
 * Berlivery: badan diberi garis warna + lencana bintang. Warna garis ditentukan dari NAMA livery (bukan warna asli livery).
 */
export function locoIcon(series: string, livery: string | null) {
  const W = 46, H = 28;
  const { g } = canvas(W, H);
  g.fillStyle = "#fff"; rr(g, 0.5, 0.5, W - 1, H - 1, 7); g.fill();
  const body = livery ? `hsl(${hue(livery)} 70% 42%)` : "#475569";
  g.fillStyle = body; rr(g, 3, 4, W - 6, 14, 4); g.fill();
  g.fillStyle = "#e2e8f0"; rr(g, 6, 6, 8, 5, 1.5); g.fill(); rr(g, W - 14, 6, 8, 5, 1.5); g.fill();
  if (livery) { g.fillStyle = "#fde047"; g.fillRect(3, 13, W - 6, 2.2); }
  g.fillStyle = "#111827"; for (const x of [10, 18, 28, 36]) { g.beginPath(); g.arc(x, 20, 2.2, 0, 7); g.fill(); }
  g.fillStyle = "#111827"; g.font = "bold 7px system-ui, sans-serif"; g.textAlign = "center";
  g.fillText(series.slice(0, 9), W / 2, 27);
  if (livery) { g.fillStyle = "#f59e0b"; g.beginPath(); g.arc(W - 5, 5, 4, 0, 7); g.fill(); g.fillStyle = "#fff"; g.font = "bold 6px system-ui"; g.fillText("★", W - 5, 7.2); }
  return g.getImageData(0, 0, W * S, H * S);
}

export function ensureLocoIcon(map: maplibregl.Map, id: string, series: string, livery: string | null) {
  if (!map.hasImage(id)) map.addImage(id, locoIcon(series, livery), { pixelRatio: S });
}

/** Ikon dari foto lokomotif (potongan bulat 40 px, bingkai kuning). Gagal memuat -> pemanggil memakai ikon seri. */
export async function ensurePhotoIcon(map: maplibregl.Map, id: string, url: string): Promise<boolean> {
  if (map.hasImage(id)) return true;
  try {
    const res = await fetch(url, { mode: "cors" });
    if (!res.ok) return false;
    const bmp = await createImageBitmap(await res.blob());
    const D = 40;
    const { g } = canvas(D + 6, D + 6);
    g.beginPath(); g.arc((D + 6) / 2, (D + 6) / 2, (D + 6) / 2 - 0.5, 0, 7); g.fillStyle = "#fbbf24"; g.fill();
    g.save(); g.beginPath(); g.arc((D + 6) / 2, (D + 6) / 2, D / 2, 0, 7); g.clip();
    const k = Math.max(D / bmp.width, D / bmp.height);
    g.drawImage(bmp, (D + 6) / 2 - (bmp.width * k) / 2, (D + 6) / 2 - (bmp.height * k) / 2, bmp.width * k, bmp.height * k);
    g.restore();
    map.addImage(id, g.getImageData(0, 0, (D + 6) * S, (D + 6) * S), { pixelRatio: S });
    return true;
  } catch { return false; }
}
