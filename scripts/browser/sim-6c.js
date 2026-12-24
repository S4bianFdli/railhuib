/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/no-unused-vars */
const { chromium } = require('playwright');
const res = []; const ok = (n, v, x = '') => { res.push(v); console.log((v ? 'PASS ' : 'FAIL ') + n + (x ? '  [' + x + ']' : '')); };
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 1200, height: 800 } }); const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(() => { try { localStorage.setItem('railhub.lite', '0'); } catch {} }); // uji penanda berlabel (mode normal); mode Lite diuji di sim-6d.js
  const stn = (id, name, lng, lat) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lng, lat] }, properties: { id, name, code: id.slice(-3), province: null, status: null, verification: 'unverified' } });
  const S = [stn('STA-0001', 'Uji A', 107.0, -7.0)];
  const stop = (seq, id, name, lng, lat, arr, dep, m, rev) => ({ seq, station: id, name, lng, lat, arr, dep, m: m ?? null, rev: rev ?? null });
  const H = (h, m = 0) => h * 3600 + m * 60;
  const M1 = 'aaaaaaaa-0000-0000-0000-000000000001', M2 = 'aaaaaaaa-0000-0000-0000-000000000011', M3 = 'aaaaaaaa-0000-0000-0000-000000000021';
  const jv = (id, n, nm, off, m1, m2, region = 'Jawa') => ({ id, n, nm, c: 'Eksekutif', r: region, b: 0, stops: [
    stop(1, 'STA-0001', 'Uji A', 107.0, -7.0, null, H(10) + off, m1), stop(2, 'STA-0002', 'Uji B', 107.01, -7.0, H(10, 30) + off, H(10, 40) + off, m2), stop(3, 'STA-0003', 'Uji C', 107.02, -7.0, H(11, 30) + off, null)] });
  const trips = [
    jv('t10', '10', 'Java Valid', 0, M1, M2),
    jv('t11', '11', 'Java SamaJalur', 300, M1, M2),
    jv('t12', '12', 'Java TanpaRute', 0, null, null),
    { id: 't20', n: '20', nm: 'Sumatra Valid', c: 'Ekonomi', r: 'Sumatra', b: 0, stops: [stop(1, 'STA-0101', 'Medan', 98.67, 3.59, null, H(10), M3), stop(2, 'STA-0102', 'Tebing Tinggi', 98.7, 3.59, H(12), null)] },
    { id: 't30', n: '30', nm: 'Malam Lintas', c: 'Ekonomi', r: 'Jawa', b: 0, night: true, stops: [stop(1, 'STA-0001', 'Uji A', 107.0, -7.0, null, H(23), M1), stop(2, 'STA-0002', 'Uji B', 107.01, -7.0, H(25), null)] },
  ];
  const geoms = { [M1]: [[107.0, -7.0], [107.005, -7.01], [107.01, -7.0]], [M2]: [[107.01, -7.0], [107.015, -7.01], [107.02, -7.0]], [M3]: [[98.67, 3.59], [98.685, 3.61], [98.7, 3.59]] };
  const j = (r, o, st = 200) => r.fulfill({ status: st, contentType: 'application/json', body: JSON.stringify(o) });
  const geoCalls = []; const winCalls = [];
  await p.route('**/*', r => { const u = r.request().url(); if (u.includes('tile.openstreetmap.org')) return r.abort(); return r.continue(); });
  await p.route('**/api/stations/geojson', r => j(r, { type: 'FeatureCollection', features: S }));
  await p.route('**/api/tracks/geojson*', r => j(r, { type: 'FeatureCollection', features: [] }));
  await p.route('**/api/gapeka/active', r => j(r, { active: { name: 'Uji', gapeka_label: 'GAPEKA Uji', effective_from: '2026-12-01', effective_until: null, tripCount: 5 } }));
  await p.route('**/api/gapeka/window*', r => {
    const u = new URL(r.request().url()).searchParams; const s = +u.get('s'), ahead = +u.get('ahead'), back = +u.get('back');
    winCalls.push({ s: u.get('s'), d: u.get('d'), ahead, back });
    const out = []; const st = [], si = new Map(), legs = [], li = new Map();
    const sidx = x => { if (!si.has(x.station)) { si.set(x.station, st.length); st.push([x.station, x.name, x.lng, x.lat]); } return si.get(x.station); };
    const lidx = m => { if (!m) return null; if (!li.has(m)) { li.set(m, legs.length); legs.push(m); } return li.get(m); };
    for (const t of trips) {
      const times = t.stops.flatMap(x => [x.arr, x.dep]).filter(x => x !== null);
      const t0 = Math.min(...times), t1 = Math.max(...times);
      const bases = t.night ? [0, 86400] : [0];
      for (const base of bases) { const now = s + base; if (t1 >= now - back && t0 <= now + ahead) {
        const stops = t.night ? t.stops.map((x, i) => i ? { ...x, arr: 90000 } : x) : t.stops;
        out.push({ id: t.id, n: t.n, nm: t.nm, c: t.c, r: t.r, b: base, s: stops.map(x => { const l = lidx(x.m); return [sidx(x), x.arr, x.dep, l, l === null ? 0 : 0]; }) }); } }
    }
    return j(r, { v: 2, total: out.length, truncated: false, st, legs, trips: out });
  });
  await p.route('**/api/routes/geometry*', r => { const ids = new URL(r.request().url()).searchParams.get('ids').split(','); geoCalls.push(...ids); const routes = {}; for (const id of ids) if (geoms[id]) routes[id] = { c: geoms[id], a: 'x', b: 'y' }; j(r, { routes }); });
  await p.goto('http://localhost:3100/map'); await p.waitForSelector('[role=tab]');
  await p.click('[role=tab]:has-text("Stasiun")'); await p.fill('[aria-label="Cari stasiun"]', 'Uji A');
  await p.click('aside >> text=Uji A'); await p.waitForTimeout(2000);
  await p.click('[role=tab]:has-text("Kereta")'); await p.waitForTimeout(1500);

  const setClock = async (date, time) => { await p.fill('[aria-label="Tanggal simulasi"]', date); await p.fill('[aria-label="Jam simulasi (WIB)"]', time); await p.click('button:has-text("Terapkan")'); await p.waitForTimeout(1800); };
  const clockTxt = async () => (await p.locator('[data-testid=sim-clock]').innerText());
  const rowOf = async (n) => (await p.locator('[aria-label="Daftar kereta"] li', { hasText: `KA ${n} ·` }).first().innerText().catch(() => '')).replace(/\n/g, ' | ');
  const markers = async () => p.locator('.maplibregl-marker').evaluateAll(els => els.map(e => e.textContent));

  // 1. kontrol: jeda lalu atur tanggal+jam
  await p.click('button[aria-label="Jeda"]');
  await setClock('2026-12-23', '10:20:00');
  let c = await clockTxt(); ok('tanggal & jam simulasi bisa diatur, jeda', c.includes('2026-12-23 10:20:00') && c.includes('jeda'), c);
  let r10 = await rowOf(10), r11 = await rowOf(11), r12 = await rowOf(12), r20 = await rowOf(20);
  ok('KA 10 dalam perjalanan', r10.includes('Dalam perjalanan'), r10);
  ok('KA 11 (jalur sama) dalam perjalanan', r11.includes('Dalam perjalanan'), r11);
  ok('KA 12 tanpa rute -> Rute belum terselesaikan', r12.includes('Rute belum terselesaikan'), r12);
  ok('KA 20 Sumatra terdaftar', r20.includes('Dalam perjalanan'), r20);
  let m = await markers();
  ok('KA 10 dan KA 11 digambar (jalur sama, tanpa duplikat)', m.filter(t => t.includes('Java Valid')).length === 1 && m.filter(t => t.includes('SamaJalur')).length === 1, JSON.stringify(m));
  ok('KA tanpa rute tidak digambar', !m.some(t => t.includes('TanpaRute')));
  const y = async (s) => { const bb = await p.locator('.maplibregl-marker', { hasText: s }).first().boundingBox(); return bb && bb.y + bb.height / 2; };
  const x10 = await p.locator('.maplibregl-marker', { hasText: 'Java Valid' }).first().boundingBox(), x11 = await p.locator('.maplibregl-marker', { hasText: 'SamaJalur' }).first().boundingBox();
  ok('dua KA satu jalur di posisi berbeda sesuai jam masing-masing', x10 && x11 && Math.abs(x10.x - x11.x) > 3, `${x10 && x10.x.toFixed(0)} vs ${x11 && x11.x.toFixed(0)}`);
  await p.screenshot({ path: process.argv[2] });

  // 2. di stasiun (dwell)
  await setClock('2026-12-23', '10:35:00');
  r10 = await rowOf(10); ok('KA 10 berhenti di stasiun pada 10:35', r10.includes('Di stasiun'), r10);
  // 3. selesai
  await setClock('2026-12-23', '11:40:00');
  r10 = await rowOf(10); ok('KA 10 selesai setelah 11:30 (dalam jendela belakang)', r10.includes('Selesai'), r10);
  // 4. belum berangkat
  await setClock('2026-12-23', '09:55:00');
  r10 = await rowOf(10); ok('KA 10 terjadwal sebelum 10:00', r10.includes('Terjadwal'), r10);
  // 5. kecepatan 60x dan sinkron
  await setClock('2026-12-23', '10:00:00');
  await p.selectOption('[aria-label="Kecepatan simulasi"]', '60'); await p.click('button[aria-label="Putar"]');
  const t0 = Date.now(); await p.waitForTimeout(4000);
  c = await clockTxt(); const mm = /10:(\d\d):(\d\d)/.exec(c); const advanced = mm ? +mm[1] * 60 + +mm[2] : 0;
  ok('60×: 4 dtk nyata ≈ 4 mnt simulasi', advanced >= 180 && advanced <= 330, c);
  await p.click('button[aria-label="Jeda"]'); const f1 = await clockTxt(); await p.waitForTimeout(1500); const f2 = await clockTxt();
  ok('jeda membekukan waktu', f1 === f2, f1);
  ok('permintaan jendela tidak berlebihan', winCalls.length <= 8, `${winCalls.length} panggilan`);
  ok('lebar jendela maju mengikuti kecepatan (≥7200 dtk di 60×)', winCalls.some(w => w.ahead >= 7200));
  // 6. detail + rute
  await setClock('2026-12-23', '10:20:00');
  await p.locator('[aria-label="Daftar kereta"] li', { hasText: 'KA 10 ·' }).first().locator('button').click(); await p.waitForTimeout(1500);
  const det = (await p.locator('section[aria-label="Detail kereta"]').innerText()).replace(/\n/g, ' | ');
  ok('detail: asal, tujuan, sebelumnya, berikutnya', det.includes('Uji A') && det.includes('Uji C') && /Stasiun sebelumnya \| Uji A/.test(det) && /Stasiun berikutnya \| Uji B/.test(det), det);
  ok('detail menyebut bukan GPS', det.includes('bukan GPS'));
  ok('geometri semua ruas KA terpilih dimuat untuk rute lengkap', geoCalls.includes(M1) && geoCalls.includes(M2));
  const lineCount = await p.evaluate(() => 0); // sumber peta tak terjangkau dari luar; diverifikasi lewat piksel pada screenshot
  await p.screenshot({ path: process.argv[3] });
  // 7. KA tak berrute
  await p.locator('[aria-label="Daftar kereta"] li', { hasText: 'KA 12 ·' }).first().locator('button').click(); await p.waitForTimeout(800);
  const det12 = await p.locator('section[aria-label="Detail kereta"]').innerText();
  ok('KA 12: alasan ditampilkan, tanpa posisi pasti', det12.includes('Alasan:') && det12.includes('belum dicocokkan'), det12.replace(/\n/g, ' | ').slice(0, 200));
  await p.click('button[aria-label="Tutup detail"]');
  // 8. cari & filter
  await p.fill('[aria-label="Cari kereta"]', 'medan'); await p.waitForTimeout(300);
  ok('cari asal "medan" -> hanya KA 20', (await p.locator('[aria-label="Daftar kereta"] li').count()) === 1 && (await rowOf(20)).includes('Sumatra Valid'));
  await p.fill('[aria-label="Cari kereta"]', ''); await p.selectOption('[aria-label="Filter wilayah"]', 'Sumatra'); await p.waitForTimeout(300);
  ok('filter wilayah Sumatra', (await p.locator('[aria-label="Daftar kereta"] li').count()) === 1);
  await p.selectOption('[aria-label="Filter wilayah"]', 'all'); await p.selectOption('[aria-label="Filter status"]', 'unresolved_route'); await p.waitForTimeout(300);
  ok('filter status Rute belum terselesaikan -> KA 12', (await rowOf(12)).includes('TanpaRute') && (await p.locator('[aria-label="Daftar kereta"] li').count()) === 1);
  await p.selectOption('[aria-label="Filter status"]', 'all');
  // 9. Sumatra: pilih -> peta pindah dan KA digambar
  await p.locator('[aria-label="Daftar kereta"] li', { hasText: 'KA 20 ·' }).first().locator('button').click(); await p.waitForTimeout(3000);
  m = await markers(); ok('KA Sumatra digambar setelah dipilih (peta berpindah)', m.some(t => t.includes('Sumatra Valid')), JSON.stringify(m));
  await p.screenshot({ path: process.argv[4] });
  await p.click('button[aria-label="Tutup detail"]');
  // 10. lintas tengah malam
  await setClock('2026-12-24', '00:30:00');
  const r30 = await rowOf(30); ok('KA lintas tengah malam (dari hari layanan kemarin) tampil', r30.includes('Malam Lintas') && r30.includes('Dalam perjalanan'), r30);
  // 11. luar masa berlaku
  await setClock('2026-11-15', '10:20:00');
  const stx = await p.locator('[role=status]').first().innerText();
  ok('di luar masa berlaku dataset -> Data tidak tersedia', stx.includes('Data tidak tersedia') && (await rowOf(10)).includes('Data tidak tersedia'), stx.replace(/\n/g, ' | '));
  m = await markers(); ok('tidak ada posisi digambar bila data tak tersedia', m.filter(t => t.startsWith('KA')).length === 0);
  // 12. kembali ke waktu nyata
  await p.click('button:has-text("Sekarang")'); await p.waitForTimeout(1500);
  c = await clockTxt(); ok('tombol Sekarang -> waktu nyata 1×', c.includes('waktu nyata') && c.includes('1×'), c);
  ok('tidak ada label "terlambat" di UI', !(await p.locator('aside').innerText()).toLowerCase().includes('terlambat') || (await p.locator('aside').innerText()).toLowerCase().includes('tidak ada status keterlambatan'));
  ok('tidak ada galat halaman', errs.length === 0, JSON.stringify(errs));
  console.log(`\n${res.filter(Boolean).length}/${res.length} lulus`); await b.close(); process.exit(res.every(Boolean) ? 0 : 1);
})();
