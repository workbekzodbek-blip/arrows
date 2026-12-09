/*
 * promo/src/trailer.js — промо-ролик одним дублем из настоящей игры.
 *
 * Подключается после vclock.js и director.js. Всё, что на поле, делает сама игра:
 * ходы — обычные Game.onTap по стрелкам (через __D.tap), анимации, тряска, сердца,
 * экран победы. Ролик добавляет только «съёмку» поверх:
 *   • камеру — зум в canvas игры (Renderer.layout считается от камеры, плитки рисуются
 *     игрой в полном разрешении, без растягивания картинки);
 *   • палец и отметки касаний, красную вспышку по краям кадра при ошибке;
 *   • текст-хук и эндкард;
 *   • управление скоростью игрового времени (ускорение и slow-motion) — это монтаж,
 *     правила игры не меняются.
 * Время ролика v (с) и время игры связаны картой скоростей plan.speed.
 */
(() => {
  const G = window.ArrowsGame, V = window.__V, D = window.__D;
  const R = G.Renderer, Game = G.Game;
  const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const seg = (v, a, b) => clamp((v - a) / (b - a), 0, 1);
  const E = {
    inOut: t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
    out: t => 1 - Math.pow(1 - t, 3),
    outBack: t => { const c = 1.9; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); }
  };
  const FONT = '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';

  const T = { v: 0, g: 0, sounds: [], ripples: [], meta: null, cam: null, lastBB: null, log: [] };

  // ---------------------------------------------------------------- подготовка страницы
  T.setup = function (plan, lang) {
    this.plan = plan;
    this.lang = lang;
    this.W = innerWidth; this.H = innerHeight; this.dpr = devicePixelRatio;
    this.land = this.W > this.H;
    document.documentElement.classList.add(this.land ? 'promo-land' : 'promo-port');
    const st = document.createElement('style');
    st.textContent = `
      #stage { position: fixed !important; inset: 0; z-index: 0; }
      #hud { position: relative; z-index: 3; }
      .hud-right, #tip { display: none !important; }
      .promo-port #hud { height: 64px; padding: 0 20px; }
      .promo-port .heart { width: 30px; height: 30px; }
      .promo-port .lives { gap: 7px; }
      .promo-port .level-label { font-size: 20px; }
      .promo-land #hud { position: absolute; left: 0; top: 0; width: ${plan.layout.land.panel}px; height: auto;
        display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 30px 0 0; }
      .promo-land .hud-left { justify-self: auto; }
      .promo-land .heart { width: 36px; height: 36px; }
      .promo-land .lives { gap: 9px; }
      .promo-land .level-label { font-size: 22px; }
      #win .card { zoom: 1.22; }
      /* в игре экран победы нарочно быстрый (0,18 / 0,28 с); в ролике — 0,7 / 0,6 с (затемнение с размытием фона),
         иначе автопроверка видит в появлении карточки «склейку» */
      #boosters { display: none !important; }   /* панель бустеров не нужна в ролике: кадр — поле и хук */
      #win { animation-duration: 0.7s; } #win .win-card { animation-duration: 0.75s; animation-timing-function: linear; }   /* белая карточка на тёмном фоне: ровный наплыв */ #win .praise { animation-duration: 0.7s; animation-timing-function: ease-in-out; }
      #win { -webkit-backdrop-filter: none; backdrop-filter: none; background: rgba(24, 10, 80, 0.6); }   /* размытие фона включается скачком посреди наплыва */
      #promoFx, #promoEnd { position: fixed; left: 0; top: 0; width: 100vw; height: 100vh; pointer-events: none; }
      #promoFx { z-index: 30; }
      #promoEnd { z-index: 40; visibility: hidden; }
      #promoHook { position: fixed; z-index: 31; text-align: center; font-family: ${FONT}; color: #FFFFFF;
        pointer-events: none; line-height: 1.08; }
      #promoHook .l1 { font-weight: 800; letter-spacing: 0.1px; text-shadow: 0 2px 8px rgba(10,0,50,0.6); }
      #promoHook .l2 { font-weight: 900; color: #FFB062; margin-top: 4px; display: inline-block;
        text-shadow: 0 3px 0 #C9521A, 0 4px 12px rgba(10,0,50,0.5); }
    `;
    document.head.appendChild(st);

    this.fx = this.canvas('promoFx');
    this.end = this.canvas('promoEnd');

    // текст-хук
    const hook = document.createElement('div');
    hook.id = 'promoHook';
    hook.innerHTML = '<div class="l1"><span></span></div><div class="l2"><span></span></div>';
    hook.querySelector('.l1 span').textContent = plan.text[lang].hook1;
    hook.querySelector('.l2 span').textContent = plan.text[lang].hook2;
    document.body.appendChild(hook);
    this.hook = hook;
    const L = this.land ? plan.layout.land : plan.layout.port;
    Object.assign(hook.style, { left: L.hook.x + 'px', top: L.hook.y + 'px', width: L.hook.w + 'px' });
    this.fitText(hook.querySelector('.l1'), L.hook.w * 0.96, L.hook.l1, this.land ? 2 : 1);
    this.fitText(hook.querySelector('.l2'), L.hook.w * 0.86, L.hook.l2, 1);   // запас под «впечатывание» ×1.14

    // звуки игры → журнал со временем ролика (и параметрами хода: высота тона, громкость)
    const A = G.AudioManager;
    for (const name of ['whoosh', 'click', 'error', 'win', 'lose', 'combo', 'fanfare', 'bomb', 'hammer', 'undo']) {
      A[name] = (...args) => { this.sounds.push(Object.assign({ name, v: this.v, args }, this.meta || {})); };
    }

    // камера: раскладка поля считается от камеры, а не от размера экрана
    const self = this;
    R.computeLayout = function () {
      if (!this.board || !self.cam) return;
      const c = self.cam;
      this.layout.cell = c.cell;
      this.layout.ox = c.sx + (c.shx || 0) - c.cx * c.cell;
      this.layout.oy = c.sy + (c.shy || 0) - c.cy * c.cell;
    };
    const draw = R.draw;
    R.draw = function (t) { this.computeLayout(); return draw.call(this, t); };
    // тряска экрана и красная вспышка ошибки — у ролика свои (камера и вспышка по краям), без двойных
    R.screenShake = function () {};
    const shake = R.shake;
    R.shake = function (...a) { shake.apply(this, a); this.errorAt = -1; };
    // улетающая стрелка летит до края кадра при текущем зуме камеры
    const drawFlying = R.drawFlying;
    R.drawFlying = function (ctx, p, q) {
      const [cx, cy] = this.cellCenter(p.c, p.r), cell = this.layout.cell, [dx, dy] = DIRS[p.dir];
      p.fly.dist = dx > 0 ? this.w - cx + cell : dx < 0 ? cx + cell : dy > 0 ? this.h - cy + cell : cy + cell;
      return drawFlying.call(this, ctx, p, q);
    };

    // карта скоростей: время игры (с) от времени ролика (с), таблица с шагом 1 мс
    const K = plan.speed, n = Math.ceil(plan.duration * 1000) + 2;
    const sp = v => {
      if (v <= K[0][0]) return K[0][1];
      for (let k = 1; k < K.length; k++) if (v <= K[k][0]) return lerp(K[k - 1][1], K[k][1], E.inOut(seg(v, K[k - 1][0], K[k][0])));
      return K[K.length - 1][1];
    };
    this.gt = new Float64Array(n);
    for (let k = 1; k < n; k++) this.gt[k] = this.gt[k - 1] + sp((k - 0.5) / 1000) / 1000;
  };

  T.canvas = function (id) {
    const c = document.createElement('canvas');
    c.id = id;
    c.width = Math.round(this.W * this.dpr); c.height = Math.round(this.H * this.dpr);
    document.body.appendChild(c);
    return c;
  };

  // Самый крупный шрифт, при котором текст влезает в ширину maxW не больше чем в lines строк
  T.fitText = function (el, maxW, px, lines) {
    const span = el.querySelector('span');
    el.style.whiteSpace = lines > 1 ? 'normal' : 'nowrap';
    el.style.maxWidth = maxW + 'px'; el.style.margin = '0 auto';
    for (; px > 10; px--) {
      el.style.fontSize = px + 'px';
      const rects = span.getClientRects();
      const widest = Math.max(...[...rects].map(r => r.width));
      if (widest <= maxW + 0.5 && rects.length <= lines) break;
    }
  };

  // Старт уровня и честная позиция «свободна ровно одна»: остальные стрелки убраны
  // мгновенно до первого кадра, строго в порядке решения уровня
  T.ready = function () {
    const P = this.plan;
    D.fresh(P.level, P.seed || 0);
    Game.startLevel(P.level);
    D.level = P.level;
    D.data = G.LevelGenerator.generate(P.level, P.seed || 0);
    const B = Game.board;
    for (const i of P.clear) {
      if (!B.canRemove(i)) throw new Error('clear: стрелка ' + i + ' не свободна');
      B.remove(i); R.pieces.delete(i);
    }
    R.layerVer++;   // поле изменилось без улёта — обновить слой-кэш
    R.levelStart -= 5;
    Game.inputLockUntil = 0;
    const free = B.removable();
    this.log.push(`хук: уровень ${P.level} (seed ${P.seed || 0}), стрелок ${B.remaining}, свободных ${free.length} (${free.join(',')})`);
    if (free.length !== 1 || free[0] !== P.key) throw new Error('позиция хука не «ровно одна свободная»');
    if (B.firstBlocker(P.wrong) !== P.key) throw new Error('неверная стрелка должна упираться в ключевую');
    this.events = P.events.slice().sort((a, b) => a.v - b.v);
    this.cam = this.camTarget(0);
    R.computeLayout();
    return this.log;
  };

  // ---------------------------------------------------------------- камера
  T.box = function (v) {
    const L = this.land ? this.plan.layout.land : this.plan.layout.port;
    return v < this.plan.t.hookOut ? L.boxHook : L.boxPlay;
  };
  T.bboxPieces = function () {
    let c0 = 1e9, r0 = 1e9, c1 = -1, r1 = -1;
    for (const p of R.pieces.values()) { c0 = Math.min(c0, p.c); c1 = Math.max(c1, p.c); r0 = Math.min(r0, p.r); r1 = Math.max(r1, p.r); }
    return c1 < 0 ? null : [c0, r0, c1, r1];
  };
  T.camTarget = function (v) {
    const P = this.plan;
    let bb = v < P.t.follow ? P.hookBox : (this.bboxPieces() || this.lastBB || P.hookBox);
    this.lastBB = bb;
    const box = this.box(v);
    const pad = P.camPad;
    const bw = bb[2] - bb[0] + 1 + pad * 2, bh = bb[3] - bb[1] + 1 + pad * 2;
    let cell = Math.min(box.w / bw, box.h / bh, Math.min(this.W, this.H) / P.camMinCells);
    let cx = (bb[0] + bb[2] + 1) / 2, cy = (bb[1] + bb[3] + 1) / 2;
    if (v < P.t.follow) cell *= 1 + P.pushIn * E.inOut(seg(v, 0, P.t.follow));   // медленный наезд в хуке
    else if (this.act) {
      // очистка: камера наезжает и «наклоняется» к месту, где сейчас ходят; к финалу — снова по центру
      const k = E.inOut(seg(v, P.t.follow, P.t.follow + 1.5)) * (1 - E.inOut(seg(v, P.t.clearEnd - 0.6, P.t.final - 0.1)));
      cell *= 1 + P.follow.push * k;
      cx = lerp(cx, this.act[0], P.follow.lean * k);
      cy = lerp(cy, this.act[1], P.follow.lean * k);
    }
    cell = Math.min(cell, Math.min(this.W, this.H) / P.camMinCells);
    return { cell, cx, cy, sx: box.x + box.w / 2, sy: box.y + box.h / 2 };
  };
  T.updateCamera = function (v, dt) {
    const P = this.plan, tg = this.camTarget(v), c = this.cam;
    if (v < P.t.follow) Object.assign(c, tg);
    else {
      const kz = 1 - Math.exp(-dt / P.camTau.zoom), kp = 1 - Math.exp(-dt / P.camTau.pan);
      c.cell = Math.exp(lerp(Math.log(c.cell), Math.log(tg.cell), kz));
      c.cx = lerp(c.cx, tg.cx, kp); c.cy = lerp(c.cy, tg.cy, kp);
      c.sx = lerp(c.sx, tg.sx, kp); c.sy = lerp(c.sy, tg.sy, kp);
    }
    // толчок камеры при ошибке
    const e = v - P.t.wrong;
    if (e >= 0 && e < 0.34) {
      const a = c.cell * 0.04 * Math.pow(1 - e / 0.34, 2);   // мягче, чем раньше: плитка ещё трясётся сама (игра)
      c.shx = Math.sin(e * Math.PI * 2 * 9) * a; c.shy = Math.sin(e * Math.PI * 2 * 9 + 1) * a * 0.4;
    } else { c.shx = 0; c.shy = 0; }
  };

  // ---------------------------------------------------------------- время
  T.gameAt = function (v) {
    const k = clamp(v * 1000, 0, this.gt.length - 1), i = Math.floor(k);
    return i + 1 < this.gt.length ? lerp(this.gt[i], this.gt[i + 1], k - i) : this.gt[i];
  };
  T.stepTo = function (v) {
    const g = this.gameAt(v);
    this.v = v;
    V.step(Math.max(0, (g - this.g) * 1000));
    this.g = g;
  };
  T.exec = function (e) {
    if (e.type === 'tap') {
      R.computeLayout();
      this.meta = { pitch: e.pitch || 1, gain: e.gain || 1, slow: !!e.slow };
      D.tap(e.i);
      this.meta = null;
      this.ripples.push({ i: e.i, v: e.v, cols: Game.board.cols });
      const cols = Game.board.cols, pt = [e.i % cols + 0.5, ((e.i / cols) | 0) + 0.5];
      this.act = this.act ? [lerp(this.act[0], pt[0], 0.45), lerp(this.act[1], pt[1], 0.45)] : pt;
    } else if (e.type === 'sound') {
      this.sounds.push({ name: e.name, v: e.v, pitch: e.pitch || 1, gain: e.gain || 1 });
    }
  };

  // Кадр ролика в момент v (с): камера → события (точно в своё время) → игра → наложения
  T.frame = function (v) {
    const dt = Math.max(0, v - this.v);
    this.updateCamera(v, dt || 1 / 60);
    while (this.events.length && this.events[0].v <= v) {
      const e = this.events.shift();
      if (e.v > this.v) this.stepTo(e.v);
      this.exec(e);
    }
    this.stepTo(v);
    this.drawHook(v);
    this.drawFx(v);
    this.drawEnd(v);
    return Game.state;
  };

  // ---------------------------------------------------------------- наложения
  T.cellXY = function (i) {
    const cols = Game.board ? Game.board.cols : 10;
    const c = this.cam, x = (i % cols) + 0.5, y = ((i / cols) | 0) + 0.5;
    return [c.sx + (c.shx || 0) + (x - c.cx) * c.cell, c.sy + (c.shy || 0) + (y - c.cy) * c.cell];
  };
  T.ptXY = function (pt) {   // точка в координатах клеток [c, r] (центр клетки = +0.5)
    const c = this.cam;
    return [c.sx + (c.shx || 0) + (pt[0] - c.cx) * c.cell, c.sy + (c.shy || 0) + (pt[1] - c.cy) * c.cell];
  };

  T.drawHook = function (v) {
    const P = this.plan, h = this.hook;
    const l1 = h.querySelector('.l1'), l2 = h.querySelector('.l2');
    const out = E.inOut(seg(v, P.t.hookOut, P.t.hookOut + 0.5));
    l1.style.opacity = String(1 - out);
    l1.style.transform = `translateY(${-out * 26}px) scale(${0.96 + 0.04 * E.out(seg(v, 0, 0.5))})`;
    const p2 = seg(v, 0, 0.42);                     // «Какой?» виден с первого кадра и «впечатывается»
    l2.style.opacity = String(1 - out);
    // «Какой?» слегка покачивается, пока игрок думает (не стоит на месте)
    const wob = v > 0.42 && v < P.t.wrong ? Math.sin((v - 0.42) * 5.2) * 1.6 * seg(v, 0.42, 0.8) : 0;
    l2.style.transform = `translateY(${-out * 26}px) scale(${(1.14 - 0.14 * E.outBack(p2)) * (1 + 0.012 * Math.sin(v * 6))}) rotate(${wob}deg)`;
    h.style.visibility = out >= 1 ? 'hidden' : 'visible';
  };

  T.fingerAt = function (v) {
    const F = this.plan.finger;
    if (v < F.from - 0.01 || v > F.to + 0.35) return null;
    const pts = F.path;                     // [{v, pt:[c,r], tap}] по времени
    let pos = pts[0].pt;
    for (let k = 0; k < pts.length - 1; k++) {
      const a = pts[k], b = pts[k + 1];
      if (v >= a.v && v <= b.v) {
        const lead = b.tap ? 0.09 : 0;          // к стрелке приходит чуть раньше касания
        const leave = a.tap ? 0.07 : 0;
        const q = E.inOut(seg(v, a.v + leave, b.v - lead));
        pos = [lerp(a.pt[0], b.pt[0], q), lerp(a.pt[1], b.pt[1], q)];
        break;
      }
      if (v > b.v) pos = b.pt;
    }
    let press = 0;
    for (const p of pts) if (p.tap) { const d = v - p.v; if (d > -0.08 && d < 0.14) press = Math.max(press, d < 0 ? 1 + d / 0.08 : 1 - d / 0.14); }
    const alpha = seg(v, F.from, F.from + 0.22) * (1 - seg(v, F.to, F.to + 0.3));
    return { pos, press, alpha };
  };

  T.drawFx = function (v) {
    const P = this.plan, ctx = this.fx.getContext('2d');
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.W, this.H);
    const cell = this.cam.cell;
    // красная вспышка по краям кадра при ошибке
    const e = v - P.t.wrong;
    if (e >= 0 && e < 0.6) {
      // импульс: нарастание 0,13 с (не быстрее ~8 уровней яркости за кадр — без «скачка»), спад 0,47 с
      const a = (e < 0.13 ? e / 0.13 : 1 - (e - 0.13) / 0.47) * 0.5;
      const cx = this.W / 2, cy = this.H / 2, r = Math.hypot(cx, cy);
      const g = ctx.createRadialGradient(cx, cy, r * 0.62, cx, cy, r);
      g.addColorStop(0, 'rgba(230, 70, 70, 0)');
      g.addColorStop(0.55, `rgba(230, 64, 64, ${a * 0.45})`);
      g.addColorStop(1, `rgba(225, 55, 55, ${a})`);
      ctx.fillStyle = g; ctx.fillRect(0, 0, this.W, this.H);
    }
    // отметки касаний: кольцо расходится от стрелки (как «показ касаний» на телефоне)
    this.ripples = this.ripples.filter(r => v - r.v < 0.42);
    for (const r of this.ripples) {
      const q = (v - r.v) / 0.42;
      const [x, y] = this.cellXY(r.i);
      const rad = Math.min(cell, 72) * (0.32 + 0.48 * E.out(q));
      ctx.save();
      ctx.globalAlpha = (q < 0.22 ? q / 0.22 : 1 - (q - 0.22) / 0.78) * 0.95;
      ctx.fillStyle = 'rgba(20, 10, 60, 0.22)';
      ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill();
      ctx.lineWidth = Math.max(2.5, Math.min(cell, 72) * 0.06);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
      ctx.stroke();
      ctx.restore();
    }
    // палец
    const f = this.fingerAt(v);
    if (f && f.alpha > 0) {
      const [x, y] = this.ptXY(f.pos);
      const rad = Math.min(cell * 0.4, 36) * (1 - 0.18 * f.press);
      ctx.save();
      ctx.globalAlpha = f.alpha;
      ctx.shadowColor = 'rgba(40, 30, 20, 0.4)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 5 * (1 - f.press);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.82)';
      ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(59, 54, 50, 0.7)'; ctx.stroke();
      ctx.fillStyle = 'rgba(59, 54, 50, 0.18)';
      ctx.beginPath(); ctx.arc(x, y, rad * 0.45, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  };

  // Эндкард: наплывает поверх экрана победы, дальше живёт (наезд, плывущие плитки)
  T.drawEnd = function (v) {
    const P = this.plan, t = v - P.t.endIn;
    if (t < 0) return;
    const c = this.end;
    if (!this.iconImg) {
      const s = Math.round(Math.min(this.W, this.H) * this.dpr * (this.land ? 0.42 : 0.5));
      const ic = document.createElement('canvas'); ic.width = ic.height = s;
      const ictx = ic.getContext('2d');
      ictx.beginPath(); ictx.roundRect(0, 0, s, s, s * 0.22); ictx.clip();
      PromoArt.icon(ictx, s);
      this.iconImg = ic;
    }
    const k = E.inOut(seg(t, 0, P.endWipe));       // мягкий наплыв поверх экрана победы
    c.style.visibility = 'visible';
    c.style.opacity = String(k);
    c.style.transform = `scale(${1.06 - 0.06 * E.out(seg(t, 0, P.endWipe + 0.2))})`;
    const ctx = c.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    PromoArt.endcard(ctx, c.width, c.height, t, this.lang, this.iconImg);
  };

  // ---------------------------------------------------------------- звук
  // Настоящие звуки игры (AudioManager) и её музыка (Music), офлайн-рендер точно по журналу.
  // «Свист» хода — функция игры с параметрами: высота тона растёт вместе с темпом,
  // финальная стрелка в slow-motion — тот же свист ниже и растянутый.
  T.renderAudio = async function (events, durationSec, musicLevel, sfxLevel) {
    const sr = 48000;
    const off = new OfflineAudioContext(2, Math.ceil(sr * durationSec), sr);
    const master = off.createGain(); master.connect(off.destination);
    // музыка: на slow-motion последней стрелки приглушается и «уходит под воду» (фильтр), потом возвращается
    const P = this.plan, s0 = P.t.final - 0.08, s1 = P.t.final + 0.85;
    const lp = off.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.7; lp.connect(master);
    lp.frequency.setValueAtTime(18000, 0);
    lp.frequency.setValueAtTime(18000, s0 - 0.25);
    lp.frequency.exponentialRampToValueAtTime(700, s0 + 0.1);
    lp.frequency.setValueAtTime(700, s1 - 0.2);
    lp.frequency.exponentialRampToValueAtTime(18000, s1 + 0.15);
    const musicBus = off.createGain(); musicBus.connect(lp);
    musicBus.gain.setValueAtTime(0, 0);
    musicBus.gain.linearRampToValueAtTime(musicLevel, 0.6);
    musicBus.gain.setValueAtTime(musicLevel, s0 - 0.25);
    musicBus.gain.linearRampToValueAtTime(musicLevel * 0.55, s0 + 0.1);
    musicBus.gain.setValueAtTime(musicLevel * 0.55, s1 - 0.2);
    musicBus.gain.linearRampToValueAtTime(musicLevel, s1 + 0.15);
    musicBus.gain.setValueAtTime(musicLevel, durationSec - 0.9);
    musicBus.gain.linearRampToValueAtTime(musicLevel * 0.7, durationSec);
    const M = Object.create(G.Music);
    Object.assign(M, { built: false, playing: false, ctx: null, nextTime: 0, prog: null, step: 4,
      motif: null, useMotif: false, lastVoicing: null, idx: null, bassPlayed: false });
    M.build(off, musicBus); M.start(); M.tick(durationSec + 2);
    const A = Object.create(G.AudioManager);
    A.ctx = off; A.muted = false; A._ready = () => true;
    A.sfx = off.createGain(); A.sfx.gain.value = sfxLevel; A.sfx.connect(master);
    A.noise = off.createBuffer(1, Math.floor(sr * 0.5), sr);
    const ch = A.noise.getChannelData(0);
    for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
    const whoosh = (pitch, stretch, gain) => {      // = AudioManager.whoosh с высотой/длиной/громкостью
      const t = off.currentTime;
      const src = off.createBufferSource(); src.buffer = A.noise; src.loop = stretch > 1;
      const bp = off.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.4;
      bp.frequency.setValueAtTime(500 * pitch, t);
      bp.frequency.exponentialRampToValueAtTime(2600 * pitch, t + 0.28 * stretch);
      const g = off.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.2 * gain, t + 0.06 * stretch);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.34 * stretch);
      src.connect(bp); bp.connect(g); g.connect(A.sfx);
      src.start(t); src.stop(t + 0.4 * stretch);
      A.tone(880 * pitch, 0.05 * stretch, 'sine', 0.08 * gain, 1200 * pitch);
    };
    const fire = e => {
      if (e.name === 'whoosh') whoosh(e.slow ? 0.62 : e.pitch || 1, e.slow ? 2.4 : 1, (e.gain || 1) * (e.slow ? 1.25 : 1));
      else if (e.name === 'click' && e.pitch) A.tone(720 * e.pitch, 0.07, 'sine', 0.22 * (e.gain || 1), 980 * e.pitch);
      else V.orig[e.name].apply(A, e.args || []);
    };
    const groups = new Map();
    for (const e of events) {
      if (e.v < 0 || e.v >= durationSec - 0.05) continue;
      const q = Math.round(e.v * sr / 128) * 128 / sr;
      if (!groups.has(q)) groups.set(q, []);
      groups.get(q).push(e);
    }
    for (const [q, list] of groups) {
      if (q <= 0) list.forEach(fire);
      else off.suspend(q).then(() => { list.forEach(fire); off.resume(); });
    }
    const buf = await off.startRendering();
    const L = buf.getChannelData(0), Rr = buf.getChannelData(1), n = buf.length;
    const out = new DataView(new ArrayBuffer(44 + n * 4));
    const str = (o, s) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); out.setUint32(4, 36 + n * 4, true); str(8, 'WAVE'); str(12, 'fmt ');
    out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 2, true);
    out.setUint32(24, sr, true); out.setUint32(28, sr * 4, true); out.setUint16(32, 4, true); out.setUint16(34, 16, true);
    str(36, 'data'); out.setUint32(40, n * 4, true);
    for (let i = 0; i < n; i++) {
      out.setInt16(44 + i * 4, clamp(L[i], -1, 1) * 32767, true);
      out.setInt16(46 + i * 4, clamp(Rr[i], -1, 1) * 32767, true);
    }
    const bytes = new Uint8Array(out.buffer);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  };

  window.__T = T;
})();
