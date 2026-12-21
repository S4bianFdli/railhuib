/*
 * Schedule-Based Simulation: posisi kereta DIHITUNG dari jadwal GAPEKA (bukan GPS).
 * Murni waktu: menentukan kereta berada di stasiun / di antara dua stasiun dan seberapa jauh (0..1) berdasarkan jam.
 */
export type SimStop = {
  seq: number;
  station: string; // ID publik stasiun
  name: string;
  lng: number | null;
  lat: number | null;
  arr: number | null; // detik hari layanan
  dep: number | null;
  m?: string | null; // id hasil pencocokan rute (usable) untuk ruas ke perhentian BERIKUTNYA; null = rute belum tervalidasi
  rev?: boolean | null; // true bila ruas ditempuh berlawanan arah dengan geometri tersimpan
};

export type TrainState =
  | { kind: "not_started" }
  | { kind: "finished" }
  | { kind: "at_station"; stopIndex: number }
  | { kind: "between"; from: number; to: number; fraction: number; timeBased: boolean };

/** Waktu acuan sebuah perhentian untuk datang/berangkat; bila salah satunya kosong dipakai yang lain. */
const arrivalOf = (s: SimStop) => s.arr ?? s.dep;
const departureOf = (s: SimStop) => s.dep ?? s.arr;

/**
 * Keadaan kereta pada detik `t` (hari layanan, boleh >86399).
 * Perhentian tanpa waktu sama sekali dilewati (tidak dipakai sebagai titik waktu); kereta di antara dua perhentian
 * bertanda waktu diinterpolasi linear terhadap waktu. `from`/`to` menunjuk indeks perhentian BERWAKTU di `stops`.
 */
export function trainStateAt(stops: SimStop[], t: number): TrainState {
  const timed = stops.map((s, i) => ({ s, i })).filter(({ s }) => arrivalOf(s) !== null);
  if (timed.length < 2) return { kind: "not_started" };
  const first = timed[0], last = timed[timed.length - 1];
  if (t < departureOf(first.s)!) return { kind: "not_started" };
  if (t > arrivalOf(last.s)!) return { kind: "finished" };
  for (let k = 0; k < timed.length; k++) {
    const cur = timed[k];
    const a = arrivalOf(cur.s)!, d = departureOf(cur.s)!;
    if (t >= a && t <= d) return { kind: "at_station", stopIndex: cur.i };
    const next = timed[k + 1];
    if (!next) break;
    const na = arrivalOf(next.s)!;
    if (t > d && t < na) return { kind: "between", from: cur.i, to: next.i, fraction: (t - d) / (na - d), timeBased: true };
  }
  return { kind: "finished" };
}
