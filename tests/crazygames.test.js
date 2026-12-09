/*
 * Тест сборки CrazyGames: НАСТОЯЩИЙ playgama-bridge.js из архива dist/<сборка>/arrows.zip,
 * адрес на домене *.crazygames.com (Bridge определяет площадку по hostname), подменён только
 * SDK площадки sdk.crazygames.com/crazygames-sdk-v3.js (tests/crazygames-sdk-stub.js).
 *   basic — dist/crazygames (Basic Launch: реклама отключена в конфиге сборки): «Подсказка» бесплатная,
 *           1 раз на уровень (потом неактивна, на новом уровне снова доступна), «Продолжить (+1 ❤)» нет,
 *           рекламу и баннер у SDK не запрашиваем, аналитика Bridge не уходит на api.playgama.com;
 *   full  — dist/playgama на CrazyGames, SDK отвечает adError (adsDisabled, как в Basic Launch):
 *           «Подсказка» — только тост, интерстишл пропущен, игра не виснет.
 * Перед запуском: ./build-zip.sh
 *   node tests/crazygames.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const BASE = 'https://arrows.game-files.crazygames.com/';
const SDK = 'https://sdk.crazygames.com/crazygames-sdk-v3.js';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

function unpack(build) {
  const zip = path.join(ROOT, 'dist', build, 'arrows.zip');
  if (!fs.existsSync(zip)) throw new Error('нет ' + zip + ' — сначала ./build-zip.sh');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arrows-' + build + '-'));
  execFileSync('unzip', ['-q', zip, '-d', dir]);
  return dir;
}

async function run(browser, mode) {
  const dir = unpack(mode === 'basic' ? 'crazygames' : 'playgama');
  const ctx = await browser.newContext({ viewport: { width: 390, height: 760 }, locale: 'en-US' });
  const page = await ctx.newPage();
  const external = [];
  await page.route('**/*', route => {
    const url = route.request().url();
    if (url === SDK) {
      return route.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(path.join(__dirname, 'crazygames-sdk-stub.js')) });
    }
    if (!url.startsWith(BASE)) { external.push(url); return route.abort(); }
    const file = path.join(dir, new URL(url).pathname.slice(1) || 'index.html');
    if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
    route.fulfill({ status: 200, contentType: TYPES[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) });
  });
  await page.goto(BASE + 'index.html');
  await page.waitForFunction(() => window.__boot && window.__boot.started && !document.getElementById('boot'), null, { timeout: 15000 });
  await page.evaluate(() => { const { SaveManager, Game } = ArrowsGame; SaveManager.data.boosters.hint = 0; Game.updateBoosters(); });   // без запаса: подсказка — за рекламу
  await page.waitForTimeout(1200);
  const res = { mode };
  Object.assign(res, await page.evaluate(() => ({
    platform: ArrowsGame.Platform.id(), ads: ArrowsGame.AdsManager.mode, state: ArrowsGame.Game.state,
    hintVisible: !document.getElementById('hintBtn').classList.contains('hidden'),
    hintBadge: !document.querySelector('#hintBtn .ad-badge').classList.contains('hidden')
  })));
  const hintState = () => page.evaluate(() => ({
    disabled: document.getElementById('hintBtn').disabled, shown: ArrowsGame.Renderer.hintIdx >= 0
  }));
  // подсказка (если кнопка есть): реклама недоступна → тост, игра идёт
  if (res.hintVisible) {
    await page.click('#hintBtn');
    await page.waitForTimeout(500);
    res.hintToast = await page.evaluate(() => document.getElementById('toast').textContent);
    res.afterHint = await page.evaluate(() => ArrowsGame.Game.state + (ArrowsGame.AdsManager.busy ? ' busy' : ''));
    res.hint1 = await hintState();
  }
  // победа → экран победы без зависания → «Дальше» → уровень 2
  await page.evaluate(() => ArrowsGame.Game.win());
  await page.waitForFunction(() => ArrowsGame.Game.state === 'won', null, { timeout: 5000 }).catch(() => {});
  if ((await page.evaluate(() => ArrowsGame.Game.state)) === 'won') { await page.click('#nextBtn'); await page.waitForTimeout(300); }
  res.afterWin = await page.evaluate(() => ArrowsGame.Game.state + ' L' + ArrowsGame.Game.level);
  await page.waitForTimeout(1000);
  res.hint2 = await hintState();   // новый уровень: подсказка снова доступна
  // «Игра окончена»: «Продолжить (+1 ❤)» только если реклама за награду включена
  await page.evaluate(() => ArrowsGame.Game.lose());
  await page.waitForFunction(() => ArrowsGame.Game.state === 'failed', null, { timeout: 5000 }).catch(() => {});
  res.continueVisible = await page.evaluate(() => !document.getElementById('continueBtn').classList.contains('hidden'));
  if (res.continueVisible) {
    await page.click('#continueBtn');
    await page.waitForTimeout(500);
    res.afterContinue = await page.evaluate(() => ArrowsGame.Game.state + (ArrowsGame.AdsManager.busy ? ' busy' : '') +
      (document.getElementById('restartBtn').disabled ? ' locked' : ''));
  }
  await page.click('#restartBtn');
  await page.waitForTimeout(300);
  res.afterRestart = await page.evaluate(() => ArrowsGame.Game.state + ' L' + ArrowsGame.Game.level);
  const sdk = await page.evaluate(() => window.__cg.log.slice());
  res.adRequests = sdk.filter(s => /^ad:|^banner:/.test(s));
  res.gameplay = sdk.includes('gameplayStart') && sdk.includes('gameplayStop');
  res.saved = sdk.some(s => s.startsWith('data.setItem:arrows_save_v1'));
  res.external = external;
  res.ok = res.platform === 'crazy_games' && res.ads === 'bridge' && res.state === 'playing' &&
    res.afterWin === 'playing L2' && res.afterRestart === 'playing L1' && res.gameplay && res.saved &&
    (mode === 'basic'
      ? res.hintVisible && !res.hintBadge && res.hintToast === '' && res.afterHint === 'playing' &&
        res.hint1.shown && res.hint1.disabled && !res.hint2.disabled && !res.hint2.shown &&
        !res.continueVisible && res.adRequests.length === 0 && external.length === 0
      : res.hintVisible && res.hintBadge && res.hintToast.length > 0 && !res.hint1.shown && !res.hint1.disabled && !res.hint2.disabled && res.afterHint === 'playing' &&
        res.continueVisible && res.afterContinue === 'failed' && res.adRequests.length >= 3);
  await ctx.close();
  fs.rmSync(dir, { recursive: true, force: true });
  return res;
}

(async () => {
  const browser = await chromium.launch();
  let fail = 0;
  const modes = ['basic', 'full'];
  for (const m of modes) {
    const r = await run(browser, m).catch(e => ({ mode: m, ok: false, error: String(e).split('\n')[0] }));
    console.log((r.ok ? '✓ ' : '✗ ') + r.mode + ' ' + JSON.stringify(r));
    if (!r.ok) fail++;
  }
  console.log(fail ? '\nПРОВАЛ: ' + fail + ' из ' + modes.length : '\nВсе ' + modes.length + ' сценария CrazyGames прошли');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
