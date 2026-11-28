#!/usr/bin/env node
/*
 * promo/render.js — перегенерирует все промо-материалы одной командой.
 *
 *   node promo/render.js                 # всё: иконки, обложки, скриншоты, видео, promo-all.zip
 *   node promo/render.js icons covers    # только выбранные группы (icons|covers|screenshots|video|zip)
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
const SHOT_SIZES = [[1080, 1920], [1920, 1080]];

// Скриншоты из настоящей игры: обучение → средний → сложный красивый → победа.
// Ходы — обычные тапы по стрелкам в порядке решения уровня. taps — паузы (мс) после каждого тапа.
const NB = '\u00A0';
const SHOTS = [
  { id: 1, name: 'tutorial', level: 1, appear: 1300, taps: [{ dirs: [0], gap: 340, gapL: 270 }],
    caption: { ru: `Убери все стрелки с${NB}поля`, en: 'Clear every arrow off the board' } },
  { id: 2, name: 'medium', level: 35, clear: 9, skipAppear: true, taps: [170, 120, 300],
    caption: { ru: 'Думай, в каком порядке', en: 'Find the right order' } },
  { id: 3, name: 'hard', level: 118, appear: 2300, taps: [{ dirs: [0, 1, 2, 3], gap: 340, gapL: 230 }],
    caption: { ru: `1000+ уровней и${NB}хитрые фигуры`, en: '1000+ levels, tricky shapes' } },
  { id: 4, name: 'win', level: 35, solveAll: true, gap: 110, after: 1800,
    caption: { ru: 'Без таймера.\nТолько логика', en: 'No timer. Just logic' } }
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
  await page.waitForSelector('#menu:not(.hidden)');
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
async function capturePage(browser, base, lang, w, h) {
  const dpr = Math.min(w, h) >= 720 ? 2 : 1;
  const ctx = await browser.newContext({ viewport: { width: Math.round(w / dpr), height: Math.round(h / dpr) }, deviceScaleFactor: dpr });
  await ctx.addInitScript({ path: path.join(__dirname, 'src', 'vclock.js') });
  const page = await ctx.newPage();
  page.on('pageerror', e => console.error('  [page error]', e.message));
  await page.goto(`${base}/index.html?lang=${lang}`);
  await page.waitForSelector('#menu:not(.hidden)');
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
    __D.start(sc.level, sc.clear || 0, !!sc.skipAppear);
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
const VIDEO_SIZES = [[1920, 1080], [1080, 1920]];

// Монтажный лист ролика (мс от начала). Все ходы — настоящие тапы по стрелкам
// в порядке решения уровня; между сценами — склейки (новый уровень появляется волной).
function videoPlan() {
  const A = [];
  // 0–2.5 с — хук: каскад на большом круглом поле (уровень 150); к первому кадру он уже идёт
  A.push({ t: -700, type: 'start', level: 150, clear: 12, skipAppear: true });
  for (let t = -650; t <= 2420; t += 45) A.push({ t, type: 'tap' });
  // 2.5–5.7 с — простые ходы: уровень 1, спокойные тапы с отметкой касания
  A.push({ t: 2500, type: 'start', level: 1 });
  for (const t of [3250, 3750, 4250, 4750, 5200]) A.push({ t, type: 'tap', ripple: true });
  // 5.75–9.3 с — насыщенное поле: «сердце» 118, волна появления, тапы с ускорением
  A.push({ t: 5750, type: 'start', level: 118 });
  for (let t = 6950, gap = 260; t < 9300; t += gap, gap = Math.max(120, gap - 15)) A.push({ t, type: 'tap' });
  // 9.4–12 с — очистка: то же поле ближе к концу, финальный каскад → победа (≈12.15 с) → звёзды
  A.push({ t: 9400, type: 'start', level: 118, clear: 70 - 16, skipAppear: true });
  for (let k = 0; k < 16; k++) A.push({ t: 9600 + k * 130, type: 'tap' });
  return { actions: A, from: -800, duration: 15500 };
}

function ffmpeg(args, opts) {
  return spawn('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args], opts || { stdio: ['pipe', 'inherit', 'inherit'] });
}
const waitExit = proc => new Promise((res, rej) => proc.on('close', code => (code === 0 ? res() : rej(new Error('ffmpeg exit ' + code)))));

async function renderVideo(browser, base, lang, w, h, file, fps) {
  fps = fps || 60;
  const t0 = Date.now();
  const page = await capturePage(browser, base, lang, w, h);
  const plan = videoPlan();
  await page.evaluate(p => __D.load(p.actions, p.from), plan);
  // пре-ролл: каскад начинается до первого кадра
  for (let t = plan.from + 1000 / fps; t < 0; t += 1000 / fps) {
    if (await page.evaluate(t => __D.advanceTo(t), t)) await settle(page);
  }
  await page.evaluate(() => { __D.advanceTo(0); __D.v0 = __V.t; });
  await settle(page);

  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arrows-video-'));
  const vOnly = path.join(tmp, 'video.mp4'), wavFile = path.join(tmp, 'audio.wav');
  const enc = ffmpeg(['-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-i', '-',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-an', vOnly]);
  const frames = Math.round(plan.duration / 1000 * fps);
  for (let f = 0; f < frames; f++) {
    if (await page.evaluate(t => __D.advanceTo(t), f * 1000 / fps)) await settle(page);
    const png = await page.screenshot({ type: 'png' });
    if (!enc.stdin.write(png)) await new Promise(r => enc.stdin.once('drain', r));
  }
  enc.stdin.end();
  await waitExit(enc);

  // звук: события игры (свисты в каскаде — не чаще раза в 110 мс), музыка игры громче, чем в игре
  const events = await page.evaluate(() => __V.sounds.map(s => ({ name: s.name, t: (s.t - __D.v0) / 1000 })));
  let last = -1;
  const thin = events.filter(e => {
    if (e.name !== 'whoosh') return true;
    if (e.t - last < 0.11) return false;
    last = e.t; return true;
  });
  const dur = plan.duration / 1000;
  const audio = await page.evaluate(({ ev, dur }) => __D.renderAudio(ev, dur, 0.06, 0.7), { ev: thin, dur });   // музыка тише звуков, как в игре
  fs.writeFileSync(wavFile, Buffer.from(audio.wav, 'base64'));
  await page.context().close();

  // громкость: двухпроходная линейная нормализация до −16 LUFS (сохраняет соотношение звуков и музыки)
  const meas = await new Promise((res, rej) => {
    const pr = spawn('ffmpeg', ['-hide_banner', '-nostats', '-i', wavFile, '-af', 'loudnorm=I=-16:TP=-1.5:LRA=20:print_format=json', '-f', 'null', '-']);
    let err = ''; pr.stderr.on('data', d => { err += d; });
    pr.on('close', () => { try { res(JSON.parse(err.slice(err.lastIndexOf('{')))); } catch (e) { rej(e); } });
  });
  const ln = `loudnorm=I=-16:TP=-1.5:LRA=20:measured_I=${meas.input_i}:measured_TP=${meas.input_tp}` +
    `:measured_LRA=${meas.input_lra}:measured_thresh=${meas.input_thresh}:offset=${meas.target_offset}:linear=true`;
  const mux = ffmpeg(['-i', vOnly, '-i', wavFile, '-map', '0:v', '-map', '1:a', '-c:v', 'copy',
    '-af', `${ln},afade=t=out:st=${(dur - 0.7).toFixed(2)}:d=0.7`,
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', '-shortest', file]);
  await waitExit(mux);
  if (process.env.PROMO_KEEP) console.log('  (временные файлы оставлены:', tmp + ')', JSON.stringify(thin.slice(0, 6)), '…', thin.length);
  else fs.rmSync(tmp, { recursive: true, force: true });
  const mb = fs.statSync(file).size / 1048576;
  console.log('  ✓', path.relative(OUT, file), `(${mb.toFixed(1)} MB, ${frames} кадров, ${thin.length} звуков, ${((Date.now() - t0) / 1000).toFixed(0)} с)`);
}

async function renderVideos(browser, base) {
  for (const lang of LANGS) for (const [w, h] of VIDEO_SIZES) {
    await renderVideo(browser, base, lang, w, h, path.join(OUT, 'video', lang, `arrow-logic-${lang}-${w}x${h}.mp4`));
  }
}

// ---------------------------------------------------------------- архив
function packZip() {
  const zipFile = path.join(OUT, 'promo-all.zip');
  fs.rmSync(zipFile, { force: true });
  const items = ['icons', 'covers', 'screenshots', 'video', 'descriptions.md', 'README.md'].filter(x => fs.existsSync(path.join(OUT, x)));
  execFileSync('zip', ['-q', '-r', '-X', zipFile, ...items], { cwd: OUT });
  console.log('  ✓ promo-all.zip', `(${(fs.statSync(zipFile).size / 1048576).toFixed(1)} MB)`);
}

// ---------------------------------------------------------------- группы
async function renderIcons(browser, base) {
  const page = await artPage(browser, base);
  save(path.join(OUT, 'icons', 'icon-512.png'), await drawPng(page, 512, 512, { kind: 'icon' }));
  save(path.join(OUT, 'icons', 'icon-1024.png'), await drawPng(page, 1024, 1024, { kind: 'icon' }));
  save(path.join(OUT, 'icons', 'icon-maskable-512.png'), await drawPng(page, 512, 512, { kind: 'icon', maskable: true }));
  await page.context().close();
}

async function renderCovers(browser, base) {
  const page = await artPage(browser, base);
  for (const lang of LANGS) for (const v of VARIANTS) for (const [w, h] of COVER_SIZES) {
    save(path.join(OUT, 'covers', lang, `cover-${w}x${h}-${v}.png`), await drawPng(page, w, h, { kind: 'cover', variant: v, lang }));
  }
  await page.context().close();
}

// ---------------------------------------------------------------- main
async function main() {
  const { groups, opt } = parseArgs(process.argv.slice(2));
  const all = groups.length === 0;
  const want = g => all || groups.includes(g);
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
        save(path.resolve(opt.out || `icon-${s}${opt.maskable ? '-maskable' : ''}.png`), await drawPng(page, s, s, { kind: 'icon', maskable: !!opt.maskable, design: +opt.design || 2 }));
      }
      return;
    }
    if (groups.includes('video') && (opt.w || opt.out)) {
      const w = +opt.w || 1920, h = +opt.h || 1080, lang = opt.lang || 'ru';
      await renderVideo(browser, base, lang, w, h, path.resolve(opt.out || `video-${lang}-${w}x${h}.mp4`), +opt.fps || 60);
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
    if (want('covers')) { console.log('Обложки'); await renderCovers(browser, base); }
    if (want('screenshots')) { console.log('Скриншоты'); await renderScreenshots(browser, base); }
    if (want('video')) { console.log('Видео'); await renderVideos(browser, base); }
    if (want('zip')) { console.log('Архив'); packZip(); }
  } finally {
    await browser.close();
    srv.close();
  }
}

if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
module.exports = { serve, artPage, drawPng, openGame, capturePage, settle, renderShot, renderVideo, SHOTS };
