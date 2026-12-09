/*
 * Тест производительности и утечек на моке площадки (CPU замедлен в 4 раза — «слабый Android»):
 *   — уровень 40 (10×12): серия улётов, ошибки, бомба, молот — время отрисовки кадра
 *     (Renderer.draw) в среднем и p95; число кадров в секунду по rAF;
 *   — после активности: частицы, улетающие плитки, эффекты, осколки сердца в DOM —
 *     всё убрано (нет утечек); пул частиц не больше лимита; кэш спрайтов ограничен.
 *   node tests/perf.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const BASE = 'https://arrows.test/';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 760 }, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.addInitScript({ path: path.join(__dirname, 'env-shim.js') });
  await page.route('**/*', route => {
    const url = route.request().url();
    if (!url.startsWith(BASE)) return route.abort();
    const p = new URL(url).pathname.slice(1) || 'index.html';
    const file = p === 'playgama-bridge.js' ? path.join(__dirname, 'mock-platform.js') : path.join(ROOT, p);
    if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
    route.fulfill({ status: 200, contentType: TYPES[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) });
  });
  await page.goto(BASE + 'index.html?reset=1');
  await page.waitForFunction(() => window.__mock && window.__mock.log.includes('msg:game_ready'));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const wait = ms => page.waitForTimeout(ms);

  let fail = 0;
  const check = (ok, name, info) => {
    console.log((ok ? '✓ ' : '✗ ') + name + (ok ? '' : '  ' + JSON.stringify(info)));
    if (!ok) fail++;
  };

  await ev(() => {
    const { Game, Run, Renderer, SaveManager } = ArrowsGame;
    SaveManager.data.tutorialDone = true;
    SaveManager.data.boosters.bomb = 5; SaveManager.data.boosters.hammer = 5;
    Run.cur.level = 40; Game.startLevel(40);
    // замер времени отрисовки кадра и кадров rAF
    window.__dt = [];
    const orig = Renderer.draw.bind(Renderer);
    Renderer.draw = t => { const a = performance.now(); orig(t); window.__dt.push(performance.now() - a); };
  });
  await wait(2500);
  // покой: поле стоит (слой-кэш) — полные 60 fps
  const idle = await ev(() => new Promise(res => {
    const f0 = ArrowsGame.Game.rafFrames, t0 = performance.now();
    setTimeout(() => res(Math.round((ArrowsGame.Game.rafFrames - f0) / ((performance.now() - t0) / 1000))), 2000);
  }));
  check(idle >= 55, 'покой: кадров в секунду ≥ 55 при CPU ×4 (' + idle + ')', idle);
  // активность: улёты подряд, ошибки, бомба, молот
  await ev(() => {
    const { Game, Renderer } = ArrowsGame;
    window.__raf0 = Game.rafFrames; window.__t0 = performance.now(); window.__dt = [];
    let n = 0;
    const tapI = i => { const [x, y] = Renderer.idxCenter(i); Game.onTap(x, y); };
    window.__timer = setInterval(() => {
      if (Game.state !== 'playing') return;
      n++;
      const b = Game.board;
      if (n % 9 === 0) { Game.booster('bomb'); Game.selectTap(b.grid.findIndex(x => x >= 0) + b.cols + 1); return; }
      if (n % 7 === 0) { Game.booster('hammer'); Game.selectTap(b.grid.findIndex(x => x >= 0)); return; }
      if (n % 11 === 0) { const i = b.grid.findIndex((d, j) => d >= 0 && b.firstBlocker(j) >= 0); if (i >= 0 && ArrowsGame.Lives.count() > 1) { tapI(i); return; } }
      const free = b.removable();
      if (free.length) tapI(free[0]);
    }, 120);
  });
  await wait(6000);
  const m = await ev(() => {
    clearInterval(window.__timer);
    const d = window.__dt.slice().sort((a, b) => a - b);
    const sec = (performance.now() - window.__t0) / 1000;
    return {
      frames: d.length, fps: Math.round((ArrowsGame.Game.rafFrames - window.__raf0) / sec),
      avg: +(d.reduce((s, x) => s + x, 0) / d.length).toFixed(2), p95: +d[Math.floor(d.length * 0.95)].toFixed(2), max: +d[d.length - 1].toFixed(2),
      maxParticles: ArrowsGame.Particles.MAX, sprites: ArrowsGame.Renderer.sprites.size, remaining: ArrowsGame.Game.board ? ArrowsGame.Game.board.remaining : -1
    };
  });
  console.log('   кадр (CPU ×4): ' + JSON.stringify(m));
  // Стресс синтетический (тап каждые 120 мс, бомбы, молот, пул частиц полон); в headless
  // Chromium растеризация программная — fps здесь ниже, чем на телефоне с GPU.
  check(m.avg < 6 && m.p95 < 20, 'стресс: отрисовка кадра при CPU ×4 в среднем < 6 мс, p95 < 20 мс', m);
  check(m.fps >= 35, 'стресс: кадров в секунду по rAF ≥ 35 при CPU ×4 (программная растеризация)', m);
  check(m.sprites <= 65, 'кэш спрайтов плиток ограничен', m);

  await wait(2500);   // всё доиграло
  const leak = await ev(() => ({
    particles: ArrowsGame.Particles.list.length, flying: ArrowsGame.Renderer.flying.length, overlays: ArrowsGame.Renderer.overlays.length,
    shards: document.querySelectorAll('.heart-shard, .heart-chip').length
  }));
  check(leak.particles === 0 && leak.flying === 0 && leak.overlays === 0 && leak.shards === 0, 'после активности: частицы, улёты, эффекты, осколки сердца — убраны', leak);

  // пул частиц не растёт сверх лимита при «шторме»
  const storm = await ev(() => { const P = ArrowsGame.Particles; for (let k = 0; k < 100; k++) P.burst(100, 100, '#fff', 20, 100, 4); return P.list.length; });
  check(storm <= 260, 'пул частиц ограничен (' + storm + ' ≤ 260)', storm);

  if (errors.length) { console.log('Ошибки на странице:', errors); fail++; }
  console.log(fail ? '\nПРОВАЛ: ' + fail : '\nВсе проверки производительности прошли');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
