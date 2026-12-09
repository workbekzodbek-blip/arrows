#!/usr/bin/env node
/*
 * promo/render.js — перегенерирует все промо-материалы одной командой.
 *
 *   node promo/render.js                 # всё: иконки, обложки, скриншоты, видео, promo-images.zip + promo-video.zip
 *   node promo/render.js icons covers    # только выбранные группы (icons|playgama|covers|screenshots|video|instagram|zip)
 *   node promo/render.js cover  --w 1200 --h 630 --variant A --lang ru --out my.png   # произвольный размер
 *   node promo/render.js icon   --size 256 [--maskable] --out icon.png
 *   node promo/render.js screenshot --w 1080 --h 1920 --shot 3 --lang en --out s.png
 *   node promo/render.js video  --w 1080 --h 1920 --lang ru --out v.mp4 [--fps 60]
 *
 * Нужны: Node.js, Playwright (Chromium), ffmpeg (для видео), zip (для архива).
 * Рисование — код в promo/src (Canvas + функции самой игры), картинок со стороны нет.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { execFileSync, spawn } = require('child_process');
const os = require('os');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');           // корень игры (index.html)
const OUT = __dirname;                               // promo/
const LANGS = ['ru', 'en'];
const VARIANTS = ['A', 'B'];
const COVER_SIZES = [[800, 470], [1560, 520], [1920, 1080], [800, 1200], [800, 800]];
const COVER_EXTRA = [[1080, 1920, 'A'], [1080, 1920, 'B']];   // отдельные размеры: вертикаль 9:16 для Playgama
const SHOT_SIZES = [[1080, 1920], [1920, 1080]];

// Скриншоты из настоящей игры: обучение → средний → сложный красивый → «Игра окончена» с «Новый рекорд!».
// Ходы — обычные тапы по стрелкам в порядке решения уровня. taps — паузы (мс) после каждого тапа.
// seed — зерно забега (как в игре: у каждого забега свои поля), чтобы номер уровня в HUD был
// правдоподобным для забега (до ~40); без seed — каноничные уровни (seed 0).
// gameOver: после ходов — ошибки (тапы по заблокированным стрелкам) до потери последнего сердца;
// prevBest — рекорд на старте забега (меньше счёта → «Новый рекорд!»).
const NB = '\u00A0';
const SHOTS = [
  { id: 1, name: 'tutorial', level: 1, appear: 1300, taps: [{ dirs: [0], gap: 340, gapL: 270 }],
    caption: { ru: `Убери все стрелки с${NB}поля`, en: 'Clear every arrow off the board' } },
  { id: 2, name: 'medium', level: 15, clear: 9, skipAppear: true, taps: [170, 120, 300],
    caption: { ru: 'Думай, в каком порядке', en: 'Find the right order' } },
  { id: 3, name: 'hard', level: 34, seed: 5, appear: 2300, taps: [{ dirs: [0, 1, 2, 3], gap: 340, gapL: 230 }],
    caption: { ru: 'Новые поля\nв каждом забеге', en: 'New boards every run' } },
  { id: 4, name: 'gameover', level: 24, seed: 2447, prevBest: 19, clear: 14, skipAppear: true, taps: [160, 140, 260],
    gameOver: { gaps: [420, 420], after: 1800 },
    caption: { ru: 'Побей свой рекорд!', en: 'Beat your best!' } }
];

// ---------------------------------------------------------------- аргументы
function parseArgs(argv) {
  const groups = [], opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) opt[k] = true; else { opt[k] = next; i++; }
    } else groups.push(a);
  }
  return { groups, opt };
}

// ---------------------------------------------------------------- статический сервер
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png' };
function serve() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const url = decodeURIComponent(req.url.split('?')[0]);
      const file = path.join(ROOT, url === '/' ? 'index.html' : url);
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(file).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

// ---------------------------------------------------------------- рендер холста в странице игры
async function openGame(browser, base, lang, viewport, dpr) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: dpr || 1 });
  const page = await ctx.newPage();
  page.on('pageerror', e => console.error('  [page error]', e.message));
  await page.goto(`${base}/index.html?lang=${lang}`);
  await page.waitForSelector('#menu:not(.hidden), #hud:not(.hidden)');   // новый игрок — сразу уровень 1
  return page;
}

async function artPage(browser, base) {
  const page = await openGame(browser, base, 'en', { width: 400, height: 300 });
  await page.addScriptTag({ path: path.join(__dirname, 'src', 'art.js') });
  await page.evaluate(() => Promise.all([
    document.fonts.load('900 100px Inter'), document.fonts.load('800 100px Inter')
  ]).catch(() => {}));
  return page;
}

async function drawPng(page, w, h, call) {
  const data = await page.evaluate(({ w, h, call }) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    if (call.kind === 'cover') PromoArt.cover(ctx, w, h, call.variant, call.lang, call.over);
    else if (call.kind === 'concept') PromoArt.iconConcept(ctx, w, call.n);
    else if (call.kind === 'sheet') PromoArt.conceptSheet(ctx, w, h);
    else if (call.kind === 'playgama') PromoArt.playgama(ctx, w, h, call.variant);
    else PromoArt.icon(ctx, w, call.maskable, call.design);
    return c.toDataURL('image/png');
  }, { w, h, call });
  return Buffer.from(data.split(',')[1], 'base64');
}

function save(file, buf) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
  console.log('  ✓', path.relative(OUT, file), `(${(buf.length / 1024).toFixed(0)} KB)`);
}

// ---------------------------------------------------------------- захват настоящей игры
// Страница игры с виртуальными часами (src/vclock.js) и «режиссёром» (src/director.js).
// Размер кадра w×h в пикселях = CSS-вьюпорт w/2 × h/2 при плотности 2 (как у телефона).
async function capturePage(browser, base, lang, w, h, dprOverride) {
  const dpr = dprOverride || (Math.min(w, h) >= 720 ? 2 : 1);
  const ctx = await browser.newContext({ viewport: { width: Math.round(w / dpr), height: Math.round(h / dpr) }, deviceScaleFactor: dpr });
  await ctx.addInitScript({ path: path.join(__dirname, 'src', 'vclock.js') });
  const page = await ctx.newPage();
  page.on('pageerror', e => console.error('  [page error]', e.message));
  await page.goto(`${base}/index.html?lang=${lang}`);
  await page.waitForSelector('#menu:not(.hidden), #hud:not(.hidden)');   // новый игрок — сразу уровень 1
  await page.addScriptTag({ path: path.join(__dirname, 'src', 'director.js') });
  await page.evaluate(() => __V.hookSounds());
  return page;
}
// Дать отработать ResizeObserver игры (реальное время) и перерисовать кадр без сдвига времени
async function settle(page) {
  await page.waitForTimeout(90);
  await page.evaluate(() => __V.step(0));
}

async function renderShot(browser, base, lang, w, h, sc, file) {
  const page = await capturePage(browser, base, lang, w, h);
  const cssH = h / (Math.min(w, h) >= 720 ? 2 : 1);
  const band = Math.round(cssH * (h > w ? 0.13 : 0.15));          // плашка ≤ 20% кадра
  await page.evaluate(({ sc, band, lang }) => {
    if (sc.caption) __D.caption(sc.caption[lang] || sc.caption.en, band);
    __D.start(sc.level, sc.clear || 0, !!sc.skipAppear, sc.seed || 0, sc.prevBest || 0);
  }, { sc, band, lang });
  await settle(page);
  await page.evaluate(({ sc, land }) => {
    __D.run(sc.appear || 0);
    for (const g of sc.taps || []) {
      if (typeof g === 'number') { __D.tapNext(); __D.run(g); }
      else { __D.tapFree(g.dirs); __D.run(land && g.gapL ? g.gapL : g.gap); }
    }
    if (sc.solveAll) {
      while (__D.remaining() > 0) { __D.tapNext(); __D.run(sc.gap || 100); }
      __D.run(sc.after || 1600);
    }
    if (sc.gameOver) {
      const g = sc.gameOver;
      for (let k = 0; __D.remaining() > 0 && window.ArrowsGame.Game.state === 'playing' && k < 10; k++) {
        __D.tapBlocked(); __D.run(g.gaps[k] || 0);
      }
      __D.run(g.after || 1600);
    }
  }, { sc, land: w > h });
  await settle(page);
  save(file, await page.screenshot({ type: 'png' }));
  await page.context().close();
}

async function renderScreenshots(browser, base, only) {
  for (const lang of LANGS) for (const [w, h] of SHOT_SIZES) for (const sc of SHOTS) {
    if (only && !only.includes(sc.id)) continue;
    await renderShot(browser, base, lang, w, h, sc, path.join(OUT, 'screenshots', lang, `${w}x${h}`, `${sc.id}-${sc.name}.png`));
  }
}

// ---------------------------------------------------------------- видео
// Ролик 15 с — один дубль настоящей игры, без склеек:
//   0–2 с   хук: честная позиция «свободна ровно одна стрелка» крупным планом + вопрос зрителю;
//   2–3.5 с напряжение: тап мимо → тряска, красная вспышка, минус сердце; тап по верной → вылетает;
//   3.4–11.3 с очистка: каждая стрелка вылетает по-настоящему, темп растёт, каскады;
//   11.8 с  последняя стрелка в slow-motion → быстрый экран «Уровень N пройден»;
//   13.45 с эндкард: иконка, название, «Сможешь очистить поле?».
const VIDEO_SIZES = [[1920, 1080], [1080, 1920]];
const VIDEO_CSS_SHORT = 432;                            // короткая сторона кадра в CSS-пикселях (1080 / 2.5)
const TRAILER = {
  // уровень хука в забеге с зерном seed: среди уровней 28–40 и зёрен 1–8000 — максимум «плотности»
  // позиции с ровно одной свободной стрелкой (36 стрелок блоком 6×8, см. hookState); номер в HUD — 32
  level: 32, seed: 2447,
  duration: 15,
  text: {
    ru: { hook1: 'Только один ход верный.', hook2: 'Какой?' },
    en: { hook1: 'Only one move works.', hook2: 'Which one?' }
  },
  t: { wrong: 2.0, key: 3.0, payoff: 3.42, follow: 3.0, hookOut: 3.12, clearEnd: 11.2, final: 11.72, endIn: 13.5 },
  // скорость игрового времени по времени ролика: разгон к концу, slow-motion последней стрелки,
  // экран «Уровень пройден» — ускоренно; между точками — плавно
  speed: [[0, 1], [7.4, 1], [10.6, 1.25], [11.4, 1.25], [11.68, 0.3], [12.24, 0.3], [12.4, 1.3], [13.5, 1.3], [13.7, 1]],
  endWipe: 0.7,   // тёмный эндкард поверх светлой карточки — наплыв мягче
  // ритм очистки: интервал между «долями» iv0 → iv1 (масштаб подбирается под t.clearEnd),
  // каскады: доля прогресса, с которой на долю приходится 2, 3, 4 стрелки; шаг внутри каскада
  rhythm: { iv0: 0.42, iv1: 0.16, curve: 1, g: [0.5, 0.85, 1.01], stagger: 0.075 },
  camPad: 0.22, pushIn: 0.06, camMinCells: 3.3, camTau: { zoom: 0.6, pan: 0.45 },
  follow: { push: 0.08, lean: 0.28 },        // очистка: наезд и «наклон» камеры к месту ходов
  // композиция в CSS-пикселях (кадр 432×768 и 768×432; HUD игры сверху / слева)
  layout: {
    port: { hook: { x: 16, y: 70, w: 400, l1: 27, l2: 48 },
      boxHook: { x: 8, y: 172, w: 416, h: 588 }, boxPlay: { x: 8, y: 70, w: 416, h: 690 } },
    land: { panel: 290, hook: { x: 16, y: 132, w: 258, l1: 30, l2: 56 },
      boxHook: { x: 292, y: 8, w: 468, h: 416 }, boxPlay: { x: 150, y: 8, w: 610, h: 416 } }
  }
};

// Честная позиция хука. Состояние, где свободна ровно одна стрелка k, — это ровно множество
// стрелок, которые (транзитивно) ждут k: всё остальное убирается по порядку решения уровня,
// а внутри этого множества свободна только k. Берём k с самым большим множеством и проверяем симуляцией.
function hookState(level, seed = 0) {
  const { LevelGenerator, Board } = require(path.join(ROOT, 'game.js'));
  const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  const d = LevelGenerator.generate(level, seed);
  const N = d.grid.length;
  const waits = Array.from({ length: N }, () => []);     // k → стрелки, у которых k на пути
  for (let j = 0; j < N; j++) {
    if (d.grid[j] < 0) continue;
    const [dx, dy] = DIRS[d.grid[j]];
    for (let c = j % d.cols + dx, r = ((j / d.cols) | 0) + dy; c >= 0 && c < d.cols && r >= 0 && r < d.rows; c += dx, r += dy) {
      if (d.grid[r * d.cols + c] >= 0) waits[r * d.cols + c].push(j);
    }
  }
  let best = null;
  for (let k = 0; k < N; k++) {
    if (d.grid[k] < 0) continue;
    const S = new Set([k]), st = [k];
    while (st.length) for (const j of waits[st.pop()]) if (!S.has(j)) { S.add(j); st.push(j); }
    if (!best || S.size > best.S.size) best = { k, S };
  }
  const clear = d.solution.filter(i => !best.S.has(i));
  const b = new Board(d);
  for (const i of clear) { if (!b.canRemove(i)) throw new Error('hookState: порядок нарушен'); b.remove(i); }
  const free = b.removable();
  if (free.length !== 1 || free[0] !== best.k) throw new Error('hookState: свободна не ровно одна стрелка');
  // неверный ход — «соблазнительная» стрелка: упирается прямо в ключевую, а до неё больше всего пустых клеток
  const gap = i => { let n = 0; const [dx, dy] = DIRS[b.grid[i]];
    for (let c = i % b.cols + dx, r = ((i / b.cols) | 0) + dy; c >= 0 && c < b.cols && r >= 0 && r < b.rows && b.grid[r * b.cols + c] < 0; c += dx, r += dy) n++;
    return n; };
  const wrong = [...best.S].filter(i => i !== best.k && b.firstBlocker(i) === best.k).sort((p, q) => gap(q) - gap(p))[0];
  let c0 = 99, r0 = 99, c1 = -1, r1 = -1;
  for (const i of best.S) { const c = i % d.cols, r = (i / d.cols) | 0; c0 = Math.min(c0, c); c1 = Math.max(c1, c); r0 = Math.min(r0, r); r1 = Math.max(r1, r); }
  return { d, b, Board, key: best.k, S: best.S, clear, wrong, box: [c0, r0, c1, r1] };
}

// Расписание очистки: «доли» с ускорением (интервал iv0 → iv1), на доле — каскад из g стрелок
// с шагом stagger. В каскад берём стрелки одного направления рядом друг с другом и «домино»
// (стрелка, стоявшая прямо за только что улетевшей). Последней остаётся стрелка, которая
// никому не мешает, — её ход отдельно, в slow-motion.
function clearSchedule(h, o) {
  const b = Object.assign(Object.create(h.Board.prototype), h.b, { grid: Int8Array.from(h.b.grid) });
  b.remove(h.key);
  const rc = i => [i % b.cols, (i / b.cols) | 0];
  const depth = new Map();
  { const t = Object.assign(Object.create(h.Board.prototype), b, { grid: Int8Array.from(b.grid) });
    for (let L = 0; t.remaining; L++) { const f = t.removable(); f.forEach(i => depth.set(i, L)); f.forEach(i => t.remove(i)); } }
  const maxD = Math.max(...depth.values());
  const final = [...depth].find(([, dd]) => dd === maxD)[0];
  const taps = [];
  let t = o.t0, ref = rc(h.wrong), refDir = b.grid[h.wrong], first = true;
  while (b.remaining > 1) {
    const u = Math.min(1, (t - o.t0) / (o.t1 - o.t0));
    const g = first ? 1 : u < o.g[0] ? 1 : u < o.g[1] ? 2 : u < o.g[2] ? 3 : 4;
    const grp = [];
    for (let s = 0; s < g && b.remaining > 1; s++) {
      let free = b.removable().filter(i => i !== final);
      if (!free.length) break;
      if (first) free = [h.wrong];                            // первый ход после ключевой — та, что была «мимо»
      const prev = grp.length ? grp[grp.length - 1] : null;
      const score = i => {
        const [c, r] = rc(i), p = prev != null ? rc(prev) : ref;
        let sc = Math.hypot(c - p[0], r - p[1]);
        if (prev != null && b.grid[i] === b.grid[prev]) sc -= (c === p[0] || r === p[1]) ? 4 : 2.5;
        if (prev == null && b.grid[i] === refDir) sc -= 0.8;
        return sc;
      };
      free.sort((p, q) => score(p) - score(q) || p - q);
      const i = free[0];
      grp.push(i);
      taps.push({ v: +(t + s * o.stagger).toFixed(3), i, inGroup: s, u });
      b.remove(i);
      first = false;
    }
    ref = rc(grp[grp.length - 1]); refDir = b.grid[grp[0]];
    t += o.iv0 + (o.iv1 - o.iv0) * Math.pow(u, o.curve) + (grp.length - 1) * o.stagger;
  }
  return { taps, final };
}

function trailerPlan() {
  const P = JSON.parse(JSON.stringify(TRAILER));
  const h = hookState(P.level, P.seed);
  P.key = h.key; P.wrong = h.wrong; P.clear = h.clear; P.hookBox = h.box;
  // темп подбираем так, чтобы обычные ходы закончились к t.clearEnd
  const base = Object.assign({ t0: P.t.payoff, t1: P.t.clearEnd }, P.rhythm);
  let lo = 0.4, hi = 3, sch = null;
  for (let it = 0; it < 40; it++) {
    const m = (lo + hi) / 2;
    sch = clearSchedule(h, Object.assign({}, base, { iv0: base.iv0 * m, iv1: base.iv1 * m }));
    if (sch.taps[sch.taps.length - 1].v > P.t.clearEnd) hi = m; else lo = m;
    P.tempo = { iv0: +(base.iv0 * m).toFixed(3), iv1: +(base.iv1 * m).toFixed(3) };
  }
  const ev = [];
  ev.push({ v: P.t.wrong, type: 'tap', i: h.wrong });
  ev.push({ v: P.t.key, type: 'tap', i: h.key, pitch: 1 });
  for (const x of sch.taps) ev.push({ v: x.v, type: 'tap', i: x.i, pitch: +(1 + 0.42 * x.u).toFixed(3), gain: x.inGroup ? 0.82 : 1 });
  ev.push({ v: P.t.final, type: 'tap', i: sch.final, slow: true });
  ev.push({ v: P.t.endIn + 0.2, type: 'sound', name: 'click', pitch: 1 });
  P.events = ev;
  P.final = sch.final;
  // палец: появляется, «думает» над соседней стрелкой, жмёт мимо, потом верно, и ведёт первые ходы
  const cols = h.d.cols, ctr = i => [i % cols + 0.5, ((i / cols) | 0) + 0.5];
  const w = ctr(h.wrong);
  const decoy = [...h.S].filter(i => i !== h.key && i !== h.wrong)
    .sort((p, q) => Math.hypot(ctr(p)[0] - w[0] + 0.01, ctr(p)[1] - w[1]) - Math.hypot(ctr(q)[0] - w[0] + 0.01, ctr(q)[1] - w[1]))[0];
  const path = [
    { v: 1.0, pt: [w[0] - 2.2, w[1] + 2.6] },
    { v: 1.42, pt: ctr(decoy) },
    { v: 1.6, pt: ctr(decoy) },
    { v: P.t.wrong, pt: w, tap: true },
    { v: P.t.wrong + 0.42, pt: [w[0] - 0.15, w[1] + 0.35] },
    { v: P.t.key, pt: ctr(h.key), tap: true }
  ];
  const lead = sch.taps.slice(0, 5);
  lead.forEach(x => path.push({ v: x.v, pt: ctr(x.i), tap: true }));
  P.finger = { from: 1.0, to: lead[lead.length - 1].v + 0.12, path };
  return P;
}

function ffmpeg(args, opts) {
  return spawn('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args], opts || { stdio: ['pipe', 'inherit', 'inherit'] });
}
const waitExit = proc => new Promise((res, rej) => proc.on('close', code => (code === 0 ? res() : rej(new Error('ffmpeg exit ' + code)))));

async function renderVideo(browser, base, lang, w, h, file, fps) {
  fps = fps || 60;
  const t0 = Date.now();
  const plan = trailerPlan();
  const dpr = Math.min(w, h) / VIDEO_CSS_SHORT;
  const page = await capturePage(browser, base, lang, w, h, dpr);
  await page.addScriptTag({ path: path.join(__dirname, 'src', 'art.js') });
  await page.addScriptTag({ path: path.join(__dirname, 'src', 'trailer.js') });
  await page.evaluate(() => Promise.all(['800 40px Inter', '900 40px Inter'].map(f => document.fonts.load(f))).catch(() => {}));
  await page.evaluate(({ plan, lang }) => __T.setup(plan, lang), { plan, lang });
  await settle(page);
  const log = await page.evaluate(() => __T.ready());
  await settle(page);
  if (lang === LANGS[0] && w > h) log.forEach(l => console.log('  ·', l));

  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arrows-video-'));
  const vOnly = path.join(tmp, 'video.mp4'), wavFile = path.join(tmp, 'audio.wav');
  const enc = ffmpeg(['-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-i', '-',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-an', vOnly]);
  const frames = Math.round(plan.duration * fps);
  const states = {};
  for (let f = 0; f < frames; f++) {
    const st = await page.evaluate(v => __T.frame(v), f / fps);
    if (!states[st]) states[st] = (f / fps).toFixed(2);
    const png = await page.screenshot({ type: 'png' });
    if (!enc.stdin.write(png)) await new Promise(r => enc.stdin.once('drain', r));
  }
  enc.stdin.end();
  await waitExit(enc);

  // звук: события игры по времени ролика + музыка игры (тише звуков)
  const events = await page.evaluate(() => __T.sounds);
  // музыка — на игровом уровне громкости (AudioManager.MUSIC_VOLUME), звуки — как в игре (0.7)
  const wav = await page.evaluate(({ ev, dur }) => __T.renderAudio(ev, dur, ArrowsGame.AudioManager.MUSIC_VOLUME, 0.7), { ev: events, dur: plan.duration });
  fs.writeFileSync(wavFile, Buffer.from(wav, 'base64'));
  await page.context().close();

  // громкость: двухпроходная линейная нормализация до −16 LUFS (соотношение звуков и музыки сохраняется)
  const meas = await new Promise((res, rej) => {
    const pr = spawn('ffmpeg', ['-hide_banner', '-nostats', '-i', wavFile, '-af', 'loudnorm=I=-16:TP=-1.5:LRA=20:print_format=json', '-f', 'null', '-']);
    let err = ''; pr.stderr.on('data', d => { err += d; });
    pr.on('close', () => { try { res(JSON.parse(err.slice(err.lastIndexOf('{')))); } catch (e) { rej(e); } });
  });
  const ln = `loudnorm=I=-16:TP=-1.5:LRA=20:measured_I=${meas.input_i}:measured_TP=${meas.input_tp}` +
    `:measured_LRA=${meas.input_lra}:measured_thresh=${meas.input_thresh}:offset=${meas.target_offset}:linear=true`;
  const dur = plan.duration;
  const mux = ffmpeg(['-i', vOnly, '-i', wavFile, '-map', '0:v', '-map', '1:a', '-c:v', 'copy',
    '-af', `${ln},afade=t=out:st=${(dur - 0.5).toFixed(2)}:d=0.5`,
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', '-shortest', file]);
  await waitExit(mux);
  if (process.env.PROMO_KEEP) console.log('  (временные файлы оставлены:', tmp + ')');
  else fs.rmSync(tmp, { recursive: true, force: true });
  const mb = fs.statSync(file).size / 1048576;
  console.log('  ✓', path.relative(OUT, file), `(${mb.toFixed(1)} MB, ${frames} кадров, ${events.length} звуков, ` +
    `победа ${states.won || '—'} с, ${((Date.now() - t0) / 1000).toFixed(0)} с)`);
}

async function renderVideos(browser, base) {
  for (const lang of LANGS) for (const [w, h] of VIDEO_SIZES) {
    await renderVideo(browser, base, lang, w, h, path.join(OUT, 'video', lang, `arrow-logic-${lang}-${w}x${h}.mp4`));
  }
}

// ---------------------------------------------------------------- проверка видео
// 1) Склейки. Кадры уменьшаются до 160×90 (серые) и бьются на блоки 8×8. Блок «изменился»,
//    если его нельзя найти в соседнем кадре со сдвигом до ±10 пикселей (≈ ±120 px в кадре 1920;
//    средняя разница > 12);
//    сравнение в обе стороны — ловится и появившееся, и пропавшее содержимое. Движение
//    (полёт стрелок, камера) так объясняется, а склейка — нет. Склейка: изменилось ≥ 6 % блоков
//    и втрое больше, чем в соседних кадрах. Проверено на прошлой версии ролика: обе её склейки
//    дают 7,7–16 % блоков, а быстрые полёты и камера нового ролика — не больше 2,3 %.
//    С «сочными» эффектами (тряска камеры при ошибке, «поп» и искры улёта на контрастных плитках)
//    порог — 6 % и кадры слегка размыты (дрожание на доли пикселя); вырезка 5→8 с ролика даёт 16 %.
// 2) Статика: подряд идущие кадры (¼ разрешения) без заметного изменения
//    (меньше 24 пикселей с |Δ| ≥ 3) — не дольше 0,7 с.
// 3) Контактный лист: кадр каждые 0,5 с с отметкой времени.
function probe(file) {
  const out = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,r_frame_rate,nb_frames', '-of', 'json', file]);
  const s = JSON.parse(out).streams[0];
  const [a, b] = s.r_frame_rate.split('/').map(Number);
  return { w: s.width, h: s.height, fps: a / b, frames: +s.nb_frames };
}
function grayFrames(file, w, h, blur) {
  const buf = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `scale=${w}:${h}:flags=area,format=gray${blur ? ',gblur=sigma=' + blur : ''}`, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 30 });
  const n = Math.floor(buf.length / (w * h));
  return { n, at: k => buf.subarray(k * w * h, (k + 1) * w * h) };
}
function changedBlocks(a, b, w, h, R, thr) {
  let ch = 0, tot = 0;
  const lim = thr * 64;
  for (let by = 0; by + 8 <= h; by += 8) for (let bx = 0; bx + 8 <= w; bx += 8) {
    tot++;
    let best = Infinity;
    for (let r = 0; r <= R && best > lim; r++) {          // от малых сдвигов к большим, пока блок не найден
      for (let dy = -r; dy <= r && best > lim; dy++) for (let dx = -r; dx <= r && best > lim; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        if (bx + dx < 0 || by + dy < 0 || bx + dx + 8 > w || by + dy + 8 > h) continue;
        let sad = 0;
        for (let y = 0; y < 8 && sad < best; y++) {
          const ra = (by + dy + y) * w + bx + dx, rb = (by + y) * w + bx;
          for (let x = 0; x < 8; x++) sad += Math.abs(a[ra + x] - b[rb + x]);
        }
        if (sad < best) best = sad;
      }
    }
    if (best > lim) ch++;
  }
  return ch / tot;
}
function checkVideo(file, sheetFile) {
  const p = probe(file);
  const land = p.w > p.h;
  const [sw, sh] = land ? [160, 90] : [90, 160];
  const small = grayFrames(file, sw, sh, 0.8);   // лёгкое размытие: дрожание камеры на доли пикселя — не склейка
  const ch = [0];
  // в обе стороны: появившееся (нет в прошлом кадре) и пропавшее (нет в новом)
  for (let k = 1; k < small.n; k++) {
    const a = small.at(k - 1), b = small.at(k);
    ch.push(Math.max(changedBlocks(a, b, sw, sh, 10, 12), changedBlocks(b, a, sw, sh, 10, 12)));
  }
  const jumps = [];
  let maxC = 0, maxAt = 0;
  for (let k = 1; k < ch.length; k++) {
    const near = [];
    for (let j = Math.max(1, k - 15); j <= Math.min(ch.length - 1, k + 15); j++) if (j !== k) near.push(ch[j]);
    near.sort((x, y) => x - y);
    const med = near.length ? near[near.length >> 1] : 0;
    if (ch[k] > maxC) { maxC = ch[k]; maxAt = k / p.fps; }
    if (ch[k] >= 0.06 && ch[k] > 3 * med + 0.008) jumps.push({ t: +(k / p.fps).toFixed(2), blocks: +(ch[k] * 100).toFixed(1) });
  }
  const [qw, qh] = [Math.round(p.w / 4), Math.round(p.h / 4)];
  const q = grayFrames(file, qw, qh);
  const statics = [];
  let run = 0, longest = 0, longestAt = 0;
  for (let k = 1; k <= q.n; k++) {
    let moved = 0;
    if (k < q.n) { const a = q.at(k - 1), b = q.at(k); for (let i = 0; i < a.length && moved < 24; i++) if (Math.abs(a[i] - b[i]) >= 3) moved++; }
    if (k < q.n && moved < 24) run++;
    else {
      if (run / p.fps > longest) { longest = run / p.fps; longestAt = (k - run - 1) / p.fps; }
      if (run / p.fps > 0.7) statics.push({ from: +((k - run - 1) / p.fps).toFixed(2), dur: +(run / p.fps).toFixed(2) });
      run = 0;
    }
  }
  // контактный лист: кадр каждые 0,5 с, подпись времени
  const font = ['/usr/share/fonts/opentype/inter/Inter-Bold.otf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'].find(f => fs.existsSync(f));
  const tw = land ? 384 : 216, th = land ? 216 : 384, cols = land ? 6 : 10;
  const count = Math.ceil(p.frames / p.fps / 0.5), rows = Math.ceil(count / cols);
  const label = `drawtext=${font ? `fontfile=${font}:` : ''}text='%{eif\\:t\\:d}.%{eif\\:mod(t*10\\,10)\\:d} s':x=8:y=8:fontsize=${land ? 20 : 18}:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=5`;
  if (sheetFile) {
    fs.mkdirSync(path.dirname(sheetFile), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', file, '-vf',
      `select='isnan(prev_selected_t)+gte(t-prev_selected_t\\,0.499)',scale=${tw}:${th},${label},tile=${cols}x${rows}:padding=4:color=white`,
      '-frames:v', '1', '-q:v', '3', sheetFile]);
  }
  const ok = !jumps.length && !statics.length;
  return { ok, jumps, statics, maxBlocks: +(maxC * 100).toFixed(1), maxAt: +maxAt.toFixed(2), longest: +longest.toFixed(2), longestAt: +longestAt.toFixed(2) };
}

function checkVideos(files) {
  const list = files && files.length ? files.map(f => path.resolve(f))
    : LANGS.flatMap(lang => VIDEO_SIZES.map(([w, h]) => path.join(OUT, 'video', lang, `arrow-logic-${lang}-${w}x${h}.mp4`)));
  const lines = [];
  let allOk = true;
  for (const file of list) {
    if (!fs.existsSync(file)) continue;
    const name = path.basename(file, '.mp4');
    const sheet = path.join(OUT, 'video', 'check', `${name}-contact.jpg`);
    const r = checkVideo(file, sheet);
    allOk = allOk && r.ok;
    const line = `${r.ok ? '✓' : '✗'} ${name}: склеек ${r.jumps.length} (макс. ${r.maxBlocks} % блоков без объяснения движением, на ${r.maxAt} с), ` +
      `статики > 0,7 с: ${r.statics.length} (самый долгий неподвижный участок ${r.longest} с на ${r.longestAt} с)` +
      (r.jumps.length ? '\n    склейки: ' + JSON.stringify(r.jumps.slice(0, 8)) : '') +
      (r.statics.length ? '\n    статика: ' + JSON.stringify(r.statics) : '');
    console.log(' ', line);
    lines.push(line);
  }
  if (lines.length) fs.writeFileSync(path.join(OUT, 'video', 'check', 'report.txt'), lines.join('\n') + '\n');
  return allOk;
}

// ---------------------------------------------------------------- архив
// Два архива, каждый < 50 МБ (лимит GitHub): картинки+тексты и видео.
// Прежний promo-all.zip (56 МБ) больше не собирается — он в .gitignore.
// Обложки и скриншоты на тёмном градиенте с искрами в PNG весят много (≈ 50 МБ вместе) —
// перед упаковкой сжимаем их pngquant (палитра, качество 90–100: на глаз не отличить, ×5–7 меньше).
// Иконки и картинки Playgama — без потерь. Нет pngquant — пропуск с предупреждением.
function squeezePngs() {
  try { execFileSync('pngquant', ['--version'], { stdio: 'ignore' }); } catch (e) {
    console.log('  · pngquant не установлен — обложки и скриншоты не сжаты (apt-get install pngquant)'); return;
  }
  const files = [];
  const walk = d => { if (!fs.existsSync(d)) return; for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (f.endsWith('.png')) files.push(p); } };
  walk(path.join(OUT, 'covers')); walk(path.join(OUT, 'screenshots'));
  for (const f of files) {
    // код 98/99 — «не меньше» / «качество ниже порога»: файл остаётся как есть
    try { execFileSync('pngquant', ['--quality', '90-100', '--speed', '1', '--skip-if-larger', '--strip', '--force', '--ext', '.png', f]); } catch (e) { if (e.status !== 98 && e.status !== 99) throw e; }
  }
  console.log(`  · pngquant: ${files.length} обложек и скриншотов`);
}

function packZip() {
  squeezePngs();
  const packs = [
    ['promo-images.zip', ['icons', 'playgama', 'covers', 'screenshots', 'descriptions.md', 'README.md']],
    ['promo-video.zip', ['video', 'README.md']]
  ];
  for (const [name, list] of packs) {
    const zipFile = path.join(OUT, name);
    fs.rmSync(zipFile, { force: true });
    const items = list.filter(x => fs.existsSync(path.join(OUT, x)));
    execFileSync('zip', ['-q', '-r', '-X', zipFile, ...items, '-x', 'video/check/*'], { cwd: OUT });
    const mb = fs.statSync(zipFile).size / 1048576;
    console.log(`  ${mb < 50 ? '✓' : '✗'} ${name}`, `(${mb.toFixed(1)} MB)`);
  }
}

// ---------------------------------------------------------------- группы
async function renderIcons(browser, base) {
  const page = await artPage(browser, base);
  save(path.join(OUT, 'icons', 'icon-512.png'), await drawPng(page, 512, 512, { kind: 'icon' }));
  save(path.join(OUT, 'icons', 'icon-1024.png'), await drawPng(page, 1024, 1024, { kind: 'icon' }));
  save(path.join(OUT, 'icons', 'icon-maskable-512.png'), await drawPng(page, 512, 512, { kind: 'icon', maskable: true }));
  // вариант B для A/B-теста иконки (Яндекс Игры) — концепт 3 «Каскад»
  save(path.join(OUT, 'icons', 'ab', 'icon-B-512.png'), await drawPng(page, 512, 512, { kind: 'concept', n: 3 }));
  await page.context().close();
}

// Концепты новой иконки (основную не заменяют): 512 и 64 px + лист сравнения с макетом каталога
async function renderConcepts(browser, base) {
  const page = await artPage(browser, base);
  const dir = path.join(OUT, 'icons', 'concepts');
  for (let n = 1; n <= 4; n++) {
    for (const s of [512, 64]) save(path.join(dir, `concept-${n}-${s}.png`), await drawPng(page, s, s, { kind: 'concept', n }));
  }
  const [w, h] = await page.evaluate(() => PromoArt.conceptSheet.size);
  save(path.join(dir, 'sheet.png'), await drawPng(page, w, h, { kind: 'sheet' }));
  await page.context().close();
}

// Картинки для формы Playgama: A — концепт 1 «Прорыв» (основная иконка), B — концепт 3 «Каскад»
const PLAYGAMA_SIZES = [[1024, 1024], [800, 800], [1080, 1920]];
async function renderPlaygama(browser, base, only) {
  const page = await artPage(browser, base);
  for (const v of only ? [only] : VARIANTS) for (const [w, h] of PLAYGAMA_SIZES) {
    save(path.join(OUT, 'playgama', v, `arrow-logic-${v}-${w}x${h}.png`), await drawPng(page, w, h, { kind: 'playgama', variant: v }));
  }
  await page.context().close();
}

async function renderCovers(browser, base) {
  const page = await artPage(browser, base);
  for (const lang of LANGS) for (const v of VARIANTS) for (const [w, h] of COVER_SIZES) {
    save(path.join(OUT, 'covers', lang, `cover-${w}x${h}-${v}.png`), await drawPng(page, w, h, { kind: 'cover', variant: v, lang }));
  }
  for (const lang of LANGS) for (const [w, h, v] of COVER_EXTRA) {
    save(path.join(OUT, 'covers', lang, `cover-${w}x${h}-${v}.png`), await drawPng(page, w, h, { kind: 'cover', variant: v, lang }));
  }
  await page.context().close();
}

// Instagram (promo/instagram/): сторис 1080×1920 — страница игры 540×960 при плотности 2.
// Верхние и нижние 250 px — без важного (интерфейс Instagram), проверяется по рамкам блоков.
const INSTA_SAFE = 250;
async function renderInstagram(browser, base) {
  const W = 1080, H = 1920, dpr = 2;
  for (const lang of ['ru']) {
    const page = await openGame(browser, base, lang, { width: W / dpr, height: H / dpr }, dpr);
    await page.addScriptTag({ path: path.join(__dirname, 'src', 'art.js') });
    await page.addScriptTag({ path: path.join(__dirname, 'src', 'instagram.js') });
    await page.evaluate(() => Promise.all(['900', '800', '700'].map(w => document.fonts.load(`${w} 40px Inter`))).catch(() => {}));
    const boxes = await page.evaluate(({ lang, W, H, safe }) => PromoInsta.storyLeaderboard(lang, W, H, safe),
      { lang, W: W / dpr, H: H / dpr, safe: INSTA_SAFE / dpr });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(200);
    const top = boxes.head.top * dpr, bottom = boxes.foot.bottom * dpr;
    const ok = top >= INSTA_SAFE && bottom <= H - INSTA_SAFE && boxes.head.bottom <= boxes.card.top && boxes.card.bottom <= boxes.foot.top;
    console.log(`  ${ok ? '✓' : '✗'} безопасные зоны: важное ${Math.round(top)}–${Math.round(bottom)} px из ${H}`);
    if (!ok) process.exitCode = 1;
    save(path.join(OUT, 'instagram', `story-leaderboard-${lang}-${W}x${H}.png`), await page.screenshot({ type: 'png' }));
    await page.context().close();
  }
}

// ---------------------------------------------------------------- main
async function main() {
  const { groups, opt } = parseArgs(process.argv.slice(2));
  const all = groups.length === 0;
  const want = g => all || groups.includes(g);
  if (groups[0] === 'check') {                       // node promo/render.js check [файлы.mp4…]
    console.log('Проверка видео');
    if (!checkVideos(groups.slice(1))) process.exitCode = 1;
    return;
  }
  const srv = await serve();
  const base = `http://127.0.0.1:${srv.address().port}`;
  const browser = await chromium.launch();
  try {
    if (groups.includes('cover') || groups.includes('icon')) {
      const page = await artPage(browser, base);
      if (groups.includes('cover')) {
        const w = +opt.w || 800, h = +opt.h || 470;
        save(path.resolve(opt.out || `cover-${w}x${h}-${opt.variant || 'A'}-${opt.lang || 'ru'}.png`),
          await drawPng(page, w, h, { kind: 'cover', variant: opt.variant || 'A', lang: opt.lang || 'ru' }));
      } else {
        const s = +opt.size || 512;
        save(path.resolve(opt.out || `icon-${s}${opt.maskable ? '-maskable' : ''}.png`), await drawPng(page, s, s, { kind: 'icon', maskable: !!opt.maskable, design: opt.design }));
      }
      return;
    }
    if (groups.includes('video') && (opt.w || opt.out)) {
      const w = +opt.w || 1920, h = +opt.h || 1080, lang = opt.lang || 'ru';
      const out = path.resolve(opt.out || `video-${lang}-${w}x${h}.mp4`);
      await renderVideo(browser, base, lang, w, h, out, +opt.fps || 60);
      if (!checkVideos([out])) process.exitCode = 1;
      return;
    }
    if (groups.includes('screenshot')) {
      const sc = Object.assign({}, SHOTS.find(x => x.id === (+opt.shot || 1)));
      if (opt.level) sc.level = +opt.level;
      const w = +opt.w || 1080, h = +opt.h || 1920;
      await renderShot(browser, base, opt.lang || 'ru', w, h, sc, path.resolve(opt.out || `screenshot-${sc.id}-${w}x${h}-${opt.lang || 'ru'}.png`));
      return;
    }
    if (want('icons')) { console.log('Иконки'); await renderIcons(browser, base); }
    if (want('concepts')) { console.log('Концепты иконки'); await renderConcepts(browser, base); }
    if (want('playgama')) { console.log('Playgama'); await renderPlaygama(browser, base, opt.variant); }
    if (want('covers')) { console.log('Обложки'); await renderCovers(browser, base); }
    if (want('screenshots')) { console.log('Скриншоты'); await renderScreenshots(browser, base); }
    if (want('video')) {
      console.log('Видео'); await renderVideos(browser, base);
      console.log('Проверка видео'); if (!checkVideos()) process.exitCode = 1;
    }
    if (want('instagram')) { console.log('Instagram'); await renderInstagram(browser, base); }
    if (want('zip')) { console.log('Архив'); packZip(); }
  } finally {
    await browser.close();
    srv.close();
  }
}

if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
module.exports = { serve, artPage, drawPng, openGame, capturePage, settle, renderShot, renderVideo, SHOTS, trailerPlan, hookState, checkVideo, changedBlocks, grayFrames, TRAILER };
