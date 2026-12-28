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
