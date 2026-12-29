/**
 * Pengurai teks saluran/grup WhatsApp menjadi KANDIDAT sensus (nomor KA + nomor lokomotif).
 * Hanya mengekstrak yang tertulis; tidak menebak. Hasil harus ditinjau admin sebelum disimpan.
 */
export type WaCandidate = { raw: string; trainNumber: string; unit: string; cls: string; depot: string | null; observedOn: string; position: string | null };

const UNIT_RE = /\b(CC|BB|CD|DH)\s?-?(\d{3})\s?-?(\d{2})\s?-?(\d{2})(?:\s*[(\[]?\s*([A-Z]{2,4})\s*[)\]]?)?/i;
const TRAIN_RE = /\bKA\.?\s*(?:[A-Za-z][\w .-]{0,30}?\s)?(\d{1,4})\b/i;
const DATE_RE = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/;
const NOT_DEPOT = new Set(["KA", "DAN", "YANG", "DARI", "UNIT"]);

function iso(d: number, m: number, y: number) {
  const yy = y < 100 ? 2000 + y : y;
  const dt = new Date(Date.UTC(yy, m - 1, d));
  return dt.getUTCFullYear() === yy && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? dt.toISOString().slice(0, 10) : null;
}

export function parseWaText(text: string, today: string): WaCandidate[] {
  const out: WaCandidate[] = [];
  const seen = new Set<string>();
  let ctxDate = today;
  let last: WaCandidate | null = null;
  for (const line of text.split(/\r?\n/)) {
    const l = line.trim();
    if (!l) continue;
    // "Pcc : Merapat Walikukun {08.34}" = posisi terakhir kereta (melekat pada kandidat sebelumnya)
    const pcc = /^[*_\s]*pcc\s*:\s*(.+?)\s*$/i.exec(l);
    if (pcc && last) { last.position = pcc[1].replace(/[*_]/g, "").replace(/\{([^}]*)\}/, "($1)").trim().slice(0, 120); continue; }
    const dm = DATE_RE.exec(l);
    if (dm) { const d = iso(Number(dm[1]), Number(dm[2]), Number(dm[3])); if (d) ctxDate = d; }
    const u = UNIT_RE.exec(l);
    if (!u) continue;
    const tr = TRAIN_RE.exec(l.replace(u[0], " "));
    if (!tr) continue;
    const depotRaw = u[5]?.toUpperCase();
    const depot = depotRaw && !NOT_DEPOT.has(depotRaw) ? depotRaw : null;
    const cls = `${u[1].toUpperCase()} ${u[2]}`;
    const unit = `${cls} ${u[3]} ${u[4]}`;
    const key = `${tr[1]}|${unit}|${ctxDate}`;
    if (seen.has(key)) continue;
    seen.add(key);
    last = { raw: l.slice(0, 200), trainNumber: tr[1], unit, cls, depot, observedOn: ctxDate, position: null };
    out.push(last);
  }
  return out;
}
