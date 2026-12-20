/*
 * Pemeriksaan kecocokan nama stasiun saat perhentian dirujuk lewat KODE ("code:TES").
 * Tujuan: kode yang sama dipakai stasiun berbeda (mis. JIS = Jakarta International Stadium vs Jetis) tidak boleh
 * diam-diam menempel ke stasiun yang salah. Longgar untuk variasi ejaan/sebutan lama, ketat untuk nama yang jelas berbeda.
 */
const GENERIC = new Set(["stasiun", "kota", "baru", "bandara", "international", "kereta", "api"]);

function strip(s: string) {
  return s
    .replace(/\[.*?\]/g, " ")
    .replace(/\bd\.h\..*$/i, " ") // "d.h." = dahulu bernama
    .replace(/\(.*?\)/g, " ")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
const squash = (s: string) => s.replace(/ /g, "");

function lev(a: string, b: string) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)] as number[]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}

export function namesCompatible(sourceName: string, dbNames: (string | null | undefined)[]): boolean {
  const a = strip(sourceName);
  if (!a) return false;
  const sa = squash(a);
  const ta = a.split(" ").filter((t) => t.length >= 5 && !GENERIC.has(t));
  for (const raw of dbNames) {
    if (!raw) continue;
    const b = strip(raw);
    if (!b) continue;
    const sb = squash(b);
    if (sa === sb || sa.includes(sb) || sb.includes(sa)) return true;
    if (1 - lev(sa, sb) / Math.max(sa.length, sb.length) >= 0.8) return true;
    const tb = new Set(b.split(" "));
    if (ta.some((t) => tb.has(t))) return true;
  }
  return false;
}
