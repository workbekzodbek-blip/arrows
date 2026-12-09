/*
 * Тест ежедневного подарка на моке площадки (tests/mock-platform.js), даты подменяются (Daily.now):
 *   — новый игрок: автостарт уровня 1, в первый день окна подарка нет (и в меню тоже);
 *   — со 2-го дня: окно в меню при первом заходе за день; «Открыть» — награда сразу в запасе,
 *     «Забрать» — окно закрыто; второй раз за день — нет;
 *   — серия: д1 Подсказка, д2 Молот, д3 Бомба, д4 Отмена, д5 2 Подсказки, д6 2 Бомбы,
 *     д7 сундук (по 2 каждого), после 7-го — снова д1; пропуск дня — серия с начала;
 *   — часы назад — подарка нет; daily_gift_claimed(day) в аналитике.
 *   node tests/daily.test.js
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
  const page = await browser.newPage({ viewport: { width: 360, height: 700 } });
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
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const wait = ms => page.waitForTimeout(ms);

  let fail = 0;
  const check = (ok, name, info) => {
    console.log((ok ? '✓ ' : '✗ ') + name + (ok ? '' : '  ' + JSON.stringify(info)));
    if (!ok) fail++;
  };
  // смещение даты: offset дней от настоящего «сегодня» (в 12:00 по местному времени)
  const setDay = off => ev(off => {
    const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + off);
    ArrowsGame.Daily.now = () => new Date(d.getTime());
  }, off);
  const st = () => ev(() => {
    const { Game, Boosters, SaveManager, Analytics } = ArrowsGame;
    return {
      state: Game.state, open: !document.getElementById('daily').classList.contains('hidden'),
      today: [...document.querySelectorAll('.dday')].findIndex(e => e.classList.contains('today')) + 1,
      btn: document.getElementById('dailyBtn').textContent,
      items: document.querySelectorAll('.daily-item').length,
      gifts: Object.assign({}, SaveManager.data.gifts), n: { hint: Boosters.count('hint'), bomb: Boosters.count('bomb'), hammer: Boosters.count('hammer'), undo: Boosters.count('undo') },
      daily: Object.assign({}, SaveManager.data.daily),
      an: Analytics.sent.filter(e => e.name === 'daily_gift_claimed').map(e => e.data.day)
    };
  });
  // заход в меню в день off: окно есть? → открыть и забрать; возвращает день серии (0 — окна нет)
  const visit = async off => {
    await setDay(off);
    await ev(() => { const { Game } = ArrowsGame; if (Game.state === 'playing') Game.goHome(); else Game.openMenu(); });
    await wait(150);
    const s = await st();
    if (!s.open) return { day: 0, s };
    const g0 = s.gifts;
    await page.click('#dailyBtn');   // «Открыть»
    await wait(250);
    const s2 = await st();
    await page.click('#dailyBtn');   // «Забрать»
    await wait(150);
    const s3 = await st();
    const got = {};
    for (const k in s2.gifts) if (s2.gifts[k] !== g0[k]) got[k] = s2.gifts[k] - g0[k];
    return { day: s.today, got, opened: s2.items > 0 && s2.btn !== s.btn, closed: !s3.open, s: s3 };
  };

  let s = await st();
  check(s.state === 'playing' && !s.open && s.daily.first > 0, 'новый игрок: автостарт уровня 1, окна подарка нет', s);
  let r = await visit(0);
  check(r.day === 0, 'первый день игры — в меню подарка нет', r);

  const expect = [null, { hint: 1 }, { hammer: 1 }, { bomb: 1 }, { undo: 1 }, { hint: 2 }, { bomb: 2 }, { hint: 2, bomb: 2, hammer: 2, undo: 2 }];
  let okSeries = true;
  const series = [];
  for (let d = 1; d <= 7; d++) {
    r = await visit(d);
    series.push(r.day);
    if (r.day !== d || JSON.stringify(r.got) !== JSON.stringify(expect[d]) || !r.opened || !r.closed) { okSeries = false; console.log('   день', d, JSON.stringify(r)); }
  }
  check(okSeries, 'серия 7 дней: награды по дням, сундук на 7-й, окно «Открыть» → «Забрать»', series);
  r = await visit(7);
  check(r.day === 0, 'второй заход в тот же день — окна нет', r);
  r = await visit(8);
  check(r.day === 1, 'после 7-го дня — снова день 1', r);
  r = await visit(9);
  check(r.day === 2, 'следующий день — день 2', r);
  r = await visit(11);
  check(r.day === 1, 'пропуск дня — серия с начала', r);
  r = await visit(5);
  check(r.day === 0, 'часы назад — подарка нет', r);
  s = await st();
  check(s.an.join() === '1,2,3,4,5,6,7,1,2,1', 'аналитика daily_gift_claimed(day)', s.an);
  // подарочные тратятся первыми и учитываются в аналитике как gift
  await ev(() => { const { Game, Run } = ArrowsGame; Game.play(); });
  await page.waitForFunction(() => ArrowsGame.Game.state === 'playing' && ArrowsGame.Renderer.readyAt <= ArrowsGame.Renderer.lastDrawT, null, { timeout: 10000 });
  await wait(350);
  const before = await st();
  await page.click('#hintBtn');
  await wait(200);
  s = await ev(() => ({ an: ArrowsGame.Analytics.sent.filter(e => e.name === 'booster_used').map(e => e.data.type + ':' + e.data.source), gifts: ArrowsGame.SaveManager.data.gifts.hint, stock: ArrowsGame.SaveManager.data.boosters.hint }));
  check(s.an.includes('hint:gift') && s.gifts === before.gifts.hint - 1, 'подарочная подсказка тратится первой (source gift)', { before: before.gifts, s });

  if (errors.length) { console.log('Ошибки на странице:', errors); fail++; }
  console.log(fail ? '\nПРОВАЛ: ' + fail : '\nВсе проверки ежедневного подарка прошли');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
