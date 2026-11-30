/*
 * Тест таблицы лидеров (SaaS Playgama, best_level) на НАСТОЯЩЕМ playgama-bridge.js:
 * адаптер Playgama (?platform_id=playgama), внешний SDK площадки — tests/playgama-sdk-stub.js
 * (+ userService.getUser с id игрока), сервер SaaS (api.playgama.com/api/bridge/v1/leaderboards/…)
 * подменён здесь (page.route). Проверяется и то, что уходит на сервер (заголовки, тело).
 *   top       — игрок в топе: строка подсвечена и подписана «Ты»; setScore после нового рекорда
 *   outside   — игрок в ответе, но вне топ-10: его строка отдельно внизу
 *   absent    — игрока нет в ответе: внизу «Твой рекорд: N»
 *   noname    — пустое имя → «Игрок #последние 4 символа id»
 *   empty     — пустая таблица → «пусто»
 *   error     — сервер 500: «Не удалось загрузить», рекорд не помечен отправленным, игра идёт
 *   hang      — сервер молчит: игра не ждёт (победа → «Дальше» → уровень 2), потом ошибка
 *   guest     — гость Playgama (userService без id): Bridge сам даёт гостевой id, счёт уходит,
 *               сервер без имени → «Игрок #…»
 *   noid      — у игрока нет id (гость qa_tool): Bridge отклоняет setScore, ошибка только в логе
 *   gameover  — «Игра окончена»: «Твоё место: N», таблица и «Назад» на тот же экран
 *   relogin   — сохранение: рекорд 5 принят сервером от ДРУГОГО id (гость → аккаунт, смена аккаунта):
 *               при запуске рекорд отправляется заново от нового id
 *   samelogin — тот же id и рекорд уже принят: при запуске повторной отправки нет
 *   nosaas    — конфиг без saas (как сборка CrazyGames): кнопок нет, игра как раньше
 *   nobridge  — Bridge не загрузился: кнопок нет, игра как раньше
 *   node tests/leaderboard.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const BASE = 'https://arrows.test/';
const SAAS = 'https://api.playgama.com/api/bridge/v1/leaderboards/';
const ME = 'player-7f3a9c3f';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const CORS = {
  'access-control-allow-origin': 'https://arrows.test',
  'access-control-allow-credentials': 'true',
  'access-control-allow-headers': 'content-type, x-player-id, x-platform-id, x-public-token',
  'access-control-allow-methods': 'GET, POST, OPTIONS'
};

// Сервер SaaS: { id: { name, score } }; GET — по убыванию счёта с местом (limit — обрезать ответ)
function makeServer(players, opts) {
  const o = opts || {};
  const db = Object.assign({}, players);
  const srv = { posts: [], gets: 0, db };
  // формат записи — как у настоящего сервера (qa_tool): { score, id, name, photo, rank, platformId, updatedAt }
  srv.list = () => Object.keys(db).map(id => ({ score: db[id].score, id, name: db[id].name, photo: null, platformId: 'playgama', updatedAt: '2026-11-30T10:52:01.016Z' }))
    .sort((a, b) => b.score - a.score).map((e, i) => Object.assign(e, { rank: i + 1 }))
    .filter(e => !(o.hideMe && e.id === ME)).slice(0, o.limit || 100);
  return srv;
}

async function run(browser, sc) {
  const ctx = await browser.newContext({ viewport: { width: 320, height: 640 }, locale: 'ru-RU' });
  const page = await ctx.newPage();
  await page.addInitScript({ path: path.join(__dirname, 'env-shim.js') });
  const srv = sc.server;
  await page.route('**/*', route => {
    const req = route.request(), url = req.url();
    if (url.startsWith('https://playgama.com/platform-sdk/v1.js')) {
      const body = fs.readFileSync(path.join(__dirname, 'playgama-sdk-stub.js'), 'utf8') +
        '\nwindow.PLAYGAMA_SDK.userService = { getUser: () => Promise.resolve(' + JSON.stringify(sc.user) + ') };';
      return route.fulfill({ status: 200, contentType: 'text/javascript', body });
    }
    if (url.startsWith(SAAS) && srv) {
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS, body: '' });
      if (sc.hang) return;   // сервер молчит
      const h = req.headers();
      if (req.method() === 'POST') {
        const body = JSON.parse(req.postData() || '{}');
        srv.posts.push({ path: url.slice(SAAS.length), body, player: h['x-player-id'], platform: h['x-platform-id'], token: h['x-public-token'] });
        if (sc.fail) return route.fulfill({ status: 500, headers: CORS, contentType: 'application/json', body: '{"statusCode":500,"message":"Internal server error"}' });
        if (!sc.ignorePost) {
          const p = srv.db[h['x-player-id']] || (srv.db[h['x-player-id']] = { name: sc.myName || '', score: 0 });
          p.score = Math.max(p.score, body.score);
        }
        // как настоящий сервер (проверено на qa_tool): 201 и запись счёта
        return route.fulfill({ status: 201, headers: CORS, contentType: 'application/json',
          body: JSON.stringify({ uuid: 'u1', playerUuid: 'p1', score: body.score, platformId: h['x-platform-id'], scoreAttemptStatus: 'normal', scoreAttemptReasons: [] }) });
      }
      srv.gets++;
      if (sc.fail) return route.fulfill({ status: 500, headers: CORS, contentType: 'application/json', body: '{"statusCode":500,"message":"Internal server error"}' });
      return route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(sc.emptyList ? [] : srv.list()) });
    }
    if (!url.startsWith(BASE)) return route.abort();   // аналитика Bridge и прочее — наружу не ходим
    let p = new URL(url).pathname.slice(1) || 'index.html';
    if (p === 'playgama-bridge.js' && sc.noBridge) return route.abort();
    let file = path.join(ROOT, p);
    if (p === 'playgama-bridge-config.json' && sc.config) file = path.join(ROOT, sc.config);
    if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
    route.fulfill({ status: 200, contentType: TYPES[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) });
  });
  await page.goto(BASE + 'index.html?reset=1&platform_id=playgama');
  await page.waitForFunction(() => window.ArrowsGame && ArrowsGame.Game.ready && ArrowsGame.Game.state === 'playing', null, { timeout: 15000 });
  await page.evaluate(t => { ArrowsGame.Leaderboard.TIMEOUT_MS = t; }, sc.hang ? 1500 : 10000);
  if (sc.patch) await page.evaluate(sc.patch);
  const res = { name: sc.name };
  const G = fn => page.evaluate(fn);
  const visible = sel => page.evaluate(s => { const e = document.querySelector(s); return !!e && !e.closest('.hidden') && e.getBoundingClientRect().height > 0; }, sel);

  // пройти уровни 1..levels → (интерстишл заглушки) → экран победы (строка цели) → «Дальше»
  await page.waitForTimeout(900);
  res.goals = [];
  res.layout = [];
  const levels = sc.levels || 1;
  for (let L = 1; L <= levels; L++) {
    await G(() => ArrowsGame.Game.win());
    await page.waitForFunction(() => ArrowsGame.Game.state === 'won', null, { timeout: 8000 });
    await page.waitForTimeout(450);
    res.goals.push(await G(() => { const g = document.getElementById('winGoal'); return g.classList.contains('hidden') ? '' : g.textContent; }));
    // строка не растит карточку и не сдвигает «Дальше»; целиком внутри карточки, в одну строку
    res.layout.push(await G(() => {
      const card = document.querySelector('.win-card'), btn = document.getElementById('nextBtn'), g = document.getElementById('winGoal');
      const with1 = [card.getBoundingClientRect().height, btn.getBoundingClientRect().top];
      const gr = g.getBoundingClientRect(), cr = card.getBoundingClientRect(), br = btn.getBoundingClientRect();
      const hidden = g.classList.contains('hidden');
      const inside = hidden || (gr.left >= cr.left && gr.right <= cr.right && gr.bottom <= cr.bottom && gr.top >= br.bottom);
      const nameEl = g.querySelector('.goal-name');
      const oneLine = hidden || (g.scrollWidth <= g.clientWidth + 1 && gr.height <= 17);
      g.classList.add('hidden');
      const without = [card.getBoundingClientRect().height, btn.getBoundingClientRect().top];
      if (!hidden) g.classList.remove('hidden');
      return { same: with1[0] === without[0] && with1[1] === without[1], inside, oneLine, nameShown: !nameEl || nameEl.getBoundingClientRect().width > 20 };
    }));
    await page.click('#nextBtn');
    await page.waitForFunction(l => ArrowsGame.Game.state === 'playing' && ArrowsGame.Game.level === l + 1, L, { timeout: 3000 });
  }
  res.goal1 = res.goals[0];
  res.afterWin = 'playing L2';
  if (srv) res.getsAfterLevels = srv.gets;
  await page.waitForTimeout(sc.hang ? 1800 : 400);

  if (sc.gameOver) {
    await G(() => { ArrowsGame.Run.cur.lives = 0; ArrowsGame.Game.lose(); });
    await page.waitForFunction(() => ArrowsGame.Game.state === 'failed', null, { timeout: 3000 });
    await page.waitForFunction(() => !document.getElementById('placeLine').classList.contains('hidden'), null, { timeout: 3000 }).catch(() => {});
    res.place = await G(() => document.getElementById('placeLine').textContent);
    res.loseBtn = await visible('#loseLbBtn');
    await page.click('#loseLbBtn');
  } else {
    await G(() => ArrowsGame.Game.goHome());
    await page.waitForTimeout(300);
    if (srv) res.getsAfterMenu = srv.gets;
    if (sc.stale) {
      // кэш старше 5 минут → открытие меню обновляет его (ровно один запрос на два открытия)
      await G(() => { ArrowsGame.Leaderboard.cache.at -= 6 * 60 * 1000; ArrowsGame.Game.openMenu(); ArrowsGame.Game.openMenu(); });
      await page.waitForTimeout(400);
      res.getsAfterStale = srv.gets;
    }
    res.menuBtn = await visible('#lbBtn');
    if (!res.menuBtn) {
      res.loseBtnHidden = await G(() => document.getElementById('loseLbBtn').classList.contains('hidden'));
      await page.click('#playBtn');
      await page.waitForTimeout(300);
      res.state = await G(() => ArrowsGame.Game.state + ' L' + ArrowsGame.Game.level);
      res.log = await G(() => ArrowsGame.Debug.events.map(e => e.msg).filter(m => /^lb /.test(m)));
      await ctx.close();
      return res;
    }
    await page.click('#lbBtn');
  }
  res.loadingShown = await G(() => document.getElementById('lbStatus').textContent);
  await page.waitForFunction(() => {
    const s = document.getElementById('lbStatus');
    return document.getElementById('lbList').children.length > 0 || (!s.classList.contains('hidden') && s.textContent !== ArrowsGame.Lang.t('lbLoading'));
  }, null, { timeout: 5000 }).catch(() => {});
  Object.assign(res, await G(() => {
    const txt = el => [...el.querySelectorAll('.lb-rank, .lb-name-text, .lb-you, .lb-score')].map(c => c.textContent).join(' ') || el.textContent.trim();
    const rows = [...document.querySelectorAll('#lbList .lb-row')];
    const foot = document.getElementById('lbFoot'), st = document.getElementById('lbStatus');
    const card = document.querySelector('.lb-card').getBoundingClientRect();
    // ничего не вылезает за карточку и экран (320 px)
    const over = [...document.querySelectorAll('.lb-card *')].some(e => { const r = e.getBoundingClientRect(); return r.width && (r.right > card.right + 0.5 || r.left < card.left - 0.5); });
    return {
      rows: rows.length,
      first: rows[0] ? txt(rows[0]) : '',
      meRows: rows.filter(r => r.classList.contains('lb-me')).map(txt),
      bgs: rows.slice(0, 4).map(r => getComputedStyle(r).backgroundColor),
      meStyle: rows.filter(r => r.classList.contains('lb-me')).map(r => r.className + '|' + getComputedStyle(r).boxShadow),
      status: st.classList.contains('hidden') ? '' : txt(st),
      foot: foot.classList.contains('hidden') ? '' : txt(foot),
      footMe: !!foot.querySelector('.lb-me'),
      noname: rows.map(txt).filter(t => /Игрок #/.test(t)),
      fits: card.right <= innerWidth && card.left >= 0 && card.bottom <= innerHeight && !over
    };
  }));
  res.sent = await G(() => ArrowsGame.SaveManager.data.lbSent);
  res.log = await G(() => ArrowsGame.Debug.events.map(e => e.msg).filter(m => /^lb /.test(m)));
  // «Назад» — туда, откуда открыли, экран как был
  await page.click('#lbBackBtn');
  await page.waitForTimeout(200);
  res.back = await G(() => ({
    state: ArrowsGame.Game.state,
    screen: ['menu', 'lose', 'leaders'].filter(id => !document.getElementById(id).classList.contains('hidden')).join(','),
    restart: !document.getElementById('restartBtn').classList.contains('hidden')
  }));
  if (srv) res.posts = srv.posts;
  await ctx.close();
  return res;
}

