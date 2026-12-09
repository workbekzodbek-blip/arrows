/*
 * promo/src/director.js — управление настоящей игрой для скриншотов и видео.
 * Ходы делаются обычным Game.onTap по стрелкам в порядке решения уровня —
 * то есть ровно так, как их сделал бы игрок. Время двигают виртуальные часы (vclock.js).
 */
(() => {
  const G = window.ArrowsGame;
  const V = window.__V;
  const FRAME = 1000 / 60;

  const D = {
    level: 0,
    data: null,

    // Забег с зерном seed (0 — каноничные поля LevelGenerator.generate(n); другое — как у
    // настоящего забега, чтобы номер уровня в HUD был правдоподобным, до ~40), полные сердца.
    // Рекорд: пройдено n − 1 (до уровня n дошли), prevBest — рекорд на старте забега.
    // В сохранение промо-забег не пишется
    fresh(n, seed = 0, prevBest = 0) {
      G.SaveManager.save = () => {};
      G.AdsManager.mode = 'none';   // без рекламы: после победы сразу экран «Уровень пройден»
      G.SaveManager.data.best = Math.max(prevBest, n - 1);
      G.SaveManager.data.run = { seed, level: n, lives: 3, continues: 0, prevBest };
      G.UI.updateLives(3, false);
    },

    // Старт уровня n; clear — сколько стрелок убрать заранее (мгновенно, по порядку решения)
    start(n, clear = 0, skipAppear = false, seed = 0, prevBest = 0) {
      this.fresh(n, seed, prevBest);
      G.Game.startLevel(n);
      this.level = n;
      this.data = G.LevelGenerator.generate(n, seed);
      const B = G.Game.board, R = G.Renderer;
      for (let k = 0; k < clear; k++) {
        const i = this.data.solution[k];
        B.remove(i); R.pieces.delete(i);
      }
      R.layerVer++;                                // поле изменилось без улёта — обновить слой-кэш
      if (skipAppear) R.levelStart -= 5;           // плитки уже на месте
      G.Game.inputLockUntil = 0;
    },

    // Следующая стрелка по решению (она всегда свободна)
    nextIndex() {
      const B = G.Game.board;
      return this.data.solution.find(i => B.grid[i] >= 0);
    },
    // Обычный тап игрока по стрелке i (координаты её клетки на холсте)
    tap(i) {
      if (i == null) return null;
      const R = G.Renderer, B = G.Game.board;
      const [x, y] = R.cellCenter(i % B.cols, (i / B.cols) | 0);
      G.Game.inputLockUntil = 0;
      G.Game.onTap(x, y);
      return [x, y];
    },
    tapNext() { return this.tap(this.nextIndex()); },
    // Ошибка игрока: тап по заблокированной стрелке (та, у которой до препятствия дальше всего — «соблазнительная»)
    tapBlocked() {
      const B = G.Game.board, free = new Set(B.removable());
      const idx = [];
      for (let i = 0; i < B.grid.length; i++) if (B.grid[i] >= 0 && !free.has(i)) idx.push(i);
      return this.tap(idx.length ? idx[(idx.length * 0.6) | 0] : null);
    },
    // Любая свободная сейчас стрелка нужного направления (если нет — следующая по решению).
    // Убирать можно любую свободную стрелку: уровень от этого не становится нерешаемым.
    tapFree(dirs) {
      const B = G.Game.board;
      const pathLen = k => {                       // сколько клеток до края по направлению стрелки
        const c = k % B.cols, r = (k / B.cols) | 0, d = B.grid[k];
        return d === 0 ? r : d === 1 ? B.cols - 1 - c : d === 2 ? B.rows - 1 - r : c;
      };
      const free = B.removable().filter(k => dirs.includes(B.grid[k])).sort((a, b) => pathLen(b) - pathLen(a));
      return this.tap(free.length ? free[0] : this.nextIndex());
    },
    remaining() { return G.Game.board ? G.Game.board.remaining : 0; },

    // Прогнать время (по кадрам 60 fps) — для стоп-кадров
    run(ms) { for (let t = 0; t < ms; t += FRAME) V.step(FRAME); },

    // Плашка-подпись над игрой: игра опускается ниже на высоту плашки
    caption(text, heightCss) {
      const app = document.getElementById('app');
      app.style.top = heightCss + 'px';
      let el = document.getElementById('promoCaption');
      if (!el) {
        el = document.createElement('div');
        el.id = 'promoCaption';
        document.body.appendChild(el);
      }
      Object.assign(el.style, {
        position: 'fixed', left: '0', right: '0', top: '0', height: heightCss + 'px', zIndex: '100',
        display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center',
        padding: '0 7%', boxSizing: 'border-box',
        background: 'linear-gradient(135deg, #FFB062, #F57312)',
        color: '#fff', fontFamily: getComputedStyle(document.body).fontFamily,
        fontWeight: '800', letterSpacing: '0.2px', lineHeight: '1.12',
        textShadow: '0 2px 6px rgba(150, 60, 0, 0.35)',
        boxShadow: '0 4px 14px rgba(120, 60, 30, 0.18)'
      });
      el.innerHTML = '';
      const span = document.createElement('span');
      span.textContent = text;
      el.appendChild(span);
      // сначала пробуем одну строку; если шрифт выходит мелким — разрешаем две
      const maxW = el.clientWidth * 0.86;
      const fit = (lines, mode) => {
        span.style.whiteSpace = mode || (lines === 1 ? 'nowrap' : 'normal');
        let px = Math.round(heightCss * (lines === 1 ? 0.42 : 0.34));
        el.style.fontSize = px + 'px';
        while ((span.offsetWidth > maxW || span.offsetHeight > heightCss * 0.8) && px > 10) {
          px -= 1; el.style.fontSize = px + 'px';
        }
        return px;
      };
      if (text.includes('\n')) fit(2, 'pre-line');
      else if (fit(1) < heightCss * 0.27) fit(2);
      window.dispatchEvent(new Event('resize'));
    }
  };

  // ---------------------------------------------------------------- видео
  // Монтажный лист: действия по времени ролика (мс). advanceTo(t) выполняет всё,
  // что наступило к моменту t, двигая виртуальное время точно до каждого действия.
  D.plan = [];
  D.vt = 0;
  D.load = function (actions, from) {
    this.plan = actions.slice().sort((a, b) => a.t - b.t);
    this.vt = from;
  };
  D.exec = function (a) {
    if (a.type === 'start') { this.start(a.level, a.clear || 0, !!a.skipAppear, a.seed || 0); return true; }
    if (a.type === 'tap') {
      const B = G.Game.board;
      if (!B || B.remaining === 0 || G.Game.state !== 'playing') return false;
      const pos = a.dirs ? this.tapFree(a.dirs) : this.tapNext();
      if (a.ripple && pos) this.ripple(pos[0], pos[1]);
    }
    return false;
  };
  D.advanceTo = function (t) {
    let started = false;
    while (this.plan.length && this.plan[0].t <= t) {
      const a = this.plan.shift();
      if (a.t > this.vt) { V.step(a.t - this.vt); this.vt = a.t; }
      if (this.exec(a)) started = true;
    }
    if (t > this.vt) { V.step(t - this.vt); this.vt = t; }
    return started;
  };

  // Отметка касания (как палец на экране): мягкий тёмный круг, 0.38 с
  D.ripple = function (x, y) {
    const c = G.Renderer.canvas.getBoundingClientRect();
    const size = G.Renderer.layout.cell * 1.05;
    const el = document.createElement('div');
    Object.assign(el.style, {
      position: 'fixed', left: (c.left + x) + 'px', top: (c.top + y) + 'px', width: size + 'px', height: size + 'px',
      marginLeft: (-size / 2) + 'px', marginTop: (-size / 2) + 'px', borderRadius: '50%', pointerEvents: 'none',
      background: 'rgba(20, 10, 60, 0.25)', border: '3px solid rgba(255, 255, 255, 0.85)', boxSizing: 'border-box', zIndex: '40'
    });
    document.body.appendChild(el);
    el.animate([
      { transform: 'scale(0.55)', opacity: 0 },
      { transform: 'scale(0.85)', opacity: 1, offset: 0.3 },
      { transform: 'scale(1.15)', opacity: 0 }
    ], { duration: 380, easing: 'ease-out', fill: 'forwards' });
    setTimeout(() => el.remove(), 420);
  };

  // Звуковая дорожка: настоящие звуки игры (AudioManager) по журналу + её музыка (Music),
  // офлайн-рендер с точным временем. Возвращает WAV (16 бит, стерео) в base64.
  D.renderAudio = async function (events, durationSec, musicLevel, sfxLevel) {
    const sr = 48000;
    const off = new OfflineAudioContext(2, Math.ceil(sr * durationSec), sr);
    const master = off.createGain(); master.connect(off.destination);
    // музыка
    const musicBus = off.createGain(); musicBus.connect(master);
    musicBus.gain.setValueAtTime(0, 0);
    musicBus.gain.linearRampToValueAtTime(musicLevel, 0.5);
    // свой экземпляр с чистым состоянием: тапы в игре уже «разбудили» её настоящую музыку
    // (AudioManager.unlock), и наследовать её флаги/контекст нельзя
    const M = Object.create(G.Music);
    Object.assign(M, { built: false, playing: false, ctx: null, nextTime: 0, prog: null, step: 4,
      motif: null, useMotif: false, lastVoicing: null, idx: null, bassPlayed: false });
    M.build(off, musicBus); M.start(); M.tick(durationSec + 2);
    // звуки игры
    const A = Object.create(G.AudioManager);
    A.ctx = off; A.muted = false; A._ready = () => true;
    A.sfx = off.createGain(); A.sfx.gain.value = sfxLevel; A.sfx.connect(master);
    A.noise = off.createBuffer(1, Math.floor(sr * 0.5), sr);
    const ch = A.noise.getChannelData(0);
    for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
    const groups = new Map();
    for (const e of events) {
      if (e.t < 0 || e.t >= durationSec - 0.05) continue;
      const q = Math.round(e.t * sr / 128) * 128 / sr;
      if (!groups.has(q)) groups.set(q, []);
      groups.get(q).push(e);
    }
    for (const [q, names] of groups) {
      const fire = () => names.forEach(e => V.orig[e.name].apply(A, e.args || []));
      if (q <= 0) fire();
      else off.suspend(q).then(() => { fire(); off.resume(); });
    }
    const buf = await off.startRendering();
    // WAV 16 бит
    const L = buf.getChannelData(0), R = buf.getChannelData(1), n = buf.length;
    const out = new DataView(new ArrayBuffer(44 + n * 4));
    const str = (o, s) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); out.setUint32(4, 36 + n * 4, true); str(8, 'WAVE'); str(12, 'fmt ');
    out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 2, true);
    out.setUint32(24, sr, true); out.setUint32(28, sr * 4, true); out.setUint16(32, 4, true); out.setUint16(34, 16, true);
    str(36, 'data'); out.setUint32(40, n * 4, true);
    let peak = 0;
    for (let i = 0; i < n; i++) {
      const l = Math.max(-1, Math.min(1, L[i])), r = Math.max(-1, Math.min(1, R[i]));
      peak = Math.max(peak, Math.abs(l), Math.abs(r));
      out.setInt16(44 + i * 4, l * 32767, true); out.setInt16(46 + i * 4, r * 32767, true);
    }
    const bytes = new Uint8Array(out.buffer);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return { wav: btoa(bin), peak };
  };

  window.__D = D;
})();
