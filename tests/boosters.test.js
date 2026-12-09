/*
 * Тест бустеров (Подсказка, Бомба, Молот, Отмена) на моке площадки (tests/mock-platform.js):
 *   — стартовый запас по 1, число на кнопке, запас сохраняется (перезагрузка);
 *   — из запаса — без рекламы; запас 0 — значок AD и rewarded (hint — «hint», остальные —
 *     «booster»), награда только при rewarded, закрыл раньше — ничего;
 *   — Бомба/Молот: режим выбора клетки, отмена (✕ или повторное нажатие) — запас не тратится,
 *     оплаченный рекламой и не применённый — уходит в запас; удаление не ломает решаемость;
 *   — Отмена: неактивна без ошибок; после ошибки возвращает сердце;
 *   — без rewarded (как CrazyGames): при запасе 0 кнопки неактивны и без AD;
 *   — аналитика booster_used(type, source).
 *   node tests/boosters.test.js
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
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const wait = ms => page.waitForTimeout(ms);
  const boot = async q => {
    await page.goto(BASE + 'index.html' + q);
    await page.waitForFunction(() => window.__mock && window.__mock.log.includes('msg:game_ready'));
    await ev(() => {
      window.__rew = [];
      const A = ArrowsGame.AdsManager, orig = A.showRewarded;
      A.showRewarded = function (o) { window.__rew.push(o.placement); return orig.call(this, o); };
    });
  };
  const playing = () => page.waitForFunction(() => {
    const { Game, Renderer } = ArrowsGame;
    return Game.state === 'playing' && !Game.isPaused() && Renderer.readyAt <= Renderer.lastDrawT;
  }, null, { timeout: 10000 }).then(() => wait(350));
  const adDone = () => page.waitForFunction(() => !window.__mock.running && !ArrowsGame.AdsManager.busy, null, { timeout: 10000 }).then(() => wait(200));

  let fail = 0;
  const check = (ok, name, info) => {
    console.log((ok ? '✓ ' : '✗ ') + name + (ok ? '' : '  ' + JSON.stringify(info)));
    if (!ok) fail++;
  };
  const st = () => ev(() => {
    const { Game, Boosters, Lives, Renderer, LevelGenerator, Analytics } = ArrowsGame;
    const btn = t => {
      const b = document.querySelector('[data-type="' + t + '"]');
      return {
        n: Boosters.count(t), disabled: b.disabled, active: b.classList.contains('active'),
        num: b.querySelector('.boost-count').classList.contains('hidden') ? null : b.querySelector('.boost-count').textContent,
        ad: !b.querySelector('.ad-badge').classList.contains('hidden')
      };
    };
    const g = Game.board;
    return {
      state: Game.state, lives: Lives.count(), remaining: g ? g.remaining : -1, hint: Renderer.hintIdx,
      select: Game.select ? Game.select.type : null, selectBar: !document.getElementById('selectBar').classList.contains('hidden'),
      solvable: g ? LevelGenerator.verify({ level: g.level, cols: g.cols, rows: g.rows, mask: g.mask, grid: g.grid }) : null,
      errors: Game.levelErrors, rew: window.__rew.slice(), toast: document.getElementById('toast').classList.contains('show') ? document.getElementById('toast').textContent : '',
      an: Analytics.sent.filter(e => e.name === 'booster_used').map(e => e.data.type + ':' + e.data.source),
      hintB: btn('hint'), bomb: btn('bomb'), hammer: btn('hammer'), undo: btn('undo')
    };
  });
  // клетка с наибольшим числом стрелок в 3×3 и любая стрелка — координаты в окне
  const cellXY = (pick) => ev(pick => {
    const { Game, Renderer } = ArrowsGame;
    const b = Game.board;
    let best = -1, bestN = -1;
    for (let i = 0; i < b.grid.length; i++) {
      if (pick === 'arrow') { if (b.grid[i] >= 0) { best = i; break; } continue; }
      if (pick === 'blocked') { if (b.grid[i] >= 0 && b.firstBlocker(i) >= 0) { best = i; break; } continue; }
      const c0 = i % b.cols, r0 = (i / b.cols) | 0;
      let n = 0;
      for (let r = r0 - 1; r <= r0 + 1; r++) for (let c = c0 - 1; c <= c0 + 1; c++) if (c >= 0 && r >= 0 && c < b.cols && r < b.rows && b.grid[r * b.cols + c] >= 0) n++;
      if (n > bestN) { bestN = n; best = i; }
    }
    const [x, y] = Renderer.idxCenter(best);
    const rc = Renderer.canvas.getBoundingClientRect();
    return { x: rc.left + x, y: rc.top + y, n: bestN };
  }, pick);

  await boot('?reset=1');
  // уровень побольше (обучение уровня 1 не мешает)
  await ev(() => { const { Game, Run, SaveManager } = ArrowsGame; SaveManager.data.tutorialDone = true; Run.cur.level = 25; Game.startLevel(25); });
  await playing();
  let s = await st();
  check(['hintB', 'bomb', 'hammer', 'undo'].every(k => s[k].n === 1 && s[k].num === '1' && !s[k].ad) && !s.hintB.disabled && !s.bomb.disabled && !s.hammer.disabled && s.undo.disabled,
    'стартовый запас по 1, «Отмена» неактивна без ошибок', s);

  // Подсказка из запаса — без рекламы
  await page.click('#hintBtn');
  await wait(200);
  s = await st();
  check(s.hint >= 0 && s.hintB.n === 0 && s.rew.length === 0 && s.hintB.ad && s.an.includes('hint:stock'), 'подсказка из запаса: без рекламы, запас 0, дальше — AD', s);

  // Бомба: выбор клетки, отмена ✕ — запас не тратится; повторное нажатие той же кнопки — тоже отмена
  await page.click('#bombBtn');
  await wait(100);
  s = await st();
  const selOn = s.select === 'bomb' && s.selectBar && s.bomb.active && s.hammer.disabled;
  await page.click('#selectCancel');
  await wait(100);
  const s2 = await st();
  await page.click('#bombBtn');
  await page.click('#bombBtn');
  await wait(100);
  const s3 = await st();
  check(selOn && !s2.select && !s2.selectBar && s2.bomb.n === 1 && !s3.select && s3.bomb.n === 1, 'бомба: режим выбора, отмена (✕ и повторным нажатием) — запас цел', { s, s2, s3 });

  // Бомба: применение — стрелки 3×3 убраны, решаемо
  await page.click('#bombBtn');
  let pt = await cellXY('zone');
  const before = (await st()).remaining;
  await page.mouse.click(pt.x, pt.y);
  await wait(700);
  s = await st();
  check(s.remaining === before - pt.n && s.bomb.n === 0 && !s.select && s.solvable && s.bomb.ad && s.an.includes('bomb:stock'),
    'бомба: убраны ' + pt.n + ' стрелок 3×3, запас 0, поле решаемо', { s, before, n: pt.n });

  // Молот из запаса
  await page.click('#hammerBtn');
  pt = await cellXY('arrow');
  const b2 = (await st()).remaining;
  await page.mouse.click(pt.x, pt.y);
  await wait(700);
  s = await st();
  check(s.remaining === b2 - 1 && s.hammer.n === 0 && s.solvable && s.an.includes('hammer:stock'), 'молот: одна стрелка убрана, решаемо', { s, b2 });

  // Отмена: ошибка → сердце назад
  pt = await cellXY('blocked');
  await page.mouse.click(pt.x, pt.y);
  await wait(300);
  const afterErr = await st();
  await page.click('#undoBtn');
  await wait(300);
  s = await st();
  check(afterErr.lives === 2 && !afterErr.undo.disabled && s.lives === 3 && s.undo.n === 0 && s.errors === 0 && s.undo.disabled && s.an.includes('undo:stock'),
    'отмена: после ошибки активна, возвращает сердце', { afterErr, s });

  // Запас 0: бомба за рекламу (booster), награда → режим выбора; ✕ → бомба уходит в запас
  await ev(() => { window.__mock.script = ['adOpened', 'adRewarded', 'adClosed']; });
  await page.click('#bombBtn');
  await adDone();
  s = await st();
  const adSel = s.select === 'bomb' && s.rew[s.rew.length - 1] === 'booster';
  await page.click('#selectCancel');
  await wait(100);
  const s4 = await st();
  check(adSel && s4.bomb.n === 1 && !s4.bomb.ad, 'бомба за рекламу («booster»): награда → выбор; отмена → в запас', { s, s4 });

  // Закрыл рекламу раньше — без награды
  await ev(() => { window.__mock.script = ['adOpened', 'adClosed']; });
  await page.click('#hammerBtn');
  await adDone();
  s = await st();
  check(!s.select && s.hammer.n === 0 && s.rew[s.rew.length - 1] === 'booster', 'молот: реклама закрыта раньше — без награды', s);

  // Молот за рекламу — применение (source ad)
  await ev(() => { window.__mock.script = ['adOpened', 'adRewarded', 'adClosed']; });
  await page.click('#hammerBtn');
  await adDone();
  pt = await cellXY('arrow');
  const b3 = (await st()).remaining;
  await page.mouse.click(pt.x, pt.y);
  await wait(700);
  s = await st();
  check(s.remaining === b3 - 1 && s.hammer.n === 0 && s.an.includes('hammer:ad'), 'молот за рекламу: применён, source ad', s);

  // Подсказка за рекламу — плейсмент hint
  await ev(() => { window.__mock.script = ['adOpened', 'adRewarded', 'adClosed']; ArrowsGame.Renderer.hintIdx = -1; });
  await page.click('#hintBtn');
  await adDone();
  s = await st();
  check(s.hint >= 0 && s.rew[s.rew.length - 1] === 'hint' && s.an.includes('hint:ad'), 'подсказка за рекламу: плейсмент hint', s);

  // Отмена за рекламу
  pt = await cellXY('blocked');
  await page.mouse.click(pt.x, pt.y);
  await wait(300);
  await ev(() => { window.__mock.script = ['adOpened', 'adRewarded', 'adClosed']; });
  await page.click('#undoBtn');
  await adDone();
  s = await st();
  check(s.lives === 3 && s.an.includes('undo:ad'), 'отмена за рекламу: сердце возвращено', s);

  // Без rewarded (как CrazyGames): запас 0 → кнопки неактивны и без AD (подсказка — бесплатная 1 раз)
  await ev(() => { const { AdsManager, Game, SaveManager } = ArrowsGame; AdsManager.enabled = k => k !== 'rewarded'; SaveManager.data.boosters.bomb = 0; SaveManager.data.gifts.bomb = 0; Game.updateBoosters(); });
  s = await st();
  check(s.bomb.disabled && !s.bomb.ad && s.hammer.disabled && !s.hammer.ad && !s.hintB.ad, 'без рекламы за награду: запас 0 — неактивны, без AD', s);

  // Запас сохраняется: сохранение → загрузка (мок хранит облако в памяти страницы)
  s = await ev(() => {
    const { SaveManager, Boosters } = ArrowsGame;
    Boosters.add('bomb', 2);
    Boosters.add('hammer', 1, true);
    const json = JSON.stringify(SaveManager.data);
    SaveManager.data.boosters = { hint: 9, bomb: 9, hammer: 9, undo: 9 };
    SaveManager.data.gifts = { hint: 9, bomb: 9, hammer: 9, undo: 9 };
    SaveManager._apply(JSON.parse(json));
    const old = { best: 3, run: null };   // старое сохранение без бустеров — стартовый запас
    SaveManager._apply(old);
    const oldOk = Boosters.count('undo') === 1;
    SaveManager._apply(JSON.parse(json));
    return { bomb: Boosters.count('bomb'), hammer: Boosters.count('hammer'), giftHammer: SaveManager.data.gifts.hammer, oldOk };
  });
  check(s.bomb === 2 && s.hammer === 1 && s.giftHammer === 1 && s.oldOk, 'запас (и подарочный) сохраняется; старое сохранение — стартовый запас', s);

  if (errors.length) { console.log('Ошибки на странице:', errors); fail++; }
  console.log(fail ? '\nПРОВАЛ: ' + fail : '\nВсе проверки бустеров прошли');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