// Запуск вернувшегося игрока с готовым сохранением (рекорд best, lbSent) — без ?reset=1
async function runSaved(browser, sc) {
  const ctx = await browser.newContext({ viewport: { width: 320, height: 640 }, locale: 'ru-RU' });
  const page = await ctx.newPage();
  await page.addInitScript({ path: path.join(__dirname, 'env-shim.js') });
  const save = JSON.stringify({ best: 5, run: null, muted: false, musicMuted: false, lbSent: sc.lbSent });
  // сохранение и в облаке площадки, и в localStorage — откуда бы Bridge его ни читал
  await page.addInitScript(v => { try { localStorage.setItem('arrows_save_v1', v); } catch (e) {} }, save);
  const srv = sc.server;
  await page.route('**/*', route => {
    const req = route.request(), url = req.url();
    if (url.startsWith('https://playgama.com/platform-sdk/v1.js')) {
      const body = fs.readFileSync(path.join(__dirname, 'playgama-sdk-stub.js'), 'utf8') +
        '\nwindow.PLAYGAMA_SDK.userService = { getUser: () => Promise.resolve(' + JSON.stringify(sc.user) + ') };' +
        '\nwindow.PLAYGAMA_SDK.cloudSaveApi.getState = () => Promise.resolve({ arrows_save_v1: ' + JSON.stringify(save) + ' });';
      return route.fulfill({ status: 200, contentType: 'text/javascript', body });
    }
    if (url.startsWith(SAAS)) {
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS, body: '' });
      const h = req.headers();
      if (req.method() === 'POST') {
        srv.posts.push({ body: JSON.parse(req.postData() || '{}'), player: h['x-player-id'] });
        return route.fulfill({ status: 201, headers: CORS, contentType: 'application/json', body: '{"score":5}' });
      }
      return route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: '[]' });
    }
    if (!url.startsWith(BASE)) return route.abort();
    const file = path.join(ROOT, new URL(url).pathname.slice(1) || 'index.html');
    if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
    route.fulfill({ status: 200, contentType: TYPES[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) });
  });
  await page.goto(BASE + 'index.html?platform_id=playgama');
  await page.waitForFunction(() => window.ArrowsGame && ArrowsGame.Game.ready && ArrowsGame.Platform.readySent, null, { timeout: 15000 });
  await page.waitForTimeout(1200);
  const res = await page.evaluate(() => ({
    name: '', state: ArrowsGame.Game.state, best: ArrowsGame.SaveManager.data.best,
    sent: ArrowsGame.SaveManager.data.lbSent,
    log: ArrowsGame.Debug.events.map(e => e.msg).filter(m => /^lb /.test(m))
  }));
  res.name = sc.name;
  res.posts = srv.posts;
  await ctx.close();
  return res;
}

