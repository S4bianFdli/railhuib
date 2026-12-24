/* eslint-disable @typescript-eslint/no-require-imports */
// Phase 6D — benchmark & uji keandalan simulasi di Chromium dengan EMULASI perangkat rendah (CPU throttle, jaringan lambat, viewport/UA mobile).
// BUKAN perangkat Android nyata: GPU = SwiftShader (software), CPU server sandbox. Angka = indikasi relatif sebelum/sesudah optimasi.
// Pakai: N=300 CPU=6 NET=slow node scripts/browser/sim-6d.js  (server: next start -p 3100)
const { chromium } = require('playwright');
const N = +(process.env.N || 300), CPU = +(process.env.CPU || 6), NET = process.env.NET || 'slow', LITE = process.env.LITE;
const res = []; const ok = (n, v, x = '') => { res.push(v); console.log((v ? 'PASS ' : 'FAIL ') + n + (x ? '  [' + x + ']' : '')); };
const H = (h, m = 0) => h * 3600 + m * 60;
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-precise-memory-info'] });
  const ctx = await b.newContext({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 11; SM-A022F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36' });
  const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('Performance.enable'); await cdp.send('Network.enable');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
  if (NET === 'slow') await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 400, downloadThroughput: (400 * 1024) / 8, uploadThroughput: (400 * 1024) / 8 });
  if (LITE) await p.addInitScript(v => { try { localStorage.setItem('railhub.lite', v); } catch {} }, LITE);

  // ---- data sintetis: N KA bersamaan di koridor 107.0..107.4, jalur dengan banyak titik (rute nyata biasanya 100-2000 titik)
  const LEGS = 24, PTS = 400; const legId = i => `aaaaaaaa-1111-0000-0000-${String(i).padStart(12, '0')}`;
  const geoms = {}; for (let i = 0; i < LEGS; i++) { const c = []; for (let k = 0; k < PTS; k++) { const f = k / (PTS - 1); c.push([107.0 + f * 0.2, -7.0 - i * 0.01 + Math.sin(f * 20) * 0.0015]); } geoms[legId(i)] = c; }
  let dataset = 'A'; let failWindow = 0, failGeo = 0, slowGeoMs = 0; const calls = { win: 0, geo: 0, act: 0 };
  const stn = (id, name, lng, lat) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lng, lat] }, properties: { id, name, code: id.slice(-3), province: null, status: null, verification: 'unverified', props: {} } });
  const j = (r, o, st = 200) => r.fulfill({ status: st, contentType: 'application/json', body: JSON.stringify(o) });
  await p.route('**/*', r => { const u = r.request().url(); if (/tile\.openstreetmap|fonts\.g/.test(u)) return r.abort(); return r.continue(); });
  await p.route('**/api/stations/geojson', r => j(r, { type: 'FeatureCollection', features: [stn('STA-0001', 'Uji A', 107.0, -7.0)] }));
  await p.route('**/api/tracks/geojson*', r => j(r, { type: 'FeatureCollection', features: [] }));
  await p.route('**/api/gapeka/active', r => { calls.act++; return j(r, { active: { public_id: 'GPK-' + dataset, name: 'Dataset-' + dataset, gapeka_label: 'GAPEKA-' + dataset, effective_from: '2026-12-01', effective_until: null, tripCount: N, activated_at: dataset === 'A' ? '2026-12-01T00:00:00Z' : '2026-12-22T00:00:00Z' } }); });
  await p.route('**/api/gapeka/window*', r => {
    calls.win++; if (failWindow > 0) { failWindow--; return j(r, { error: 'Terjadi kesalahan pada server.' }, 503); }
    const st = [], legs = [], trips = [];
    for (let i = 0; i < LEGS; i++) legs.push(legId(i));
    st.push(['STA-0001', 'Uji A', 107.0, -7.0], ['STA-0002', 'Uji B', 107.2, -7.0]);
    for (let n = 0; n < N; n++) {
      const l = n % LEGS, off = (n % 20) * 60; // semua dalam perjalanan pada 10:20
      trips.push({ id: 'g' + dataset + n, n: String(1000 + n), nm: 'Uji ' + dataset + n, c: n % 2 ? 'Ekonomi' : 'Eksekutif', r: 'Jawa', b: 0, s: [[0, null, H(10) + off, l, 0], [1, H(12) + off, null, null, 0]] });
    }
    return j(r, { v: 2, total: N, truncated: false, st, legs, trips });
  });
  await p.route('**/api/routes/geometry*', async r => {
    calls.geo++; if (failGeo > 0) { failGeo--; return j(r, { error: 'x' }, 503); }
    if (slowGeoMs) await new Promise(f => setTimeout(f, slowGeoMs));
    const ids = new URL(r.request().url()).searchParams.get('ids').split(','); const routes = {}; for (const id of ids) if (geoms[id]) routes[id] = { c: geoms[id] };
    return j(r, { routes });
  });
  const probe = () => p.evaluate(() => { window.__lt = window.__lt || []; if (!window.__po) { window.__po = 1; new PerformanceObserver(l => l.getEntries().forEach(e => window.__lt.push(e.duration))).observe({ entryTypes: ['longtask'] }); } });
  const metrics = async () => { const m = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(x => [x.name, x.value])); const d = await cdp.send('Memory.getDOMCounters'); return { heap: m.JSHeapUsedSize / 1048576, task: m.TaskDuration, script: m.ScriptDuration, layout: m.LayoutDuration, ts: m.Timestamp, nodes: d.nodes, listeners: d.jsEventListeners }; };
  const rafFps = ms => p.evaluate(ms => new Promise(res => { let f = 0; const t0 = performance.now(); const L = (t) => { f++; if (t - t0 < ms) requestAnimationFrame(L); else res(f / ((t - t0) / 1000)); }; requestAnimationFrame(L); }), ms);

  const t0 = Date.now();
  await p.goto('http://localhost:3100/map'); await probe(); await p.waitForSelector('[role=tab]');
  const loadMs = Date.now() - t0;
  await p.click('[role=tab]:has-text("Stasiun")'); await p.fill('[aria-label="Cari stasiun"]', 'Uji A');
  await p.click('aside >> text=Uji A').catch(async () => { await p.locator('text=Uji A').first().click(); }); await p.waitForTimeout(2500);
  for (let i = 0; i < 4; i++) { await p.click('button[aria-label="Zoom out"], .maplibregl-ctrl-zoom-out').catch(() => {}); await p.waitForTimeout(600); } // zoom ~8: seluruh koridor terlihat -> beban marker maksimum
  await p.click('[role=tab]:has-text("Kereta")').catch(() => {}); await p.waitForTimeout(1000);
  await p.click('button[aria-label="Jeda"]').catch(() => {});
  const setClock = async (date, time) => { await p.fill('[aria-label="Tanggal simulasi"]', date); await p.fill('[aria-label="Jam simulasi (WIB)"]', time); await p.click('button:has-text("Terapkan")'); await p.waitForTimeout(1500); };
  const clockTxt = async () => p.locator('[data-testid=sim-clock]').innerText();
  const markers = () => p.locator('.maplibregl-marker').count();
  await setClock('2026-12-23', '10:25:00'); await p.waitForTimeout(6000);
  if (process.env.DEBUG) { await p.screenshot({ path: '/tmp/6d.png' }); console.log((await p.locator('aside').innerText()).slice(0, 900)); }
  const mk0 = await markers(); const m0 = await metrics();
  console.log(`# N=${N} CPUx${CPU} NET=${NET} lite=${LITE ?? 'auto'} | halaman interaktif ${loadMs} ms | marker ${mk0} | DOM ${m0.nodes} node, ${m0.listeners} listener, heap ${m0.heap.toFixed(1)} MB`);

  // ---- 1) beban berjalan 60x selama 20 dtk nyata
  await p.selectOption('[aria-label="Kecepatan simulasi"]', '60'); await p.click('button[aria-label="Putar"]');
  const a = await metrics(); await p.evaluate(() => { window.__lt = []; });
  const fps = await rafFps(12000); const b2 = await metrics();
  const wall = b2.ts - a.ts; const cpuBusy = ((b2.task - a.task) / wall) * 100, scriptBusy = ((b2.script - a.script) / wall) * 100;
  const lt = await p.evaluate(() => window.__lt); const ltMax = lt.length ? Math.max(...lt) : 0, lt50 = lt.filter(x => x > 50).length;
  console.log(`# 60x/12 dtk: fps ${fps.toFixed(1)} | CPU main-thread ${cpuBusy.toFixed(0)}% (script ${scriptBusy.toFixed(0)}%) | longtask ${lt.length}x, >50ms ${lt50}x, maks ${ltMax.toFixed(0)} ms | marker ${await markers()}`);
  ok('beban 300 KA: tidak ada macet > 2 dtk (longtask maks)', ltMax < 2000, `${ltMax.toFixed(0)} ms`);
  await p.click('button[aria-label="Jeda"]');

  // ---- 2) kebocoran: putar 40 dtk @600x (±6,7 jam simulasi) lalu bandingkan heap/DOM/listener setelah GC
  await p.selectOption('[aria-label="Kecepatan simulasi"]', '600').catch(() => {});
  await cdp.send('HeapProfiler.collectGarbage'); const g0 = await metrics();
  await p.click('button[aria-label="Putar"]'); await p.waitForTimeout(30000); await p.click('button[aria-label="Jeda"]');
  await cdp.send('HeapProfiler.collectGarbage'); const g1 = await metrics();
  console.log(`# kebocoran 30 dtk@600x: heap ${g0.heap.toFixed(1)} -> ${g1.heap.toFixed(1)} MB | node ${g0.nodes} -> ${g1.nodes} | listener ${g0.listeners} -> ${g1.listeners} | marker ${await markers()}`);
  ok('heap tidak tumbuh > 25 MB setelah GC (30 dtk @600x)', g1.heap - g0.heap < 25, `${(g1.heap - g0.heap).toFixed(1)} MB`);
  ok('jumlah marker DOM tidak melebihi batas mode', (await markers()) <= (LITE === '1' ? 1 : 40));
  ok('listener tidak bertambah tak terbatas (< +400)', g1.listeners - g0.listeners < 400, `${g1.listeners - g0.listeners}`);

  if (process.env.QUICK) { console.log(`\n${res.filter(Boolean).length}/${res.length} lulus (QUICK)`); await b.close(); process.exit(0); }
  // ---- 3) pause/resume, kecepatan, reset
  await setClock('2026-12-23', '10:25:00'); await p.selectOption('[aria-label="Kecepatan simulasi"]', '1');
  const c0 = await clockTxt(); await p.click('button[aria-label="Putar"]'); await p.waitForTimeout(3500); const c1 = await clockTxt(); await p.click('button[aria-label="Jeda"]'); const c2 = await clockTxt(); await p.waitForTimeout(1500); const c3 = await clockTxt();
  ok('resume menjalankan waktu, pause membekukan', c0 !== c1 && c2 === c3, `${c0.slice(-20)} -> ${c1.slice(-20)}`);
  await setClock('2026-12-23', '10:25:00'); ok('reset waktu ke 10:25:00', (await clockTxt()).includes('10:25:'), await clockTxt());

  // ---- 4) tab tersembunyi: tidak boleh menggerakkan marker/CPU (diukur setelah perbaikan)
  const hid = await p.evaluate(() => new Promise(res => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); res(true); }));
  await p.click('button[aria-label="Putar"]').catch(() => {}); const h0 = await metrics(); await p.waitForTimeout(6000); const h1 = await metrics();
  const hiddenCpu = ((h1.task - h0.task) / (h1.ts - h0.ts)) * 100; console.log(`# tab tersembunyi 6 dtk: CPU ${hiddenCpu.toFixed(1)}%`);
  ok('tab tersembunyi: CPU main-thread < 5%', hiddenCpu < 5, `${hiddenCpu.toFixed(1)}%`);
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange')); });
  await p.click('button[aria-label="Jeda"]').catch(() => {});

  // ---- 5) keandalan: server gagal sementara -> pulih otomatis; geometri lambat; pergantian dataset
  await setClock('2026-12-23', '14:00:00'); await p.waitForTimeout(1000); // jendela baru
  failWindow = 2; await setClock('2026-12-23', '11:00:00'); await p.waitForTimeout(500);
  const txtErr = await p.locator('aside').innerText(); 
  await p.waitForTimeout(40000);
  const opt = await p.locator('select[aria-label="Filter status"]').innerText(); const mt = /Dalam perjalanan \((\d+)\)/.exec(opt); const transitN = mt ? +mt[1] : 0;
  ok('pulih otomatis setelah 2 kegagalan jendela (KA dalam perjalanan terhitung kembali)', transitN > 0 && failWindow === 0, `dalam perjalanan ${transitN}, panggilan window ${calls.win}`);
  void txtErr;
  const winBefore = calls.win; dataset = 'B'; await p.waitForTimeout(65000);
  const names = await p.locator('aside').innerText();
  ok('pergantian dataset aktif terdeteksi tanpa muat ulang halaman (<= 65 dtk)', /GAPEKA-B/.test(names), calls.act + ' cek aktif');
  ok('tidak ada galat JS tak tertangani', errs.filter(e => !/tile|Failed to load resource|net::ERR|503/.test(e)).length === 0, errs.slice(0, 3).join(' | '));
  console.log(`# panggilan API: window ${calls.win}, geometri ${calls.geo}, active ${calls.act} (window sejak ganti dataset: ${calls.win - winBefore})`);
  console.log(`\n${res.filter(Boolean).length}/${res.length} lulus`); await b.close(); process.exit(res.every(Boolean) ? 0 : 1);
})().catch(e => { console.error(e); process.exit(2); });
