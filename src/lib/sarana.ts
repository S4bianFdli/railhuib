/** Penguraian nomor sarana yang diketik pengguna, mis. "CC 204 03 01 PWT" atau "204 03 01 PWT". Tidak mengarang: hanya mengurai teks. */
export type ParsedUnit = { unit: string; cls: string | null; depot: string | null; assumedPrefix: boolean };

export function parseUnit(raw: string): ParsedUnit | null {
  const s = raw.toUpperCase().replace(/^LOK(OMOTIF)?\s+/, "").replace(/[^A-Z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  if (s.length < 2) return null;
  const toks = s.split(" ");
  let depot: string | null = null;
  const last = toks[toks.length - 1];
  if (toks.length > 1 && /^[A-Z]{2,4}$/.test(last) && !/^(CC|BB|CD|DH|KRL|KRD|KRDE)$/.test(last)) { depot = last; toks.pop(); }
  let assumed = false;
  // Lokomotif diesel-elektrik seri 2xx berkode CC dan 3xx berkode BB (konvensi PT KAI); seri lain dibiarkan apa adanya.
  if (/^\d{3}$/.test(toks[0])) {
    if (toks[0][0] === "2") { toks.unshift("CC"); assumed = true; }
    else if (toks[0][0] === "3") { toks.unshift("BB"); assumed = true; }
  }
  const unit = toks.join(" ");
  const cls = /^[A-Z]{1,4}$/.test(toks[0]) && toks[1] && /^\d{3}$/.test(toks[1]) ? `${toks[0]} ${toks[1]}` : null;
  return { unit, cls, depot, assumedPrefix: assumed };
}

export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
/** Kunci ikon peta: seri + livery (bila ada). */
export const iconKey = (cls: string, livery: string | null) => `loco-${slug(cls)}${livery ? `-${slug(livery)}` : ""}`;
