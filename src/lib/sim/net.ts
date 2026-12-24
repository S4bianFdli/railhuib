// Utilitas jaringan klien simulasi (murni; dapat diuji tanpa peramban).
/** Jeda tunggu coba-ulang: 5 dtk, 10, 20, 40, maks 60 (eksponensial); menghormati Retry-After (maks 60 dtk). */
export function backoffMs(failures: number, retryAfterS?: number | null): number {
  const base = Math.min(60_000, 5_000 * 2 ** Math.max(0, failures - 1));
  const ra = retryAfterS && retryAfterS > 0 ? Math.min(60_000, retryAfterS * 1000) : 0;
  return Math.max(base, ra);
}
/** fetch dengan batas waktu + pembatalan dari controller; melempar HttpError bila status bukan 2xx. */
export class HttpError extends Error { constructor(public status: number, public retryAfterS: number | null) { super(String(status)); } }