const others = n => {
  const o = {};
  for (let i = 0; i < n; i++) o['p' + i] = { name: 'Игрок' + i, score: 200 - i * 10 };
  return o;
};
const SCENARIOS = [
  { name: 'top', user: { id: ME }, myName: 'Котик', server: makeServer({ a: { name: 'Аня', score: 5 }, b: { name: 'Bob', score: 0 } }),
    check: r => r.menuBtn && r.rows === 3 && /^🥇 Аня 5$/.test(r.first) && r.meRows.length === 1 && /^🥈 Котик Ты 1$/.test(r.meRows[0]) && !r.foot &&
      r.posts.length === 1 && r.posts[0].path === 'best_level' && r.posts[0].body.score === 1 && Object.keys(r.posts[0].body).length === 1 &&
      r.posts[0].player === ME && r.posts[0].platform === 'playgama' && r.posts[0].token === 'cmx0ofttx26qrn70hh4m9bfyt' &&
      r.sent && r.sent.p === ME && r.sent.s === 1 && r.back.screen === 'menu' && r.back.state === 'menu' },
  // топ-3: медали и подложки (золото / серебро / бронза), четвёртое место — цифрой, без подложки медали
  { name: 'medals', user: { id: ME }, myName: 'Котик', server: makeServer({ a: { name: 'Аня', score: 9 }, b: { name: 'Bob', score: 7 }, c: { name: 'Cat', score: 4 } }),
    check: r => r.rows === 4 && r.first === '🥇 Аня 9' && r.meRows[0] === '4 Котик Ты 1' &&
      new Set(r.bgs.slice(0, 3)).size === 3 && r.bgs.slice(0, 3).every(b => b !== 'rgba(0, 0, 0, 0)') && !r.bgs.slice(0, 3).includes(r.bgs[3]) },
  // своя строка в топ-3: медаль + подложка серебра + рамка и «Ты»
  { name: 'medal-me', user: { id: ME }, myName: 'Котик', server: makeServer({ a: { name: 'Аня', score: 9 } }),
    check: r => r.meRows[0] === '🥈 Котик Ты 1' && /lb-top2/.test(r.meStyle[0]) && /inset/.test(r.meStyle[0]) && r.bgs[1] === 'rgb(236, 238, 241)' },
  // 5 уровней подряд: следующий → обогнал → следующий → обогнал (1-й) → первое место; себя (старая
  // запись игрока со счётом 2) не считаем; данные — один запрос при старте забега, меню кэш не
  // перезапрашивает, через 5 минут — обновляет
  { name: 'goal', levels: 5, stale: true, user: { id: ME }, myName: 'Котик',
    server: makeServer({ a: { name: 'Аня', score: 3 }, b: { name: 'Purple Elephant Supreme', score: 1 }, [ME]: { name: 'Котик', score: 2 } }),
    check: r => JSON.stringify(r.goals) === JSON.stringify([
      'Следующий: Purple Elephant Supreme — уровень 1 (ещё 1)',
      '🔥 Ты обогнал Purple Elephant Supreme! Теперь ты 2-й',
      'Следующий: Аня — уровень 3 (ещё 1)',
      '🔥 Ты обогнал Аня! Теперь ты 1-й',
      '👑 Ты на первом месте!']) &&
      r.layout.every(x => x.same && x.inside && x.oneLine && x.nameShown) &&
      r.getsAfterLevels === 1 && r.getsAfterMenu === 1 && r.getsAfterStale === 2 },
  { name: 'outside', user: { id: ME }, myName: 'Котик', server: makeServer(others(14)),
    check: r => r.rows === 10 && r.meRows.length === 0 && r.footMe && /^15 Котик Ты 1$/.test(r.foot) && r.fits },
  { name: 'absent', user: { id: ME }, server: makeServer(others(14), { hideMe: true, limit: 10 }),
    check: r => r.rows === 10 && r.foot === 'Твой рекорд: 1' && !r.footMe },
  { name: 'noname', user: { id: ME }, myName: '', server: makeServer({ x1234abcd: { name: '', score: 9 }, y: { name: '  ', score: 3 } }),
    check: r => r.rows === 3 && /^🥇 Игрок #abcd 9$/.test(r.first) && /^🥉 Игрок #9c3f Ты 1$/.test(r.meRows[0] || '') && r.noname.length === 3 },
  { name: 'empty', user: { id: ME }, server: makeServer({}), emptyList: true,
    check: r => r.rows === 0 && r.status === 'Пока пусто — стань первым!' && r.foot === 'Твой рекорд: 1' && r.goal1 === '' },
  { name: 'error', user: { id: ME }, server: makeServer({}), fail: true,
    check: r => r.rows === 0 && r.status === 'Не удалось загрузить' && !r.sent && r.posts.length === 1 && r.goal1 === '' && r.getsAfterMenu === 1 &&
      r.log.some(m => /setScore FAILED 1: .*Internal server error/.test(m)) && r.log.some(m => /getEntries FAILED/.test(m)) && r.back.screen === 'menu' },
  { name: 'hang', user: { id: ME }, server: makeServer({}), hang: true,
    check: r => r.afterWin === 'playing L2' && r.loadingShown === 'Загрузка…' && r.status === 'Не удалось загрузить' && !r.sent &&
      r.log.some(m => /setScore FAILED 1: timeout/.test(m)) },
  { name: 'guest', user: {}, myName: '', server: makeServer({ a: { name: 'Аня', score: 5 } }),
    check: r => r.rows === 2 && r.posts.length === 1 && r.posts[0].player && r.posts[0].player !== ME &&
      r.meRows[0] === '🥈 Игрок #' + r.posts[0].player.slice(-4) + ' Ты 1' },
  // как Bridge без id игрока: leaderboards.setScore → Promise.reject() без запроса
  { name: 'noid', user: { id: ME }, patch: 'window.bridge.leaderboards.setScore = () => Promise.reject();', server: makeServer({ a: { name: 'Аня', score: 5 } }),
    check: r => r.rows === 1 && r.meRows.length === 0 && r.foot === 'Твой рекорд: 1' && r.posts.length === 0 && !r.sent &&
      r.log.some(m => /setScore FAILED 1: rejected/.test(m)) },
  { name: 'gameover', user: { id: ME }, myName: 'Котик', gameOver: true, server: makeServer(others(3)),
    check: r => r.loseBtn && r.place === 'Твоё место: 4' && r.meRows.length === 1 &&
      r.back.screen === 'lose' && r.back.state === 'failed' && r.back.restart },
  { name: 'relogin', saved: true, user: { id: ME }, lbSent: { p: 'old-guest-id', s: 5 }, server: makeServer({}),
    check: r => r.state === 'menu' && r.best === 5 && r.posts.length === 1 && r.posts[0].player === ME && r.posts[0].body.score === 5 &&
      r.sent && r.sent.p === ME && r.sent.s === 5 && r.log.some(m => /lb setScore 5 \(startup/.test(m)) },
  { name: 'samelogin', saved: true, user: { id: ME }, lbSent: { p: ME, s: 5 }, server: makeServer({}),
    check: r => r.state === 'menu' && r.best === 5 && r.posts.length === 0 && r.sent && r.sent.p === ME && r.sent.s === 5 && !r.log.some(m => /setScore/.test(m)) },
  { name: 'nosaas', user: { id: ME }, config: 'platforms/crazygames/playgama-bridge-config.json', server: makeServer({}),
    check: r => r.menuBtn === false && r.loseBtnHidden && r.state === 'playing L2' && !r.log.length && r.goal1 === '' },
  { name: 'nobridge', user: { id: ME }, noBridge: true,
    check: r => r.menuBtn === false && r.loseBtnHidden && r.state === 'playing L2' && !r.log.length && r.goal1 === '' }
];

(async () => {
  const browser = await chromium.launch();
  let fail = 0;
  const results = await Promise.all(SCENARIOS.map(sc => (sc.saved ? runSaved : run)(browser, sc).then(r => Object.assign(r, { ok: !!sc.check(r) }))
    .catch(e => ({ name: sc.name, ok: false, error: String(e).split('\n')[0] }))));
  for (const r of results) {
    console.log((r.ok ? '✓ ' : '✗ ') + r.name + ' ' + JSON.stringify(r));
    if (!r.ok) fail++;
  }
  console.log(fail ? '\nПРОВАЛ: ' + fail + ' из ' + SCENARIOS.length : '\nВсе ' + SCENARIOS.length + ' сценариев таблицы лидеров прошли');
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
