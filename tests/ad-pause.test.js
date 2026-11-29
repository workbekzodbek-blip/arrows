/*
 * Тест «поле после рекламы»: игра на моке живой площадки (tests/mock-platform.js вместо
 * playgama-bridge.js), разные порядки событий рекламы/паузы/видимости/фокуса, дубли.
 * После каждой рекламы БЕЗ действий игрока: игра не на паузе, стрелки нарисованы,
 * первый же тап по свободной стрелке срабатывает.
 *   node tests/ad-pause.test.js [число случайных перестановок, по умолчанию 40]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const BASE = 'https://arrows.test/';   // не localhost: игра считает, что она на площадке
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

// базовые события из реального показа (ad opened → … → visible)
const CORE = ['adOpened', 'platPause', 'hidden', 'adClosed', 'platResume', 'visible'];

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function shuffle(arr, r) { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
// перестановка, в которой реклама открывается раньше, чем закрывается
function validOrder(s) { return s.indexOf('adOpened') < s.lastIndexOf('adClosed'); }

function scenarios(randomCount) {
  const list = [
    { name: 'как в отчёте: opened → pause → hidden → closed → resume → visible', s: CORE },
    { name: 'только реклама', s: ['adOpened', 'adClosed'] },
    { name: 'реклама не показана (failed)', s: ['adFailed'] },
    { name: 'площадка снимает паузу после закрытия с задержкой', s: ['platPause', 'adOpened', 'adClosed', 'wait:400', 'platResume'] },
    { name: 'видимость возвращается позже всего', s: ['hidden', 'adOpened', 'platPause', 'platResume', 'adClosed', 'wait:300', 'visible'] },
    { name: 'дубли паузы/видимости', s: ['adOpened', 'platPause', 'platPause', 'hidden', 'hidden', 'adOpened', 'adClosed', 'adClosed', 'platResume', 'platResume', 'visible', 'visible'] },
    { name: 'resume раньше pause (гонка)', s: ['platResume', 'adOpened', 'platPause', 'adClosed', 'platResume'] },
    { name: 'ПК: фокус ушёл в рекламу и не вернулся', s: ['blur', 'adOpened', 'platPause', 'adClosed', 'platResume'] },
    { name: 'телефон: blur + hidden, фокус не вернулся', s: ['adOpened', 'blur', 'hidden', 'platPause', 'adClosed', 'visible', 'platResume'] },
    { name: 'blur после закрытия рекламы', s: ['adOpened', 'platPause', 'adClosed', 'blur', 'platResume'] },
    { name: 'blur/focus дублями', s: ['blur', 'adOpened', 'blur', 'focus', 'blur', 'adClosed', 'blur'] },
    { name: 'звук площадки выкл/вкл', s: ['audioOff', 'adOpened', 'platPause', 'adClosed', 'audioOn', 'platResume'] }
  ];
  const r = rng(12345);
  const extra = ['blur', 'platPause', 'hidden', 'visible', 'platResume', 'adClosed'];
  for (let k = 0; list.length < 12 + randomCount; k++) {
    let s = shuffle(CORE, r);
    if (k % 2) s.splice(Math.floor(r() * s.length), 0, extra[Math.floor(r() * extra.length)]);  // дубль/лишнее
    if (k % 3 === 0) s.splice(Math.floor(r() * s.length), 0, 'blur');                         // фокус ушёл
    if (!validOrder(s)) continue;
    // площадка в конце всегда снимает свою паузу и показывает вкладку
    s = s.concat(['platResume', 'visible']);
    list.push({ name: 'случайный #' + k + ': ' + s.join(' → '), s });
  }
  return list;
}

(async () => {
  const n = parseInt(process.argv[2] || '40', 10);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 760 } });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.route(BASE + '**', route => {
    let p = new URL(route.request().url()).pathname.slice(1) || 'index.html';
    const file = p === 'playgama-bridge.js' ? path.join(__dirname, 'mock-platform.js') : path.join(ROOT, p);
    if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
    route.fulfill({ status: 200, contentType: TYPES[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) });
  });
  await page.goto(BASE + 'index.html?reset=1');
  await page.waitForFunction(() => window.__mock && window.__mock.log.includes('msg:game_ready'));
  await page.evaluate(() => ArrowsGame.Game.play());

  const st = () => page.evaluate(() => {
    const { Game, Renderer } = ArrowsGame;
    const c = Renderer.canvas, ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let px = 0; for (let i = 3; i < d.length; i += 4 * 7) if (d[i] > 200) px++;
    return {
      state: Game.state, paused: [...Game.pauses], level: Game.level,
      appeared: Renderer.readyAt <= Renderer.lastDrawT, pieces: Renderer.pieces.size, px,
      remaining: Game.board ? Game.board.remaining : -1
    };
  });

  const list = scenarios(n);
  let fail = 0;
  for (const sc of list) {
    await page.evaluate(s => { window.__mock.script = s; }, sc.s);
    // победа → экран «Уровень пройден» → «Дальше» (интерстишл со сценарием)
    await page.evaluate(() => ArrowsGame.Game.win());
    await page.waitForFunction(() => !document.getElementById('nextBtn') || ArrowsGame.Game.state === 'won');
    await page.waitForTimeout(600);
    await page.evaluate(() => ArrowsGame.Game.next());
    await page.waitForFunction(() => !window.__mock.running && ArrowsGame.Game.state === 'playing', null, { timeout: 30000 });
    await page.waitForTimeout(1600);   // игрок ничего не делает
    const s = await st();
    let ok = s.paused.length === 0 && s.appeared && s.px > 500 && s.pieces > 0;
    let tapped = false;
    if (ok) {
      // первый тап по свободной стрелке должен сработать
      const pt = await page.evaluate(() => {
        const { Game, Renderer } = ArrowsGame;
        const i = Game.board.removable()[0];
        const [x, y] = Renderer.cellCenter(i % Game.board.cols, (i / Game.board.cols) | 0);
        const r = Renderer.canvas.getBoundingClientRect();
        return { x: r.left + x, y: r.top + y };
      });
      await page.mouse.click(pt.x, pt.y);
      await page.waitForTimeout(50);
      const after = await page.evaluate(() => ArrowsGame.Game.board.remaining);
      tapped = after === s.remaining - 1;
      ok = tapped;
    }
    console.log((ok ? '✓ ' : '✗ ') + sc.name + (ok ? '' : '  ' + JSON.stringify(Object.assign(s, { tapped }))));
    if (!ok) {
      fail++;
      // восстановить окружение для следующего сценария
      await page.evaluate(() => { const m = window.__mock; ['focus', 'visible', 'platResume'].forEach(x => m.step(x)); });
      await page.waitForTimeout(100);
    }
  }
  if (errors.length) { console.log('Ошибки на странице:', errors); fail++; }
  console.log(fail ? '\nПРОВАЛ: ' + fail + ' из ' + list.length : '\nВсе ' + list.length + ' сценариев прошли');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
