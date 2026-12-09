/*
 * Тест устойчивого запуска (серый экран на площадке): игра стартует при любом поведении Bridge.
 *   hang       — bridge.initialize() не завершается никогда (так ведёт себя Bridge Playgama,
 *                если SDK площадки заблокирован): через ~8 с игра без платформы, язык браузера,
 *                реклама безопасно недоступна;
 *   reject     — initialize() с ошибкой: старт сразу;
 *   noscript   — playgama-bridge.js не загрузился (блокировщик): старт сразу;
 *   late       — initialize() завершился через 10 с: игра уже идёт, Bridge подхвачен
 *                (реклама через Bridge, game_ready площадке);
 *   storehang  — облачное сохранение не отвечает: старт через STORAGE_TIMEOUT_MS;
 *   crash      — game.js не разбирается (старый браузер / битая сборка): текст ошибки на экране;
 *   normal     — обычный старт.
 * Экран загрузки виден сразу. Мок Bridge — tests/mock-platform.js.
 *   node tests/boot.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const BASE = 'https://arrows.test/';

const PATCH = {
  hang: 'window.bridge.initialize = () => new Promise(() => {});',
  reject: 'window.bridge.initialize = () => Promise.reject(new Error("blocked"));',
  late: 'const o = window.bridge.initialize; window.bridge.initialize = () => new Promise(r => setTimeout(() => o().then(r), 10000));',
  storehang: 'window.bridge.storage.get = () => new Promise(() => {});'
};

async function run(browser, mode) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 760 }, locale: 'de-DE' });
  const page = await ctx.newPage();
  await page.addInitScript({ path: path.join(__dirname, 'env-shim.js') });
  // экран загрузки виден сразу: есть и показан, когда документ разобран (до старта игры)
  await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
    const b = document.getElementById('boot');
    window.__bootSeen = !!b && getComputedStyle(b).display !== 'none' && !(window.__boot && window.__boot.started);
  }));
  await page.route('**/*', route => {
    const url = route.request().url();
    if (!url.startsWith(BASE)) return route.abort();
    const p = new URL(url).pathname.slice(1) || 'index.html';
    if (p === 'playgama-bridge.js') {
      if (mode === 'noscript') return route.abort();
      const body = fs.readFileSync(path.join(__dirname, 'mock-platform.js'), 'utf8') + '\n' + (PATCH[mode] || '');
      return route.fulfill({ status: 200, contentType: 'text/javascript', body });
    }
    let body = fs.readFileSync(path.join(ROOT, p));
    if (p === 'game.js' && mode === 'crash') body = 'const broken = ;\n' + body;
    const type = p.endsWith('.js') ? 'text/javascript' : p.endsWith('.css') ? 'text/css' : p.endsWith('.json') ? 'application/json' : 'text/html';
    route.fulfill({ status: 200, contentType: type, body });
  });
  const t0 = Date.now();
  await page.goto(BASE + 'index.html');
  await page.waitForTimeout(300);
  const bootVisible = await page.evaluate(() => window.__bootSeen === true);
  const res = { mode, bootVisible };
  if (mode === 'crash') {
    await page.waitForTimeout(1000);
    res.errorText = await page.evaluate(() => document.getElementById('bootError').textContent);
    res.ok = bootVisible && /SyntaxError|Unexpected/i.test(res.errorText);
    await ctx.close();
    return res;
  }
  await page.waitForFunction(() => window.__boot && window.__boot.started && !document.getElementById('boot'), null, { timeout: 20000 });
  res.startSec = +((Date.now() - t0) / 1000).toFixed(1);
  const s = await page.evaluate(() => ({
    state: ArrowsGame.Game.state, lang: ArrowsGame.Lang.code, ready: ArrowsGame.Platform.ready, ads: ArrowsGame.AdsManager.mode
  }));
  Object.assign(res, s);
  // реклама без платформы: подсказка за рекламу — только сообщение, игра идёт дальше
  await page.waitForTimeout(1200);
  await page.evaluate(() => { const { SaveManager, Game } = ArrowsGame; SaveManager.data.boosters.hint = 0; Game.updateBoosters(); });   // без запаса: подсказка — за рекламу
  await page.click('#hintBtn');
  await page.waitForTimeout(300);
  res.hintToast = await page.evaluate(() => document.getElementById('toast').textContent);
  res.afterHint = await page.evaluate(() => ArrowsGame.Game.state + (ArrowsGame.AdsManager.busy ? ' busy' : ''));
  // победа: интерстишл недоступен → сразу экран победы → «Дальше» → уровень 2
  if (mode !== 'late') {
    await page.evaluate(() => ArrowsGame.Game.win());
    await page.waitForFunction(() => ArrowsGame.Game.state === 'won', null, { timeout: 5000 }).catch(() => {});
    if ((await page.evaluate(() => ArrowsGame.Game.state)) === 'won') { await page.click('#nextBtn'); await page.waitForTimeout(300); }
    res.afterWin = await page.evaluate(() => ArrowsGame.Game.state + ' L' + ArrowsGame.Game.level);
  }
  if (mode === 'late') {
    await page.waitForFunction(() => ArrowsGame.Platform.ready, null, { timeout: 15000 });
    await page.waitForTimeout(200);
    res.lateReady = await page.evaluate(() => ArrowsGame.Platform.ready + ' ads=' + ArrowsGame.AdsManager.mode + ' gameReadyToPlatform=' + window.__mock.log.includes('msg:game_ready'));
  }
  const noPlatform = ['hang', 'reject', 'noscript'].includes(mode);
  res.ok = bootVisible && s.state === 'playing' &&
    (mode === 'hang' || mode === 'late' ? res.startSec >= 7.5 && res.startSec < 11 : res.startSec < (mode === 'storehang' ? 7 : 4)) &&
    (noPlatform || mode === 'late' ? s.lang === 'de' && !s.ready && s.ads === 'none' : s.ready) &&
    (noPlatform || mode === 'late' ? res.hintToast.length > 0 : true) &&
    /^playing/.test(res.afterHint) &&
    (mode === 'late' ? /^true ads=bridge gameReadyToPlatform=true/.test(res.lateReady) : res.afterWin === 'playing L2');
  await ctx.close();
  return res;
}

(async () => {
  const browser = await chromium.launch();
  let fail = 0;
  const modes = ['normal', 'hang', 'reject', 'noscript', 'late', 'storehang', 'crash'];
  const results = await Promise.all(modes.map(m => run(browser, m).catch(e => ({ mode: m, ok: false, error: String(e).split('\n')[0] }))));
  for (const r of results) {
    console.log((r.ok ? '✓ ' : '✗ ') + r.mode + ' ' + JSON.stringify(r));
    if (!r.ok) fail++;
  }
  console.log(fail ? '\nПРОВАЛ: ' + fail + ' из ' + modes.length : '\nВсе ' + modes.length + ' сценариев запуска прошли');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
