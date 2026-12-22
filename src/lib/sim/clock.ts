/*
 * Jam simulasi: waktu simulasi berjalan mengikuti waktu nyata × kecepatan, bisa dijeda, diubah, dan kembali ke "sekarang".
 * Satu-satunya sumber waktu untuk seluruh kereta, sehingga semua entitas selalu sinkron. Murni (sumber waktu nyata dapat disuntikkan).
 * Zona waktu acuan GAPEKA: WIB (UTC+7, tanpa DST).
 */
const WIB_MS = 7 * 3600_000;

export type WibParts = { date: string; s: number; dow: number }; // dow: 0 = Senin
export function wibParts(ms: number): WibParts {
  const d = new Date(ms + WIB_MS);
  const p = (n: number) => String(n).padStart(2, "0");
  return {
    date: `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`,
    s: d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds(),
    dow: (d.getUTCDay() + 6) % 7,
  };
}
/** ms epoch untuk tanggal "YYYY-MM-DD" dan jam WIB. */
export function fromWib(date: string, hh = 0, mm = 0, ss = 0): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new Error("Tanggal harus YYYY-MM-DD");
  return Date.UTC(+m[1], +m[2] - 1, +m[3], hh, mm, ss) - WIB_MS;
}
export const dayStartMs = (date: string) => fromWib(date, 0, 0, 0);
export const fmtHms = (s: number) => {
  const x = ((Math.floor(s) % 86400) + 86400) % 86400, p = (n: number) => String(n).padStart(2, "0");
  return `${p(Math.floor(x / 3600))}:${p(Math.floor((x % 3600) / 60))}:${p(x % 60)}`;
};

export const SPEEDS = [1, 10, 60, 300] as const;

export class SimClock {
  private anchorReal: number;
  private anchorSim: number;
  private _speed = 1;
  private _playing = true;
  private _live = true;
  constructor(private realNow: () => number = Date.now, initialSimMs?: number) {
    this.anchorReal = realNow();
    this.anchorSim = initialSimMs ?? this.anchorReal;
    this._live = initialSimMs === undefined;
  }
  /** Waktu simulasi (ms epoch). */
  now(): number {
    if (!this._playing) return this.anchorSim;
    return this.anchorSim + (this.realNow() - this.anchorReal) * this._speed;
  }
  get speed() { return this._speed; }
  get playing() { return this._playing; }
  /** true hanya bila jam mengikuti waktu nyata 1× tanpa jeda dan tanpa lompatan. */
  get live() { return this._live && this._playing && this._speed === 1; }
  private rebase() { this.anchorSim = this.now(); this.anchorReal = this.realNow(); }
  setSpeed(x: number) {
    if (!(x > 0)) throw new Error("Kecepatan harus > 0");
    this.rebase(); this._speed = x; if (x !== 1) this._live = false; // kontinu: waktu tidak melompat
  }
  play() { if (this._playing) return; this.anchorReal = this.realNow(); this._playing = true; }
  pause() { if (!this._playing) return; this.rebase(); this._playing = false; this._live = false; }
  toggle() { if (this._playing) this.pause(); else this.play(); }
  /** Lompat ke waktu tertentu (status jeda/kecepatan dipertahankan). */
  setTime(simMs: number) { this.anchorSim = simMs; this.anchorReal = this.realNow(); this._live = false; }
  goLive() { this.anchorSim = this.realNow(); this.anchorReal = this.anchorSim; this._speed = 1; this._playing = true; this._live = true; }
}
