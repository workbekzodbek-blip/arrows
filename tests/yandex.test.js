/*
 * Тест сборки Яндекс Игр: НАСТОЯЩИЙ playgama-bridge.js из архива dist/yandex/arrows.zip на домене
 * app-123456.games.s3.yandex.net (Bridge определяет Яндекс по hostname «yandex.net»), подменён только
 * SDK площадки /sdk.js (tests/yandex-sdk-stub.js). Проверяется:
 *   — платформа yandex, язык из SDK (environment.i18n.lang = tr при браузере en-US);
 *   — game_ready → LoadingAPI.ready ровно один раз; уровни → GameplayAPI.start/stop;
 *   — пауза площадки (game_api_pause/resume) и уход со вкладки: игра на паузе → и обратно;
 *   — стики-баннер: showBannerAdv один раз после game_ready, hideBannerAdv — никогда;
 *   — интерстишл (после 3-го уровня, когда забег > 60 с) → showFullscreenAdv → экран победы;
 *   — «Подсказка» за награду → showRewardedVideo → подсказка на поле;
 *   — «Продолжить (+1 ❤)» за награду → +1 сердце;
 *   — таблицы лидеров нет (кнопок нет, SDK leaderboards не вызывается);
 *   — ни одного запроса за пределы домена игры (api.playgama.com и пр.).
 * Перед запуском: ./build-zip.sh yandex
 *   node tests/yandex.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const ORIGIN = 'https://app-123456.games.s3.yandex.net';
const BASE = ORIGIN + '/123456/abcdef/';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

(async () => {
  const zip = path.join(ROOT, 'dist', 'yandex', 'arrows.zip');
  if (!fs.existsSync(zip)) throw new Error('нет ' + zip + ' — сначала ./build-zip.sh yandex');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arrows-yandex-'));
  execFileSync('unzip', ['-q', zip, '-d', dir]);

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 760 }, locale: 'en-US' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  // часы для Bridge: начальная задержка интерстишла (30 с) — сдвигаем Date.now() из теста
  await page.addInitScript(() => {
    window.__dt = 0;
    const now = Date.now.bind(Date);
    Date.now = () => now() + window.__dt;
  });
  await page.addInitScript({ path: path.join(__dirname, 'env-shim.js') });
  const external = [];
  await page.route('**/*', route => {
    const url = route.request().url();
    if (url === ORIGIN + '/sdk.js') {
      return route.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(path.join(__dirname, 'yandex-sdk-stub.js')) });
    }
    if (!url.startsWith(BASE)) { external.push(url); return route.abort(); }
    const file = path.join(dir, new URL(url).pathname.slice(BASE.length - ORIGIN.length) || 'index.html');
    if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
    route.fulfill({ status: 200, contentType: TYPES[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) });
  });

  let fail = 0;
  const check = (ok, name, info) => {
    console.log((ok ? '✓ ' : '✗ ') + name + (ok ? '' : '  ' + JSON.stringify(info)));
    if (!ok) fail++;
  };
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const ya = () => ev(() => window.__ya.log.slice());
  const count = (log, s) => log.filter(x => x === s).length;
  const playing = () => page.waitForFunction(() => {
    const { Game, Renderer } = ArrowsGame;
    return Game.state === 'playing' && !Game.isPaused() && Renderer.readyAt <= Renderer.lastDrawT;
  }, null, { timeout: 10000 });
  const won = () => page.waitForFunction(() => ArrowsGame.Game.state === 'won' && !ArrowsGame.AdsManager.busy, null, { timeout: 10000 });

  try {
    await page.goto(BASE + 'index.html');
    await page.waitForFunction(() => window.__boot && window.__boot.started && !document.getElementById('boot'), null, { timeout: 15000 });
    await page.waitForFunction(() => window.__ya && window.__ya.log.includes('LoadingAPI.ready'), null, { timeout: 5000 }).catch(() => {});
    await playing();
    await page.waitForTimeout(500);

    let s = await ev(() => ({
      platform: ArrowsGame.Platform.id(), ads: ArrowsGame.AdsManager.mode, lang: ArrowsGame.Lang.code,
      title: document.title, lb: ArrowsGame.Leaderboard.available(),
      lbBtn: Array.from(document.querySelectorAll('[id*="eader"]')).filter(e => e.offsetParent !== null).map(e => e.id)
    }));
    check(s.platform === 'yandex' && s.ads === 'bridge', 'площадка yandex, реклама через Bridge', s);
    check(s.lang === 'tr', 'язык из SDK Яндекса (tr), а не из браузера (en)', s);
    check(!s.lb && s.lbBtn.length === 0, 'таблица лидеров недоступна, кнопок нет', s);
    let log = await ya();
    check(count(log, 'LoadingAPI.ready') === 1, 'game_ready → LoadingAPI.ready один раз', log);
    check(log.includes('GameplayAPI.start'), 'уровень на экране → GameplayAPI.start', log);
    check(count(log, 'adv.showBannerAdv') === 1 && log.indexOf('adv.showBannerAdv') > log.indexOf('LoadingAPI.ready'),
      'стики-баннер показан один раз после LoadingAPI.ready', log);

    // пауза площадки
    await ev(() => window.__ya.emit('game_api_pause'));
    await page.waitForTimeout(300);
    s = await ev(() => ({ paused: ArrowsGame.Game.isPaused(), pauses: Array.from(ArrowsGame.Game.pauses), audio: Array.from(ArrowsGame.AudioManager.pauses || []) }));
    log = await ya();
    check(s.paused && s.pauses.includes('platform'), 'game_api_pause → игра на паузе', s);
    check(log[log.length - 1] === 'GameplayAPI.stop', 'пауза → GameplayAPI.stop', log.slice(-3));
    await ev(() => window.__ya.emit('game_api_resume'));
    await playing();
    check(true, 'game_api_resume → игра идёт');

    // уход со вкладки → пауза и звук выключен; возврат → игра идёт
    await ev(() => window.__shim.envStep('hidden'));
    await page.waitForTimeout(300);
    s = await ev(() => ({ paused: ArrowsGame.Game.isPaused(), pauses: Array.from(ArrowsGame.Game.pauses), ctx: ArrowsGame.AudioManager.ctx ? ArrowsGame.AudioManager.ctx.state : 'none' }));
    check(s.paused && s.pauses.includes('hidden'), 'уход со вкладки → игра на паузе', s);
    await ev(() => window.__shim.envStep('visible'));
    await playing();
    check(true, 'возврат на вкладку → игра идёт');

    // подсказка за награду
    await page.evaluate(() => { const { SaveManager, Game } = ArrowsGame; SaveManager.data.boosters.hint = 0; Game.updateBoosters(); });   // без запаса: подсказка — за рекламу
    await page.click('#hintBtn');
    await page.waitForFunction(() => ArrowsGame.Renderer.hintIdx >= 0 && !ArrowsGame.AdsManager.busy, null, { timeout: 5000 }).catch(() => {});
    log = await ya();
    s = await ev(() => ({ hint: ArrowsGame.Renderer.hintIdx, state: ArrowsGame.Game.state }));
    check(log.includes('adv.showRewardedVideo') && s.hint >= 0 && s.state === 'playing', '«Подсказка» → showRewardedVideo → подсказка на поле', { s, log: log.slice(-4) });

    // уровни 1–2 без интерстишла, затем 3-й после 60 с забега — с интерстишлом
    for (let i = 0; i < 2; i++) {
      await ev(() => ArrowsGame.Game.win()); await won();
      await page.click('#nextBtn'); await playing();
    }
    check(count(await ya(), 'adv.showFullscreenAdv') === 0, 'уровни 1–2 — без интерстишла');
    await ev(() => { window.__dt = 120000; ArrowsGame.Run.cur.playSec = 100; ArrowsGame.Game.win(); });
    await won();
    log = await ya();
    s = await ev(() => ({ state: ArrowsGame.Game.state, level: ArrowsGame.Game.level }));
    check(count(log, 'adv.showFullscreenAdv') === 1 && s.state === 'won', 'уровень 3 → showFullscreenAdv → экран победы', { s, log: log.slice(-5) });
    await page.click('#nextBtn'); await playing();

    // «Игра окончена» → «Продолжить (+1 ❤)» за награду
    await ev(() => { ArrowsGame.Run.cur.lives = 0; ArrowsGame.Game.lose(); });
    await page.waitForFunction(() => ArrowsGame.Game.state === 'failed', null, { timeout: 5000 });
    await page.waitForTimeout(300);
    await page.click('#continueBtn');
    await page.waitForFunction(() => !document.getElementById('resumeBtn').classList.contains('hidden') || ArrowsGame.Game.state === 'playing', null, { timeout: 5000 }).catch(() => {});
    if (await ev(() => !document.getElementById('resumeBtn').classList.contains('hidden'))) await page.click('#resumeBtn');
    await playing().catch(() => {});
    s = await ev(() => ({ state: ArrowsGame.Game.state, lives: ArrowsGame.Lives.count() }));
    check(s.state === 'playing' && s.lives === 1 && count(await ya(), 'adv.showRewardedVideo') === 2, '«Продолжить (+1 ❤)» → showRewardedVideo → уровень с 1 сердцем', s);

    log = await ya();
    check(count(log, 'adv.hideBannerAdv') === 0 && count(log, 'adv.showBannerAdv') === 1, 'стики-баннер не прятался и не перепоказывался', log.filter(x => /Banner/.test(x)));
    check(!log.some(x => /^leaderboards\./.test(x)), 'нативная таблица лидеров Яндекса не вызывается', log);
    check(count(log, 'LoadingAPI.ready') === 1, 'LoadingAPI.ready так и остался один');
    check(external.length === 0, 'нет запросов за пределы домена игры', external);
    check(errors.length === 0, 'нет ошибок на странице', errors);
  } catch (e) {
    fail++;
    console.log('✗ сценарий прерван: ' + String(e).split('\n')[0]);
  }
  await ctx.close();
  await browser.close();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(fail ? '\nПРОВАЛ: ' + fail : '\nВсе проверки сборки Яндекса прошли');
  process.exit(fail ? 1 : 0);
})();
