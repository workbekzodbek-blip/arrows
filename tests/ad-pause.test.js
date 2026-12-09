/*
 * Тест «поле после рекламы»: игра на моке живой площадки (tests/mock-platform.js вместо
 * playgama-bridge.js — повторяет Bridge 2.4.4: blur окна → пауза Bridge, дедупликация
 * состояний рекламы, молчаливый игнор показа во время другой рекламы), разные порядки
 * событий рекламы/паузы/видимости/фокуса, дубли, «closed не приходит», «rewarded без closed».
 * Поток: уровень пройден → сам интерстишл → экран «Уровень пройден» с «Дальше»;
 * «Игра окончена» → «Продолжить (+1 ❤)» → rewarded → кнопка «Продолжить». Игра идёт дальше
 * только по нажатию кнопки (жест пользователя), пока реклама не закрыта — кнопки неактивны.
 * Ожидания:
 *   auto      — без действий игрока после рекламы: экран с активной кнопкой, не busy; нажатие
 *               кнопки — игра идёт: не на паузе, звук не на паузе, стрелки нарисованы, первый
 *               же тап по свободной стрелке срабатывает (audioAfterTap: closed так и не пришёл —
 *               до нажатия звук выключен; platformMuted: звук выключен площадкой — так и остаётся);
 *   tap       — то же, но до нажатия игра может стоять на паузе (настоящий blur, пауза площадки);
 *   tap-next  — первый тап в любом месте закрывает «залипшую» рекламу (для rewarded — с уже
 *               выданным сердцем) и показывает экран с кнопкой, дальше — как auto;
 *   no-reward — rewarded закрыт без награды: экран «Игра окончена», ввод не заблокирован;
 *   unblock   — rewarded «залип» без rewarded: первый тап снимает блокировку, без награды.
 *   node tests/ad-pause.test.js [число случайных перестановок, по умолчанию 40] [--real-bridge]
 * --real-bridge — НАСТОЯЩИЙ playgama-bridge.js с адаптером Playgama (?platform_id=playgama),
 * подменён только внешний SDK площадки (tests/playgama-sdk-stub.js); сценарии с паузой/звуком
 * площадки пропускаются — адаптер Playgama таких событий не шлёт.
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
function validOrder(s) { return s.indexOf('adOpened') < s.lastIndexOf('adClosed'); }

const PLATFORM_STEP = /^(platPause|platResume|audioOff|audioOn)$/;

function scenarios(randomCount, real) {
  const I = (name, s, expect = 'auto', extra = {}) => Object.assign({ kind: 'interstitial', name, s, expect }, extra);
  const R = (name, s, expect = 'auto', extra = {}) => Object.assign({ kind: 'rewarded', name, s, expect }, extra);
  const list = [
    // --- как на Playgama: Bridge сам ставит паузу по blur окна и снимает только по focus
    I('Playgama: фокус ушёл в рекламу при открытии и не вернулся', ['blur', 'adOpened', 'adClosed']),
    I('Playgama: фокус ушёл при закрытии (тап по крестику), не вернулся', ['adOpened', 'blur', 'adClosed']),
    I('Playgama: blur пришёл ПОСЛЕ closed', ['adOpened', 'adClosed', 'wait:120', 'blur']),
    I('Playgama: blur через 1 с после closed', ['adOpened', 'adClosed', 'wait:1000', 'blur']),
    I('Playgama: только close (без open), blur после него', ['adClosed', 'wait:100', 'blur']),
    I('Playgama: только close (без open), blur до него', ['blur', 'adClosed']),
    I('как в отчёте: opened → pause → hidden → closed → resume → visible', CORE),
    I('только реклама', ['adOpened', 'adClosed']),
    I('реклама не показана (failed)', ['adFailed']),
    I('площадка снимает паузу после закрытия с задержкой', ['platPause', 'adOpened', 'adClosed', 'wait:400', 'platResume']),
    I('видимость возвращается позже всего', ['hidden', 'adOpened', 'platPause', 'platResume', 'adClosed', 'wait:300', 'visible']),
    I('дубли паузы/видимости', ['adOpened', 'platPause', 'platPause', 'hidden', 'hidden', 'adOpened', 'adClosed', 'adClosed', 'platResume', 'platResume', 'visible', 'visible']),
    I('resume раньше pause (гонка)', ['platResume', 'adOpened', 'platPause', 'adClosed', 'platResume']),
    I('телефон: blur + hidden, фокус не вернулся', ['adOpened', 'blur', 'hidden', 'platPause', 'adClosed', 'visible', 'platResume']),
    I('blur/focus дублями', ['blur', 'adOpened', 'blur', 'focus', 'blur', 'adClosed', 'blur']),
    I('звук площадки выкл/вкл', ['audioOff', 'adOpened', 'platPause', 'adClosed', 'audioOn', 'platResume']),
    // --- настоящая пауза (игрок ушёл) / пауза площадки, которая так и не снялась
    I('настоящий blur через 2,5 с после рекламы', ['adOpened', 'adClosed', 'wait:2500', 'blur'], 'tap'),
    I('пауза площадки так и не снялась', ['platPause', 'adOpened', 'adClosed'], 'tap'),
    I('звук выключен площадкой (её настройка) — остаётся выключенным', ['audioOff', 'adOpened', 'adClosed'], 'auto', { platformMuted: true }),
    // --- площадка не прислала closed
    I('closed не приходит никогда', ['adOpened'], 'tap-next'),
    I('closed не приходит + фокус ушёл', ['blur', 'adOpened'], 'tap-next'),
    I('реклама не открылась и молчит (зависла загрузка)', [], 'tap-next'),
    // --- реклама за награду: «Продолжить (+1 ❤)»
    R('rewarded: нормально', ['adOpened', 'adRewarded', 'adClosed']),
    R('rewarded: фокус ушёл в рекламу и не вернулся', ['blur', 'adOpened', 'adRewarded', 'adClosed']),
    R('rewarded: blur после closed', ['adOpened', 'adRewarded', 'adClosed', 'wait:150', 'blur']),
    R('rewarded без closed (ждём 2 с)', ['adOpened', 'adRewarded'], 'auto', { wait: 2600, audioAfterTap: true }),
    R('rewarded без closed, тап раньше 2 с (по экрану «Игра окончена»)', ['adOpened', 'adRewarded'], 'tap-next', { wait: 1200 }),
    R('rewarded без closed + blur', ['blur', 'adOpened', 'adRewarded'], 'auto', { wait: 2600, audioAfterTap: true }),
    R('rewarded: закрыли раньше награды', ['adOpened', 'adClosed'], 'no-reward'),
    R('rewarded: ни rewarded, ни closed', ['adOpened'], 'unblock')
  ];
  if (real) for (let i = list.length - 1; i >= 0; i--) if (list[i].s.some(x => PLATFORM_STEP.test(x))) list.splice(i, 1);
  const r = rng(12345);
  const extra = ['blur', 'platPause', 'hidden', 'visible', 'platResume', 'adClosed'];
  const fixed = list.length;
  for (let k = 0; list.length < fixed + randomCount; k++) {
    let s = shuffle(CORE, r);
    if (real) s = s.filter(x => !PLATFORM_STEP.test(x));
    if (k % 2) s.splice(Math.floor(r() * s.length), 0, extra[Math.floor(r() * extra.length)]);  // дубль/лишнее
    if (k % 3 === 0) s.splice(Math.floor(r() * s.length), 0, 'blur');                         // фокус ушёл
    if (!validOrder(s)) continue;
    s = s.concat(real ? ['visible'] : ['platResume', 'visible']);   // в конце площадка снимает паузу и показывает вкладку
    if (real) s = s.filter(x => !PLATFORM_STEP.test(x));
    list.push(I('случайный #' + k + ': ' + s.join(' → '), s));
  }
  return list;
}

(async () => {
  const args = process.argv.slice(2);
  const real = args.includes('--real-bridge');
  const n = parseInt(args.find(a => /^\d+$/.test(a)) || '40', 10);
  console.log(real ? 'Настоящий Bridge 2.4.4 + адаптер Playgama (заглушка только у внешнего SDK площадки)' : 'Мок Bridge (tests/mock-platform.js)');
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 760 } });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.addInitScript({ path: path.join(__dirname, 'env-shim.js') });
  await page.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith('https://playgama.com/platform-sdk/v1.js')) {
      return route.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(path.join(__dirname, 'playgama-sdk-stub.js')) });
    }
    if (!url.startsWith(BASE)) return route.abort();   // аналитика Bridge и прочее — наружу не ходим
    const p = new URL(url).pathname.slice(1) || 'index.html';
    const file = p === 'playgama-bridge.js' && !real ? path.join(__dirname, 'mock-platform.js') : path.join(ROOT, p);
    if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
    route.fulfill({ status: 200, contentType: TYPES[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) });
  });
  await page.goto(BASE + 'index.html?reset=1' + (real ? '&platform_id=playgama' : ''));
  await page.waitForFunction(() => window.__mock && window.__mock.log.includes('msg:game_ready'));
  const wait = ms => page.waitForTimeout(ms);
  const ev = (fn, arg) => page.evaluate(fn, arg);

  const st = () => ev(() => {
    const { Game, Renderer, AudioManager, AdsManager, Lives } = ArrowsGame;
    const c = Renderer.canvas, d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let px = 0; for (let i = 3; i < d.length; i += 4 * 7) if (d[i] > 200) px++;
    return {
      state: Game.state, paused: [...Game.pauses], audio: [...AudioManager.pauses], busy: AdsManager.busy,
      level: Game.level, lives: Lives.count(), px,
      overlay: !document.getElementById('pauseOverlay').classList.contains('hidden'),
      winShown: !document.getElementById('win').classList.contains('hidden'),
      nextDisabled: document.getElementById('nextBtn').disabled,
      resumeShown: !document.getElementById('resumeBtn').classList.contains('hidden'),
      resumeDisabled: document.getElementById('resumeBtn').disabled,
      continueDisabled: document.getElementById('continueBtn').disabled,
      appeared: Renderer.appeared ? Renderer.appeared(Renderer.lastDrawT) : Renderer.readyAt <= Renderer.lastDrawT,
      remaining: Game.board ? Game.board.remaining : -1
    };
  });
  // тап по свободной стрелке настоящей мышью; true — стрелка улетела
  const tapFree = async () => {
    const pt = await ev(() => {
      const { Game, Renderer } = ArrowsGame;
      if (!Game.board) return null;
      const i = Game.board.removable()[0];
      const [x, y] = Renderer.cellCenter(i % Game.board.cols, (i / Game.board.cols) | 0);
      const r = Renderer.canvas.getBoundingClientRect();
      return { x: r.left + x, y: r.top + y, before: Game.board.remaining };
    });
    if (!pt) return false;
    await page.mouse.click(pt.x, pt.y);
    await wait(50);
    return (await ev(() => ArrowsGame.Game.board.remaining)) === pt.before - 1;
  };
  const tapCenter = async () => {
    const r = await ev(() => { const b = ArrowsGame.Renderer.canvas.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
    await page.mouse.click(r.x, r.y);
  };
  const ensurePlaying = async () => {
    await ev(() => { window.__mock.reset(); });
    await wait(50);
    const s = await ev(() => ArrowsGame.Game.state);
    if (s === 'failed') await ev(() => ArrowsGame.Game.restart());
    else if (s === 'won') await ev(() => ArrowsGame.Game.next());
    else if (s === 'menu') await ev(() => ArrowsGame.Game.play());
    await page.waitForFunction(() => {
      const { Game, Renderer } = ArrowsGame;
      return Game.state === 'playing' && !Game.isPaused() && Renderer.readyAt <= Renderer.lastDrawT;
    }, null, { timeout: 10000 });
    await wait(350);   // inputLock после появления
  };
  const toFailed = async () => {
    await ensurePlaying();
    if (!(await ev(() => ArrowsGame.Lives.canContinue()))) {   // лимит продолжений — новый забег
      await ev(() => { const { Game, Lives } = ArrowsGame; while (Lives.count() > 0) Lives.lose(); Game.lose(); });
      await page.waitForFunction(() => ArrowsGame.Game.state === 'failed');
      await ensurePlaying();
    }
    await ev(() => { const { Game, Lives } = ArrowsGame; while (Lives.count() > 0) Lives.lose(); Game.lose(); });
    await page.waitForFunction(() => ArrowsGame.Game.state === 'failed');
    await wait(300);
  };
  const debugTail = () => ev(() => !ArrowsGame.Debug ? '' : ArrowsGame.Debug.events.slice(-14).map(e => (e.t / 1000).toFixed(3) + ' ' + e.msg).join('\n      '));

  const list = scenarios(n, real);
  let fail = 0;
  for (const sc of list) {
    let ok = false, info = {};
    try {
      let duringAd = null;
      if (sc.kind === 'interstitial') {
        await ensurePlaying();
        await ev(s => { window.__mock.script = s; }, sc.s);
        // начало забега без интерстишла (уровни 1–2, первые 60 с — tests/ad-start.test.js): забег «после начала»
        await ev(() => { const { Game, Run } = ArrowsGame; Run.cur.playSec = 999; if (Game.level <= 2) Run.cur.level = Game.level = 3; });
        await ev(() => ArrowsGame.Game.win());   // интерстишл — сам, без нажатия
        await page.waitForFunction(() => ArrowsGame.AdsManager.busy || ArrowsGame.Game.state === 'won', null, { timeout: 5000 });
        duringAd = await st();
      } else {
        await toFailed();
        await ev(s => { window.__mock.script = s; }, sc.s);
        await page.click('#continueBtn');
        duringAd = await st();
      }
      await page.waitForFunction(() => !window.__mock.running, null, { timeout: 30000 });
      await wait(sc.wait || 1600);   // игрок ничего не делает
      const s = info = await st();
      // пока реклама идёт, кнопки неактивны / экрана победы нет (без двойного старта)
      const blockedDuringAd = !duringAd.busy || (sc.kind === 'interstitial' ? !duringAd.winShown : duringAd.continueDisabled);
      // экран после рекламы: кнопка видна и активна
      const ready = x => !x.busy && (sc.kind === 'interstitial' ? x.state === 'won' && x.winShown && !x.nextDisabled
        : x.state === 'failed' && x.resumeShown && !x.resumeDisabled && x.lives === 1);
      // нажатие «Дальше» / «Продолжить» → игра идёт; проверки как раньше
      const proceed = async () => {
        await page.click(sc.kind === 'interstitial' ? '#nextBtn' : '#resumeBtn');
        await page.waitForFunction(() => {
          const { Game, Renderer } = ArrowsGame;
          return Game.state === 'playing' && Renderer.readyAt <= Renderer.lastDrawT;
        }, null, { timeout: 5000 });
        await wait(350);
        const a = info = await st();
        const quiet = sc.platformMuted ? a.audio.join() === 'platformAudio' : a.audio.length === 0;
        return a.paused.length === 0 && quiet && !a.busy && a.px > 500 && a.appeared &&
          (sc.kind !== 'rewarded' || a.lives === 1) && await tapFree();
      };
      if (sc.expect === 'auto') {
        const quiet = sc.audioAfterTap || sc.platformMuted ? s.audio.join() === 'platformAudio' : s.audio.length === 0;
        ok = blockedDuringAd && ready(s) && s.paused.length === 0 && quiet && await proceed();
      } else if (sc.expect === 'tap') {
        ok = blockedDuringAd && ready(s) && await proceed();
      } else if (sc.expect === 'tap-next') {
        ok = blockedDuringAd && s.busy;
        await tapCenter();
        await wait(300);
        const a = info = await st();
        ok = ok && ready(a) && await proceed();
      } else if (sc.expect === 'no-reward') {
        ok = s.state === 'failed' && s.lives === 0 && s.paused.length === 0 && s.audio.length === 0 && !s.busy &&
          !s.resumeShown && !s.continueDisabled;
      } else if (sc.expect === 'unblock') {
        await tapCenter();
        await wait(100);
        const a = info = await st();
        ok = a.state === 'failed' && a.lives === 0 && !a.busy && a.paused.length === 0 && !a.continueDisabled;
      }
    } catch (e) { info.error = String(e).split('\n')[0]; }
    console.log((ok ? '✓ ' : '✗ ') + '[' + sc.kind[0] + ':' + sc.expect + '] ' + sc.name + (ok ? '' : '\n    ' + JSON.stringify(info) + '\n      ' + await debugTail()));
    if (!ok) fail++;
  }

  // Оверлей «⏸ Пауза»: во время рекламы (rewarded посреди уровня, Bridge ставит паузу по рекламе
  // и blur) — не показывается; настоящая пауза площадки — показывается и снимается вместе с ней
  {
    await ensurePlaying();
    await wait(1600);
    await ev(() => {
      const { SaveManager } = ArrowsGame;
      if (SaveManager.data.boosters) SaveManager.data.boosters.hint = 0;   // подсказка — за рекламу
      window.__ovSeen = false;
      clearInterval(window.__ovTimer);
      window.__ovTimer = setInterval(() => { if (ArrowsGame.AdsManager.busy && !document.getElementById('pauseOverlay').classList.contains('hidden')) window.__ovSeen = true; }, 20);
    });
    await ev(s => { window.__mock.script = s; }, ['blur', 'adOpened', 'wait:500', 'adRewarded', 'adClosed']);
    await page.click('#hintBtn');
    await page.waitForFunction(() => !window.__mock.running && !ArrowsGame.AdsManager.busy, null, { timeout: 15000 });
    await wait(400);
    const a = await st();
    const seen = await ev(() => { clearInterval(window.__ovTimer); return window.__ovSeen; });
    const okAd = !seen && !a.overlay && a.state === 'playing';
    console.log((okAd ? '✓ ' : '✗ ') + 'оверлей паузы не показывается во время рекламы' + (okAd ? '' : '  ' + JSON.stringify({ seen, a })));
    if (!okAd) fail++;
    await tapCenter();   // снять возможный blur после рекламы
    await ensurePlaying();
    await wait(1600);
    await ev(x => window.__mock.step(x), real ? 'blur' : 'platPause');
    await wait(150);
    const on = await st();
    await ev(x => window.__mock.step(x), real ? 'focus' : 'platResume');
    await wait(150);
    const off = await st();
    const okOv = on.overlay && on.paused.length > 0 && !off.overlay && off.paused.length === 0;
    console.log((okOv ? '✓ ' : '✗ ') + 'оверлей паузы: показ при паузе (' + (real ? 'blur' : 'площадка') + '), сам скрывается при её снятии' + (okOv ? '' : '  ' + JSON.stringify({ on, off })));
    if (!okOv) fail++;
  }

  // Отладочная панель: 5 быстрых тапов по «Уровень N» открывают её и НЕ снимают залипшую паузу
  {
    await ensurePlaying();
    await wait(1600);   // вне окна AD_BLUR_GRACE_MS после последней рекламы
    // залипшая пауза: настоящая пауза площадки (мок) / настоящий blur без возврата фокуса (Playgama)
    const stuck = real ? 'blur' : 'platform';
    await ev(x => window.__mock.step(x), real ? 'blur' : 'platPause');
    await wait(100);
    const label = await page.$('#levelLabel');
    const box = await label.boundingBox();
    for (let i = 0; i < 5; i++) { await page.mouse.click(box.x + 10, box.y + box.height / 2); await wait(80); }
    await wait(400);
    const d = await ev(() => {
      const el = document.querySelector('.debug-panel');
      return {
        open: !!el && !el.classList.contains('hidden'),
        text: el ? el.querySelector('.debug-state').textContent : '',
        log: el ? el.querySelector('.debug-log').textContent.split('\n').length : 0,
        paused: [...ArrowsGame.Game.pauses]
      };
    });
    await page.click('.debug-btn[data-act="copy"]');
    await wait(200);
    const note = await ev(() => document.querySelector('.debug-note').textContent);
    await page.screenshot({ path: path.join(require('os').tmpdir(), 'arrows-debug-panel.png') });   // для глаз, не в репозиторий
    await page.click('.debug-btn[data-act="close"]');
    const okPanel = d.open && d.text.includes('PAUSES=[' + stuck + ']') && /INPUT: blocked: paused/.test(d.text) && d.log >= 10 &&
      d.paused.join() === stuck && note.length > 0;
    console.log((okPanel ? '✓ ' : '✗ ') + 'отладочная панель: 5 тапов по «Уровень N», живое состояние, лог, копирование' +
      (okPanel ? '' : '  ' + JSON.stringify({ d, note })));
    if (!okPanel) fail++;
    // на поле — оверлей «Пауза»: первый тап по нему снимает залипшую паузу (ход не делается),
    // следующий тап по свободной стрелке срабатывает
    const ov = await st();
    const first = await tapFree();
    await wait(200);
    const after = await st();
    const okTap = ov.overlay && !first && !after.overlay && after.paused.length === 0 && await tapFree();
    console.log((okTap ? '✓ ' : '✗ ') + 'залипшая пауза (' + stuck + '): оверлей «Пауза», тап снимает её, следующий тап срабатывает' +
      (okTap ? '' : '  ' + JSON.stringify({ ov, first, after })));
    if (!okTap) fail++;
  }

  if (errors.length) { console.log('Ошибки на странице:', errors); fail++; }
  console.log(fail ? '\nПРОВАЛ: ' + fail + ' из ' + (list.length + 4) : '\nВсе ' + (list.length + 4) + ' проверок прошли');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
