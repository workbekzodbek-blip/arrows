/*
 * «Стрелки» — прототип логической головоломки для Яндекс Игр.
 * Canvas 2D, без движков и внешних библиотек.
 *
 * Модули: CONFIG, I18N/Lang, LevelGenerator, Board, Renderer, UI,
 *         SaveManager, AdsManager, AudioManager, Game.
 */
'use strict';

(function (global) {

  // ============================================================
  // CONFIG
  // ============================================================
  const CONFIG = {
    LIVES: 3,
    // Пульс стрелок, которые можно убрать прямо сейчас.
    // 3 ошибки = проигрыш, поэтому помощь включается, когда осталась
    // последняя жизнь (после 2-й ошибки). Поменяйте число, если нужно иначе.
    HELP_PULSE_AFTER_ERRORS: 2,
    INTERSTITIAL_EVERY: 3,      // интерстишл после каждого 3-го пройденного уровня
    SHAPES_FROM_LEVEL: 20,      // фигурные поля с этого уровня
    SHAPE_CHANCE: 0.4,          // доля фигурных уровней после SHAPES_FROM_LEVEL
    MAX_COLS: 10,
    MAX_ROWS: 12,
    CURVE_END_LEVEL: 100,       // к этому уровню сложность выходит на максимум
    TIP_UNTIL_LEVEL: 3,         // подсказка-текст внизу на первых уровнях
    SAVE_KEY: 'arrows_save_v1',
    FAKE_AD_MS: 1200
  };

  // 0 — вверх, 1 — вправо, 2 — вниз, 3 — влево
  const DIRS = [
    { dx: 0, dy: -1, angle: 0 },
    { dx: 1, dy: 0, angle: Math.PI / 2 },
    { dx: 0, dy: 1, angle: Math.PI },
    { dx: -1, dy: 0, angle: -Math.PI / 2 }
  ];

  // ============================================================
  // Утилиты
  // ============================================================
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const Ease = {
    outBack(t, s = 1.70158) { const u = t - 1; return 1 + (s + 1) * u * u * u + s * u * u; },
    outCubic(t) { const u = 1 - t; return 1 - u * u * u; },
    inCubic(t) { return t * t * t; },
    inQuad(t) { return t * t; }
  };
  function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function mixColor(a, b, t) {
    const ca = hexToRgb(a), cb = hexToRgb(b);
    return 'rgb(' + Math.round(lerp(ca[0], cb[0], t)) + ',' +
      Math.round(lerp(ca[1], cb[1], t)) + ',' + Math.round(lerp(ca[2], cb[2], t)) + ')';
  }
  const nowSec = () => performance.now() / 1000;

  // ============================================================
  // I18N
  // ============================================================
  const I18N = {
    ru: {
      title: 'Стрелки',
      play: 'Играть',
      menuLevel: 'Уровень {n}',
      level: 'Уровень {n}',
      hint: 'Подсказка',
      tip: 'Нажми на стрелку — она улетит, если путь свободен',
      winTitle: 'Отлично!',
      winPerfect: 'Без единой ошибки!',
      winErrors: 'Ошибок: {n}',
      next: 'Дальше',
      loseTitle: 'Не получилось',
      loseText: 'Жизни закончились. Попробуй ещё раз!',
      retry: 'Попробовать снова',
      adRewarded: 'Реклама за подсказку…',
      adInterstitial: 'Реклама…',
      hintActive: 'Подсказка уже на поле',
      lastLife: 'Последняя жизнь — свободные стрелки подсвечены'
    },
    en: {
      title: 'Arrows',
      play: 'Play',
      menuLevel: 'Level {n}',
      level: 'Level {n}',
      hint: 'Hint',
      tip: 'Tap an arrow — it flies away if its path is clear',
      winTitle: 'Great!',
      winPerfect: 'Flawless!',
      winErrors: 'Mistakes: {n}',
      next: 'Next',
      loseTitle: 'Out of lives',
      loseText: 'No lives left. Give it another try!',
      retry: 'Try again',
      adRewarded: 'Ad for a hint…',
      adInterstitial: 'Advertisement…',
      hintActive: 'A hint is already shown',
      lastLife: 'Last life — free arrows are highlighted'
    }
  };

  const Lang = {
    code: 'ru',
    detect() {
      // В Яндекс Играх заменить на ysdk.environment.i18n.lang
      const nav = (typeof navigator !== 'undefined' && (navigator.language || '')) || 'ru';
      const l = nav.slice(0, 2).toLowerCase();
      const cis = ['ru', 'uk', 'be', 'kk', 'uz', 'ky', 'tg', 'hy', 'az'];
      this.code = cis.includes(l) ? 'ru' : (I18N[l] ? l : 'en');
    },
    t(key, vars) {
      let s = (I18N[this.code] && I18N[this.code][key]) || I18N.en[key] || key;
      if (vars) for (const k in vars) s = s.replace('{' + k + '}', vars[k]);
      return s;
    },
    apply(root) {
      root.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = this.t(el.dataset.i18n); });
      document.documentElement.lang = this.code;
      document.title = this.t('title');
    }
  };

  // ============================================================
  // PRNG
  // ============================================================
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  // Перемешиваем номер уровня, чтобы соседние seed давали непохожие уровни
  function seedFromLevel(level) {
    let h = (level * 0x9E3779B1) ^ 0x5BD1E995;
    h = Math.imul(h ^ (h >>> 16), 0x85EBCA6B);
    h = Math.imul(h ^ (h >>> 13), 0xC2B2AE35);
    return (h ^ (h >>> 16)) >>> 0;
  }

  // ============================================================
  // LevelGenerator
  // ============================================================
  // Фигуры: u, v — нормализованные координаты центра клетки в [-1, 1]
  const SHAPES = {
    diamond: (u, v) => Math.abs(u) + Math.abs(v) <= 1.1,
    circle: (u, v) => u * u + v * v <= 1.15,
    cross: (u, v) => Math.abs(u) <= 0.45 || Math.abs(v) <= 0.42,
    frame: (u, v) => Math.abs(u) > 0.36 || Math.abs(v) > 0.3,
    octagon: (u, v) => Math.abs(u) + Math.abs(v) <= 1.45,
    hourglass: (u, v) => Math.abs(u) <= Math.abs(v) + 0.32,
    heart: (u, v) => {
      const x = u * 1.22, y = -v * 1.18 + 0.12;
      const a = x * x + y * y - 1;
      return a * a * a - x * x * y * y * y <= 0;
    },
    arch: (u, v) => !(v > 0.15 && Math.abs(u) < 0.36)
  };
  const SHAPE_NAMES = Object.keys(SHAPES);

  const LevelGenerator = {
    params(level, rng) {
      if (level <= 5) {
        // Обучение: 4×4, от 5 до 8 стрелок
        return { cols: 4, rows: 4, count: Math.round(5 + (level - 1) * 0.75), density: null, shape: null };
      }
      const t = clamp((level - 6) / (CONFIG.CURVE_END_LEVEL - 6), 0, 1);
      const e = Math.pow(t, 0.85);
      let cols = Math.round(4 + (CONFIG.MAX_COLS - 4) * e);
      let rows = Math.round(4 + (CONFIG.MAX_ROWS - 4) * e);
      const density = clamp(0.55 + 0.35 * t + (rng() - 0.5) * 0.04, 0.3, 0.92);

      let shape = null;
      if (level >= CONFIG.SHAPES_FROM_LEVEL && rng() < CONFIG.SHAPE_CHANCE) {
        shape = SHAPE_NAMES[Math.floor(rng() * SHAPE_NAMES.length)];
        // фигура «съедает» клетки — немного увеличиваем поле
        cols = Math.min(CONFIG.MAX_COLS, cols + 1);
        rows = Math.min(CONFIG.MAX_ROWS, rows + 1);
      }
      return { cols, rows, count: null, density, shape };
    },

    buildMask(cols, rows, shape) {
      const mask = new Uint8Array(cols * rows);
      const fn = shape ? SHAPES[shape] : null;
      let count = 0;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const u = ((c + 0.5) / cols) * 2 - 1;
          const v = ((r + 0.5) / rows) * 2 - 1;
          const on = fn ? fn(u, v) : true;
          mask[r * cols + c] = on ? 1 : 0;
          if (on) count++;
        }
      }
      // защита: если фигура вышла слишком «худой» — обычное поле
      if (fn && (count < cols * rows * 0.45 || count < 10)) return this.buildMask(cols, rows, null);
      return { mask, shape: fn ? shape : null };
    },

    // Свободен ли путь от клетки i до края поля в направлении d
    pathLength(grid, cols, rows, i, d) {
      const { dx, dy } = DIRS[d];
      let c = (i % cols) + dx, r = ((i / cols) | 0) + dy, len = 0;
      while (c >= 0 && c < cols && r >= 0 && r < rows) {
        if (grid[r * cols + c] >= 0) return -1;
        c += dx; r += dy; len++;
      }
      return len;
    },

    pickDir(grid, cols, rows, i, rng) {
      let total = 0;
      const w = [0, 0, 0, 0];
      for (let d = 0; d < 4; d++) {
        const len = this.pathLength(grid, cols, rows, i, d);
        if (len >= 0) { w[d] = 1 + len * 0.6; total += w[d]; }
      }
      if (total === 0) return -1;
      let x = rng() * total;
      for (let d = 0; d < 4; d++) {
        if (w[d] === 0) continue;
        x -= w[d];
        if (x <= 0) return d;
      }
      for (let d = 3; d >= 0; d--) if (w[d] > 0) return d;
      return -1;
    },

    // Обратная сборка: добавляем стрелки по одной, у каждой новой путь свободен.
    build(cols, rows, cells, target, density, rng) {
      const grid = new Int8Array(cols * rows).fill(-1);
      // Чем выше плотность, тем сильнее начинаем с центра (иначе центр «запирается»)
      const bias = Math.max(0, density - 0.5) * 6;
      const maxD = Math.max(1, Math.floor((Math.min(cols, rows) - 1) / 2));
      const keyed = cells.map(i => {
        const c = i % cols, r = (i / cols) | 0;
        const d = Math.min(c, r, cols - 1 - c, rows - 1 - r);
        return { i, k: (Math.min(d, maxD) / maxD) * bias + rng() };
      }).sort((a, b) => b.k - a.k);

      const order = [];
      for (let n = 0; n < keyed.length && order.length < target; n++) {
        const i = keyed[n].i;
        const d = this.pickDir(grid, cols, rows, i, rng);
        if (d < 0) continue;
        grid[i] = d;
        order.push(i);
      }
      return { grid, order };
    },

    generate(level) {
      level = Math.max(1, level | 0);
      const rng = mulberry32(seedFromLevel(level));
      const p = this.params(level, rng);
      const { cols, rows } = p;
      const { mask, shape } = this.buildMask(cols, rows, p.shape);

      const cells = [];
      for (let i = 0; i < mask.length; i++) if (mask[i]) cells.push(i);
      const density = p.density != null ? p.density : p.count / cells.length;
      const target = Math.min(cells.length, p.count != null ? p.count : Math.round(cells.length * density));

      let best = null;
      for (let attempt = 0; attempt < 8; attempt++) {
        const res = this.build(cols, rows, cells, target, density, rng);
        if (!best || res.order.length > best.order.length) best = res;
        if (res.order.length >= target) break;
      }

      return {
        level, cols, rows, mask, shape,
        grid: best.grid,
        count: best.order.length,
        target,
        solution: best.order.slice().reverse() // один гарантированный порядок решения
      };
    },

    // Проверка решаемости жадной симуляцией (для отладки/тестов)
    verify(data) {
      const b = new Board(data);
      let progress = true;
      while (b.remaining > 0 && progress) {
        progress = false;
        for (let i = 0; i < b.grid.length; i++) {
          if (b.grid[i] >= 0 && b.firstBlocker(i) < 0) { b.remove(i); progress = true; }
        }
      }
      return b.remaining === 0;
    }
  };

  // ============================================================
  // Board — логика поля
  // ============================================================
  class Board {
    constructor(data) {
      this.level = data.level;
      this.cols = data.cols;
      this.rows = data.rows;
      this.mask = data.mask;
      this.grid = Int8Array.from(data.grid);
      this.remaining = 0;
      for (let i = 0; i < this.grid.length; i++) if (this.grid[i] >= 0) this.remaining++;
    }
    dir(i) { return this.grid[i]; }
    // Индекс первой стрелки на пути или -1, если путь свободен
    firstBlocker(i) {
      const d = this.grid[i];
      if (d < 0) return -1;
      const { dx, dy } = DIRS[d];
      let c = (i % this.cols) + dx, r = ((i / this.cols) | 0) + dy;
      while (c >= 0 && c < this.cols && r >= 0 && r < this.rows) {
        const j = r * this.cols + c;
        if (this.grid[j] >= 0) return j;
        c += dx; r += dy;
      }
      return -1;
    }
    canRemove(i) { return this.grid[i] >= 0 && this.firstBlocker(i) < 0; }
    remove(i) {
      if (this.grid[i] < 0) return;
      this.grid[i] = -1;
      this.remaining--;
    }
    removable() {
      const out = [];
      for (let i = 0; i < this.grid.length; i++) if (this.canRemove(i)) out.push(i);
      return out;
    }
  }

  // ============================================================
  // SaveManager (localStorage)
  // ============================================================
  const SaveManager = {
    data: { level: 1, stars: {}, muted: false },
    load() {
      try {
        const raw = localStorage.getItem(CONFIG.SAVE_KEY);
        if (!raw) return;
        const d = JSON.parse(raw);
        if (!d || typeof d !== 'object') return;
        this.data.level = Math.max(1, (d.level | 0) || 1);
        this.data.stars = (d.stars && typeof d.stars === 'object') ? d.stars : {};
        this.data.muted = !!d.muted;
      } catch (e) { /* приватный режим / битые данные — играем с нуля */ }
    },
    save() {
      try { localStorage.setItem(CONFIG.SAVE_KEY, JSON.stringify(this.data)); } catch (e) { /* ignore */ }
    },
    completeLevel(level, stars) {
      const prev = this.data.stars[level] | 0;
      if (stars > prev) this.data.stars[level] = stars;
      if (level + 1 > this.data.level) this.data.level = level + 1;
      this.save();
    },
    totalStars() {
      let s = 0;
      for (const k in this.data.stars) s += this.data.stars[k] | 0;
      return s;
    },
    setMuted(m) { this.data.muted = !!m; this.save(); }
  };

  // ============================================================
  // AudioManager (Web Audio API, звуки синтезируются)
  // ============================================================
  const AudioManager = {
    ctx: null,
    master: null,
    noise: null,
    muted: false,
    pausedByAd: false,
    pausedByHidden: false,

    unlock() {
      if (!this.ctx) {
        const AC = global.AudioContext || global.webkitAudioContext;
        if (!AC) return;
        try {
          this.ctx = new AC();
          this.master = this.ctx.createGain();
          this.master.gain.value = this.muted ? 0 : 0.7;
          this.master.connect(this.ctx.destination);
          // буфер белого шума для «свиста»
          const len = Math.floor(this.ctx.sampleRate * 0.5);
          this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
          const ch = this.noise.getChannelData(0);
          for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
        } catch (e) { this.ctx = null; return; }
      }
      this._sync();
    },
    _sync() {
      if (!this.ctx) return;
      const shouldRun = !this.pausedByAd && !this.pausedByHidden;
      if (shouldRun && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      if (!shouldRun && this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
    },
    setMuted(m) {
      this.muted = !!m;
      if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.7, this.ctx.currentTime, 0.02);
    },
    pauseForAd() { this.pausedByAd = true; this._sync(); },
    resumeAfterAd() { this.pausedByAd = false; this._sync(); },
    setHidden(h) { this.pausedByHidden = h; this._sync(); },

    _ready() { return this.ctx && !this.muted && this.ctx.state === 'running'; },

    tone(freq, dur, type, vol, slideTo, delay) {
      if (!this._ready()) return;
      const t = this.ctx.currentTime + (delay || 0);
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, t);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(this.master);
      o.start(t); o.stop(t + dur + 0.05);
    },

    click() { this.tone(720, 0.07, 'sine', 0.22, 980); },

    whoosh() {
      if (!this._ready()) return;
      const t = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noise;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 1.4;
      bp.frequency.setValueAtTime(500, t);
      bp.frequency.exponentialRampToValueAtTime(2600, t + 0.28);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.32, t + 0.06);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
      src.connect(bp); bp.connect(g); g.connect(this.master);
      src.start(t); src.stop(t + 0.4);
      this.tone(880, 0.05, 'sine', 0.08, 1200); // лёгкий «тик» в начале
    },

    error() {
      if (!this._ready()) return;
      const t = this.ctx.currentTime;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 900;
      lp.connect(this.master);
      [[200, 120, 0], [150, 95, 0.05]].forEach(([f1, f2, d]) => {
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.type = 'square';
        o.frequency.setValueAtTime(f1, t + d);
        o.frequency.exponentialRampToValueAtTime(f2, t + d + 0.22);
        g.gain.setValueAtTime(0.0001, t + d);
        g.gain.exponentialRampToValueAtTime(0.13, t + d + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.24);
        o.connect(g); g.connect(lp);
        o.start(t + d); o.stop(t + d + 0.3);
      });
    },

    win() {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((f, i) => this.tone(f, 0.32, 'triangle', 0.2, null, i * 0.1));
      this.tone(1318.5, 0.5, 'sine', 0.1, null, 0.42);
    },

    lose() {
      [392, 330, 262].forEach((f, i) => this.tone(f, 0.28, 'triangle', 0.16, f * 0.97, i * 0.14));
    }
  };

  // ============================================================
  // AdsManager (заглушки)
  // ============================================================
  // Для Яндекс Игр:
  //   showRewarded   -> ysdk.adv.showRewardedVideo({ callbacks: { onRewarded, onClose, onError } })
  //   showInterstitial -> ysdk.adv.showFullscreenAdv({ callbacks: { onClose, onError } })
  const AdsManager = {
    busy: false,
    showRewarded(onRewarded) {
      if (this.busy) return;
      console.log('[Ads] rewarded: show');
      this._fake(Lang.t('adRewarded'), () => {
        console.log('[Ads] rewarded: granted');
        if (onRewarded) onRewarded();
      });
    },
    showInterstitial(onClose) {
      if (this.busy) { if (onClose) onClose(); return; }
      console.log('[Ads] interstitial: show');
      this._fake(Lang.t('adInterstitial'), () => {
        console.log('[Ads] interstitial: closed');
        if (onClose) onClose();
      });
    },
    _fake(text, done) {
      this.busy = true;
      AudioManager.pauseForAd();
      UI.showAd(text);
      setTimeout(() => {
        UI.hideAd();
        AudioManager.resumeAfterAd();
        this.busy = false;
        done();
      }, CONFIG.FAKE_AD_MS);
    }
  };

  // ============================================================
  // Renderer (Canvas 2D)
  // ============================================================
  const COLORS = {
    tiles: ['#7FB3E3', '#F0A783', '#8DCBA6', '#B6A2E0'],   // вверх, вправо, вниз, влево
    shadows: ['#5F93C4', '#D3876A', '#6CAA86', '#9583C2'],
    slot: 'rgba(120, 105, 90, 0.08)',
    error: '#E66A6A',
    hint: '#F5C04E'
  };

  function roundRectPath(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  const Renderer = {
    canvas: null,
    ctx: null,
    dpr: 1,
    w: 0,
    h: 0,
    board: null,
    layout: { cell: 40, ox: 0, oy: 0 },
    pieces: new Map(),   // idx -> piece
    flying: [],
    removableSet: new Set(),
    helpMode: false,
    hintIdx: -1,
    levelStart: 0,

    init(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      const stage = canvas.parentElement;
      const onResize = () => {
        const r = stage.getBoundingClientRect();
        this.resize(r.width, r.height);
      };
      if (global.ResizeObserver) new ResizeObserver(onResize).observe(stage);
      global.addEventListener('resize', onResize);
      global.addEventListener('orientationchange', () => setTimeout(onResize, 120));
      onResize();
    },

    resize(w, h) {
      this.dpr = Math.min(global.devicePixelRatio || 1, 3);
      this.w = Math.max(1, w);
      this.h = Math.max(1, h);
      this.canvas.width = Math.round(this.w * this.dpr);
      this.canvas.height = Math.round(this.h * this.dpr);
      this.computeLayout();
    },

    computeLayout() {
      if (!this.board) return;
      const { cols, rows } = this.board;
      const pad = Math.min(this.w, this.h) * 0.04 + 8;
      const cell = Math.floor(Math.min((this.w - pad * 2) / cols, (this.h - pad * 2) / rows, 92));
      this.layout.cell = Math.max(12, cell);
      this.layout.ox = Math.round((this.w - this.layout.cell * cols) / 2);
      this.layout.oy = Math.round((this.h - this.layout.cell * rows) / 2);
    },

    setBoard(board, t) {
      this.board = board;
      this.pieces.clear();
      this.flying = [];
      this.hintIdx = -1;
      this.helpMode = false;
      this.levelStart = t;
      for (let i = 0; i < board.grid.length; i++) {
        const d = board.grid[i];
        if (d < 0) continue;
        const c = i % board.cols, r = (i / board.cols) | 0;
        this.pieces.set(i, {
          idx: i, c, r, dir: d,
          appear: 0.05 + (c + r) * 0.035,
          shake: -1, flash: -1, blockFlash: -1
        });
      }
      this.computeLayout();
    },

    cellCenter(c, r) {
      const { cell, ox, oy } = this.layout;
      return [ox + (c + 0.5) * cell, oy + (r + 0.5) * cell];
    },

    hit(x, y) {
      if (!this.board) return -1;
      const { cell, ox, oy } = this.layout;
      const c = Math.floor((x - ox) / cell), r = Math.floor((y - oy) / cell);
      if (c < 0 || r < 0 || c >= this.board.cols || r >= this.board.rows) return -1;
      return r * this.board.cols + c;
    },

    fly(i, t) {
      const p = this.pieces.get(i);
      if (!p) return;
      this.pieces.delete(i);
      const [cx, cy] = this.cellCenter(p.c, p.r);
      const { dx, dy } = DIRS[p.dir];
      const cell = this.layout.cell;
      let dist;
      if (dx > 0) dist = this.w - cx + cell;
      else if (dx < 0) dist = cx + cell;
      else if (dy > 0) dist = this.h - cy + cell;
      else dist = cy + cell;
      p.fly = { t0: t, dur: clamp(0.3 + dist / 2400, 0.32, 0.6), dist };
      this.flying.push(p);
    },

    shake(i, blocker, t) {
      const p = this.pieces.get(i);
      if (p) { p.shake = t; p.flash = t; }
      const b = this.pieces.get(blocker);
      if (b) b.blockFlash = t;
    },

    isAnimating() { return this.flying.length > 0; },

    draw(t) {
      const ctx = this.ctx;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, this.w, this.h);
      if (!this.board) return;

      const { cell } = this.layout;
      const lt = t - this.levelStart;

      // Слоты (форма поля)
      const slotA = clamp(lt / 0.3, 0, 1);
      ctx.fillStyle = COLORS.slot;
      ctx.globalAlpha = slotA;
      const ss = cell * 0.86;
      for (let i = 0; i < this.board.mask.length; i++) {
        if (!this.board.mask[i]) continue;
        const [cx, cy] = this.cellCenter(i % this.board.cols, (i / this.board.cols) | 0);
        roundRectPath(ctx, cx - ss / 2, cy - ss / 2, ss, ss, ss * 0.26);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Стоящие стрелки
      for (const p of this.pieces.values()) this.drawStatic(ctx, p, t, lt);

      // Улетающие — поверх
      for (let k = this.flying.length - 1; k >= 0; k--) {
        const p = this.flying[k];
        const q = (t - p.fly.t0) / p.fly.dur;
        if (q >= 1) { this.flying.splice(k, 1); continue; }
        this.drawFlying(ctx, p, q);
      }
    },

    drawStatic(ctx, p, t, lt) {
      const cell = this.layout.cell;
      let [x, y] = this.cellCenter(p.c, p.r);
      const s = cell * 0.86;

      // появление
      const a = clamp((lt - p.appear) / 0.38, 0, 1);
      if (a <= 0) return;
      let scale = a < 1 ? Math.max(0, Ease.outBack(a)) : 1;
      let alpha = Math.min(1, a * 1.6);

      // тряска при ошибке — дёргается в сторону препятствия
      let flashK = 0;
      if (p.shake >= 0) {
        const q = (t - p.shake) / 0.45;
        if (q < 1) {
          const off = Math.sin(q * Math.PI * 6) * (1 - q) * (1 - q) * cell * 0.14;
          x += DIRS[p.dir].dx * off;
          y += DIRS[p.dir].dy * off;
        } else p.shake = -1;
      }
      if (p.flash >= 0) {
        const q = (t - p.flash) / 0.6;
        if (q < 1) flashK = q < 0.15 ? q / 0.15 : 1 - (q - 0.15) / 0.85;
        else p.flash = -1;
      }

      // помощь: пульс свободных стрелок
      const removable = this.removableSet.has(p.idx);
      if (this.helpMode && removable && a >= 1) {
        scale *= 1 + 0.07 * (0.5 + 0.5 * Math.sin(t * 6.5));
      }

      // кольцо-подсказка
      if (p.idx === this.hintIdx && a >= 1) {
        const k = 0.5 + 0.5 * Math.sin(t * 5);
        ctx.save();
        ctx.globalAlpha = 0.45 + 0.45 * k;
        ctx.strokeStyle = COLORS.hint;
        ctx.lineWidth = Math.max(2, cell * 0.07);
        const hs = s * (1.08 + 0.06 * k);
        roundRectPath(ctx, x - hs / 2, y - hs / 2, hs, hs, hs * 0.3);
        ctx.stroke();
        ctx.restore();
        scale *= 1 + 0.05 * k;
      }

      this.drawTile(ctx, x, y, s, p.dir, scale, scale, alpha, flashK, true);

      // красная обводка у стрелки-препятствия
      if (p.blockFlash >= 0) {
        const q = (t - p.blockFlash) / 0.7;
        if (q < 1) {
          ctx.save();
          ctx.globalAlpha = (1 - q) * 0.9;
          ctx.strokeStyle = COLORS.error;
          ctx.lineWidth = Math.max(2, cell * 0.06);
          const bs = s * (1.04 + q * 0.12);
          roundRectPath(ctx, x - bs / 2, y - bs / 2, bs, bs, bs * 0.3);
          ctx.stroke();
          ctx.restore();
        } else p.blockFlash = -1;
      }
    },

    drawFlying(ctx, p, q) {
      const cell = this.layout.cell;
      const [cx, cy] = this.cellCenter(p.c, p.r);
      const { dx, dy } = DIRS[p.dir];
      const s = cell * 0.86;
      // замах назад + ускорение вперёд
      const back = q < 0.22 ? -Math.sin((q / 0.22) * Math.PI) * cell * 0.1 : 0;
      const fwd = q < 0.12 ? 0 : Ease.inCubic((q - 0.12) / 0.88) * p.fly.dist;
      const off = back + fwd;
      const stretch = clamp((q - 0.12) * 0.6, 0, 0.35);
      const alpha = q > 0.75 ? 1 - (q - 0.75) / 0.25 : 1;
      const sx = dx !== 0 ? 1 + stretch : 1 - stretch * 0.35;
      const sy = dy !== 0 ? 1 + stretch : 1 - stretch * 0.35;

      // шлейф
      if (fwd > 0) {
        for (let k = 1; k <= 2; k++) {
          const tr = off - k * cell * 0.28 * (0.4 + q);
          this.drawTile(ctx, cx + dx * tr, cy + dy * tr, s, p.dir, sx, sy, alpha * (0.22 / k), 0, false);
        }
      }
      this.drawTile(ctx, cx + dx * off, cy + dy * off, s, p.dir, sx, sy, alpha, 0, false);
    },

    drawTile(ctx, x, y, s, dir, sx, sy, alpha, flashK, withShadow) {
      if (alpha <= 0 || sx <= 0 || sy <= 0) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(x, y);
      ctx.scale(sx, sy);
      const r = s * 0.26;
      const half = s / 2;
      const base = COLORS.tiles[dir];
      const shade = COLORS.shadows[dir];

      if (withShadow) {
        ctx.fillStyle = flashK > 0 ? mixColor(shade, '#C44E4E', flashK) : shade;
        roundRectPath(ctx, -half, -half + s * 0.06, s, s, r);
        ctx.fill();
      }
      ctx.fillStyle = flashK > 0 ? mixColor(base, COLORS.error, flashK) : base;
      roundRectPath(ctx, -half, -half, s, s, r);
      ctx.fill();

      // мягкий блик
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      roundRectPath(ctx, -half + s * 0.08, -half + s * 0.06, s * 0.84, s * 0.4, r * 0.8);
      ctx.fill();

      // стрелка
      ctx.rotate(DIRS[dir].angle);
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = Math.max(2, s * 0.115);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(0, s * 0.24);
      ctx.lineTo(0, -s * 0.22);
      ctx.moveTo(-s * 0.17, -s * 0.05);
      ctx.lineTo(0, -s * 0.23);
      ctx.lineTo(s * 0.17, -s * 0.05);
      ctx.stroke();
      ctx.restore();
    }
  };

  // ============================================================
  // UI (DOM-оверлеи)
  // ============================================================
  const HEART_SVG = '<svg viewBox="0 0 24 24" class="heart"><path fill="currentColor" d="M12 21s-7.4-4.5-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.1 0 3.6 1.1 5.3 3.1 1.7-2 3.2-3.1 5.3-3.1 3.7 0 5.8 3.9 4.3 7.3C19.4 16.5 12 21 12 21z"/></svg>';

  const UI = {
    els: {},
    toastTimer: 0,

    init(game) {
      const $ = id => document.getElementById(id);
      this.els = {
        hud: $('hud'), level: $('levelLabel'), lives: $('lives'),
        hintBtn: $('hintBtn'), muteBtn: $('muteBtn'), menuMuteBtn: $('menuMuteBtn'),
        tip: $('tip'), menu: $('menu'), menuLevel: $('menuLevel'), menuStars: $('menuStars'),
        playBtn: $('playBtn'), win: $('win'), stars: $('stars'), winText: $('winText'),
        nextBtn: $('nextBtn'), lose: $('lose'), retryBtn: $('retryBtn'),
        ad: $('ad'), adText: $('adText'), toast: $('toast')
      };
      this.els.lives.innerHTML = HEART_SVG.repeat(CONFIG.LIVES);

      const bind = (el, fn) => el.addEventListener('click', e => {
        e.preventDefault();
        AudioManager.unlock();
        AudioManager.click();
        fn();
      });
      bind(this.els.playBtn, () => game.play());
      bind(this.els.nextBtn, () => game.next());
      bind(this.els.retryBtn, () => game.retry());
      bind(this.els.hintBtn, () => game.hint());
      bind(this.els.muteBtn, () => game.toggleMute());
      bind(this.els.menuMuteBtn, () => game.toggleMute());
    },

    hideScreens() {
      [this.els.menu, this.els.win, this.els.lose].forEach(el => el.classList.add('hidden'));
    },

    showMenu() {
      this.hideScreens();
      this.els.hud.classList.add('hidden');
      this.els.tip.classList.add('hidden');
      this.els.menuLevel.textContent = Lang.t('menuLevel', { n: SaveManager.data.level });
      this.els.menuStars.textContent = String(SaveManager.totalStars());
      this.els.menu.classList.remove('hidden');
    },

    showGame(level) {
      this.hideScreens();
      this.els.hud.classList.remove('hidden');
      this.els.tip.classList.toggle('hidden', level > CONFIG.TIP_UNTIL_LEVEL);
      this.els.level.textContent = Lang.t('level', { n: level });
    },

    updateLives(errors, animateLost) {
      const hearts = this.els.lives.querySelectorAll('.heart');
      hearts.forEach((h, i) => {
        // теряем справа налево
        const lost = i >= CONFIG.LIVES - errors;
        if (lost && animateLost && !h.classList.contains('lost')) {
          h.classList.remove('pop');
          void h.getBoundingClientRect();
          h.classList.add('pop');
        }
        h.classList.toggle('lost', lost);
        if (!lost) h.classList.remove('pop');
      });
    },

    setHintEnabled(on) { this.els.hintBtn.disabled = !on; },

    setMuted(m) {
      this.els.muteBtn.classList.toggle('muted', m);
      this.els.menuMuteBtn.classList.toggle('muted', m);
    },

    showWin(stars, errors) {
      this.hideScreens();
      this.els.winText.textContent = errors === 0 ? Lang.t('winPerfect') : Lang.t('winErrors', { n: errors });
      const list = this.els.stars.querySelectorAll('.star');
      list.forEach(s => s.classList.remove('show', 'on'));
      this.els.win.classList.remove('hidden');
      list.forEach((s, i) => {
        if (i < stars) s.classList.add('on');
        s.style.animationDelay = (0.25 + i * 0.18) + 's';
        void s.getBoundingClientRect();
        s.classList.add('show');
      });
    },

    showLose() {
      this.hideScreens();
      this.els.lose.classList.remove('hidden');
    },

    showAd(text) { this.els.adText.textContent = text; this.els.ad.classList.remove('hidden'); },
    hideAd() { this.els.ad.classList.add('hidden'); },

    toast(text) {
      const el = this.els.toast;
      el.textContent = text;
      el.classList.add('show');
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
    }
  };

  // ============================================================
  // Game — оркестратор
  // ============================================================
  const Game = {
    state: 'menu',   // menu | playing | won | lost
    level: 1,
    board: null,
    errors: 0,
    sessionWins: 0,
    timer: 0,

    init() {
      SaveManager.load();
      Lang.detect();
      Lang.apply(document);
      AudioManager.setMuted(SaveManager.data.muted);

      Renderer.init(document.getElementById('board'));
      UI.init(this);
      UI.setMuted(SaveManager.data.muted);
      this.bindInput();
      this.bindSystem();
      UI.showMenu();

      const loop = (ms) => {
        Renderer.draw(ms / 1000);
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
      // Для Яндекс Игр: здесь вызвать ysdk.features.LoadingAPI.ready()
    },

    bindInput() {
      const canvas = Renderer.canvas;
      canvas.addEventListener('pointerdown', e => {
        e.preventDefault();
        const rect = canvas.getBoundingClientRect();
        this.onTap(e.clientX - rect.left, e.clientY - rect.top);
      });
    },

    bindSystem() {
      const prevent = e => e.preventDefault();
      document.addEventListener('contextmenu', prevent);
      document.addEventListener('selectstart', prevent);
      document.addEventListener('dragstart', prevent);
      document.addEventListener('gesturestart', prevent);   // iOS pinch
      document.addEventListener('dblclick', prevent);
      document.addEventListener('touchmove', e => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
      document.addEventListener('pointerdown', () => AudioManager.unlock(), { once: true });
      document.addEventListener('visibilitychange', () => AudioManager.setHidden(document.hidden));
    },

    play() { this.startLevel(SaveManager.data.level); },

    startLevel(n) {
      clearTimeout(this.timer);
      this.level = n;
      this.errors = 0;
      this.state = 'playing';
      this.board = new Board(LevelGenerator.generate(n));
      UI.showGame(n);   // сначала показываем HUD/тип, чтобы размер stage был финальным
      const r = Renderer.canvas.parentElement.getBoundingClientRect();
      Renderer.resize(r.width, r.height);
      Renderer.setBoard(this.board, nowSec());
      this.refreshRemovable();
      UI.updateLives(0, false);
      UI.setHintEnabled(true);
    },

    refreshRemovable() {
      Renderer.removableSet = new Set(this.board.removable());
    },

    onTap(x, y) {
      if (this.state !== 'playing' || AdsManager.busy) return;
      AudioManager.unlock();
      const i = Renderer.hit(x, y);
      if (i < 0 || this.board.grid[i] < 0) return;

      const t = nowSec();
      const blocker = this.board.firstBlocker(i);
      if (blocker < 0) {
        this.board.remove(i);
        Renderer.fly(i, t);
        AudioManager.whoosh();
        if (Renderer.hintIdx === i) Renderer.hintIdx = -1;
        this.refreshRemovable();
        if (this.board.remaining === 0) this.win();
      } else {
        this.errors++;
        Renderer.shake(i, blocker, t);
        AudioManager.error();
        if (navigator.vibrate) { try { navigator.vibrate(35); } catch (e) { /* ignore */ } }
        UI.updateLives(this.errors, true);
        if (this.errors >= CONFIG.LIVES) {
          this.lose();
        } else if (this.errors >= CONFIG.HELP_PULSE_AFTER_ERRORS && !Renderer.helpMode) {
          Renderer.helpMode = true;
          UI.toast(Lang.t('lastLife'));
        }
      }
    },

    win() {
      this.state = 'won';
      UI.setHintEnabled(false);
      const stars = clamp(CONFIG.LIVES - this.errors, 1, 3);
      SaveManager.completeLevel(this.level, stars);
      this.sessionWins++;
      this.timer = setTimeout(() => {
        AudioManager.win();
        UI.showWin(stars, this.errors);
      }, 600);
    },

    lose() {
      this.state = 'lost';
      UI.setHintEnabled(false);
      this.timer = setTimeout(() => {
        AudioManager.lose();
        UI.showLose();
      }, 650);
    },

    next() {
      const go = () => this.startLevel(this.level + 1);
      if (this.sessionWins > 0 && this.sessionWins % CONFIG.INTERSTITIAL_EVERY === 0) {
        AdsManager.showInterstitial(go);
      } else go();
    },

    retry() { this.startLevel(this.level); },

    hint() {
      if (this.state !== 'playing' || AdsManager.busy) return;
      if (Renderer.hintIdx >= 0) { UI.toast(Lang.t('hintActive')); return; }
      AdsManager.showRewarded(() => {
        if (this.state !== 'playing') return;
        const list = this.board.removable();
        if (!list.length) return;
        Renderer.hintIdx = list[Math.floor(Math.random() * list.length)];
      });
    },

    toggleMute() {
      const m = !SaveManager.data.muted;
      SaveManager.setMuted(m);
      AudioManager.setMuted(m);
      UI.setMuted(m);
    }
  };

  // ============================================================
  // Старт / экспорт
  // ============================================================
  if (typeof module !== 'undefined' && module.exports) {
    // Node: для тестов генератора
    module.exports = { LevelGenerator, Board, CONFIG, mulberry32, seedFromLevel };
  } else {
    global.ArrowsGame = { Game, LevelGenerator, Board, SaveManager, AdsManager, AudioManager, Renderer, UI, CONFIG };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => Game.init());
    else Game.init();
  }

})(typeof window !== 'undefined' ? window : globalThis);
