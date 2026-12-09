/*
 * Тест «без интерстишла в начале забега»: на моке площадки (tests/mock-platform.js).
 *   — игровое время забега (run.playSec) идёт только во время уровня, на паузе стоит;
 *   — уровни 1–2 — без интерстишла (сразу экран победы), уровень ≥ 3 в первые 60 с — тоже;
 *   — после 60 с, начиная с 3-го уровня, — интерстишл после КАЖДОГО уровня;
 *   — «Продолжить (+1 ❤)» после «Игра окончена» — тот же забег: время и уровень не сбрасываются;
 *   — «Начать заново» — новый забег: снова без интерстишла на уровнях 1–2 и в первые 60 с.
 *   node tests/ad-start.test.js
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
  const page = await browser.newPage({ viewport: { width: 390, height: 760 } });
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
  const wait = ms => page.waitForTimeout(ms);
  const ev = (fn, arg) => page.evaluate(fn, arg);
  await ev(() => {
    window.__ints = 0;
    const A = ArrowsGame.AdsManager, orig = A.showInterstitial;
    A.showInterstitial = function (o) { window.__ints++; return orig.call(this, o); };
  });

  let fail = 0;
  const check = (ok, name, info) => {
    console.log((ok ? '✓ ' : '✗ ') + name + (ok ? '' : '  ' + JSON.stringify(info)));
    if (!ok) fail++;
  };
  const st = () => ev(() => {
    const { Game, Run } = ArrowsGame;
    return { state: Game.state, level: Game.level, runLevel: Run.cur && Run.cur.level, playSec: Run.cur ? Run.cur.playSec : -1, ints: window.__ints };
  });
  const playing = () => page.waitForFunction(() => {
    const { Game, Renderer } = ArrowsGame;
    return Game.state === 'playing' && !Game.isPaused() && Renderer.readyAt <= Renderer.lastDrawT;
  }, null, { timeout: 10000 });
  // уровень пройден → экран победы (с рекламой или без) → true, если был интерстишл
  const winLevel = async () => {
    const before = await ev(() => window.__ints);
    await ev(() => { window.__mock.script = ['adOpened', 'adClosed']; ArrowsGame.Game.win(); });
    await page.waitForFunction(() => ArrowsGame.Game.state === 'won' && !ArrowsGame.AdsManager.busy, null, { timeout: 10000 });
    return (await ev(() => window.__ints)) > before;
  };
  const next = async () => { await ev(() => ArrowsGame.Game.next()); await playing(); };

  await playing();
  let s = await st();
  check(s.level === 1 && s.playSec < 1.5, 'новый забег: уровень 1, время забега с нуля', s);

  // время идёт только во время уровня, на паузе стоит
  await wait(2000);
  const t1 = (await st()).playSec;
  await ev(() => window.__mock.step('platPause'));
  await wait(1500);
  const t2 = (await st()).playSec;
  await ev(() => window.__mock.step('platResume'));
  await playing();
  check(t1 > 1.5 && t1 < 3 && t2 - t1 < 0.3, 'время забега идёт во время уровня и стоит на паузе', { t1, t2 });

  check(!(await winLevel()), 'уровень 1 — без интерстишла, сразу экран победы', await st());
  await next();
  check(!(await winLevel()), 'уровень 2 — без интерстишла', await st());
  await next();
  s = await st();
  check(s.level === 3 && s.playSec < 60, 'уровень 3, время < 60 с', s);
  check(!(await winLevel()), 'уровень 3 в первые 60 с забега — без интерстишла', await st());
  await next();

  // время забега на исходе — 60 с набегают во время уровня 4
  await ev(() => { ArrowsGame.Run.cur.playSec = 59; });
  await wait(1300);
  check(await winLevel(), 'уровень 4 после 60 с — интерстишл', await st());
  await next();
  check(await winLevel(), 'уровень 5 — интерстишл (после каждого уровня)', await st());
  await next();

  // «Игра окончена» → «Продолжить (+1 ❤)» — тот же забег
  const before = await st();
  await ev(() => { const { Game, Lives } = ArrowsGame; while (Lives.count() > 0) Lives.lose(); Game.lose(); });
  await page.waitForFunction(() => ArrowsGame.Game.state === 'failed');
  await wait(300);
  await ev(() => { window.__mock.script = ['adOpened', 'adRewarded', 'adClosed']; });
  await page.click('#continueBtn');
  await page.waitForFunction(() => !ArrowsGame.AdsManager.busy && !document.getElementById('resumeBtn').classList.contains('hidden'), null, { timeout: 10000 });
  await page.click('#resumeBtn');
  await playing();
  s = await st();
  check(s.level === before.level && s.playSec >= before.playSec && s.playSec >= 60, '«Продолжить» — тот же уровень, время забега не сброшено', { before, s });
  check(await winLevel(), 'после «Продолжить» — интерстишл, как раньше', await st());
  await next();

  // «Начать заново» — новый забег: правило снова действует
  await ev(() => { const { Game, Lives } = ArrowsGame; while (Lives.count() > 0) Lives.lose(); Game.lose(); });
  await page.waitForFunction(() => ArrowsGame.Game.state === 'failed');
  await wait(300);
  await page.click('#restartBtn');
  await playing();
  s = await st();
  check(s.level === 1 && s.playSec < 1, '«Начать заново» — уровень 1, время забега с нуля', s);
  check(!(await winLevel()), 'новый забег: уровень 1 — без интерстишла', await st());
  await next();
  await ev(() => { ArrowsGame.Run.cur.playSec = 120; });
  check(!(await winLevel()), 'новый забег: уровень 2 — без интерстишла даже после 60 с', await st());
  await next();
  check(await winLevel(), 'новый забег: уровень 3 после 60 с — интерстишл', await st());

  // Аналитика (bridge.analytics.send): level_start(level), level_win(level, time), level_fail(level)
  {
    const a = await ev(() => ({ log: window.__mock.log.filter(x => /^analytics:/.test(x)), sent: ArrowsGame.Analytics.sent.slice() }));
    const win = a.sent.find(e => e.name === 'level_win');
    const ok = a.log.includes('analytics:level_start:1') && a.log.includes('analytics:level_win:1') && a.log.some(x => /^analytics:level_fail:\d+/.test(x)) &&
      !!win && typeof win.data.time === 'number' && win.data.time >= 0;
    check(ok, 'аналитика: level_start / level_win (с time) / level_fail уходят в bridge.analytics.send', a.log.slice(0, 12));
  }

  if (errors.length) { console.log('Ошибки на странице:', errors); fail++; }
  console.log(fail ? '\nПРОВАЛ: ' + fail : '\nВсе проверки прошли');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
