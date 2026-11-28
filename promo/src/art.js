/*
 * promo/src/art.js — иконки и обложки «Логика стрелок» / Arrow Logic.
 *
 * Выполняется внутри страницы самой игры (её подключает promo/render.js):
 * плитки рисует функция игры ArrowsGame.Renderer.drawTile, поля берутся из
 * ArrowsGame.LevelGenerator — поэтому всё выглядит и устроено как в игре,
 * а показанные состояния полей достижимы в настоящей игре (стрелки убираются
 * строго по порядку решения уровня).
 * Шрифт — локальный системный (Inter, если установлен), внешних загрузок нет.
 */
(function () {
  'use strict';
  const G = window.ArrowsGame;
  const R = G.Renderer;
  const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];   // вверх, вправо, вниз, влево — как в игре
  const COL = {
    tiles: ['#7FB3E3', '#F0A783', '#8DCBA6', '#B6A2E0'],
    shadows: ['#5F93C4', '#D3876A', '#6CAA86', '#9583C2'],
    ink: '#3B3632', inkSoft: '#8C847B', card: '#FFFDFA',
    accent: '#F0A783', accentDark: '#DE8C66', star: '#F5C04E', heart: '#EE7B7B'
  };
  const FONT = '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';

  // Тексты обложек. Название — точно как в игре/консолях: «Логика стрелок» / «Arrow Logic».
  // Хук — не больше одного на картинку: A — вопрос-вызов, B — «1000+ уровней».
  const TEXT = {
    ru: { title: ['Логика', 'стрелок'], A: 'Сможешь очистить поле?', B: '1000+ уровней' },
    en: { title: ['Arrow', 'Logic'], A: 'Can you clear the board?', B: '1000+ levels' }
  };

  // ---------------------------------------------------------------- утилиты
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function rgba(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }
  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
  }
  // Детерминированный «случай» для декора (картинки одинаковые при каждом рендере)
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  // ---------------------------------------------------------------- поля из игры
  // Состояние реального уровня n, когда осталось keep стрелок (убраны по порядку решения).
  function levelState(n, keep) {
    const d = G.LevelGenerator.generate(n);
    const b = new G.Board(d);
    const cut = Math.max(0, d.solution.length - keep);
    for (let k = 0; k < cut; k++) b.remove(d.solution[k]);
    return { d, b, rest: d.solution.slice(cut) };   // rest[0] — следующая по решению стрелка
  }

  // Геометрия поля, вписанного в прямоугольник (как computeLayout в игре)
  function layout(b, box) {
    const cell = Math.min(box.w / b.cols, box.h / b.rows);
    const ox = box.x + (box.w - cell * b.cols) / 2;
    const oy = box.y + (box.h - cell * b.rows) / 2;
    return {
      cell, ox, oy, w: cell * b.cols, h: cell * b.rows,
      center(i) { return [ox + ((i % b.cols) + 0.5) * cell, oy + (((i / b.cols) | 0) + 0.5) * cell]; }
    };
  }

  // Плитка как в игре + мягкая тень под ней (для объёма на обложке)
  function tile(ctx, x, y, s, dir, opt = {}) {
    const sx = opt.sx || 1, sy = opt.sy || 1, alpha = opt.alpha == null ? 1 : opt.alpha;
    if (opt.drop !== false && alpha > 0.5) {
      ctx.save();
      ctx.shadowColor = opt.dropColor || 'rgba(70, 45, 25, 0.22)';
      ctx.shadowBlur = s * 0.22;
      ctx.shadowOffsetY = s * 0.12;
      ctx.fillStyle = COL.shadows[dir];
      ctx.translate(x, y); ctx.scale(sx, sy);
      rr(ctx, -s / 2, -s / 2 + s * 0.06, s, s, s * 0.26);
      ctx.fill();
      ctx.restore();
    }
    R.drawTile(ctx, x, y, s, dir, sx, sy, alpha, 0, true);
  }

  function slots(ctx, b, L, color) {
    const ss = L.cell * 0.86;
    ctx.fillStyle = color;
    for (let i = 0; i < b.mask.length; i++) {
      if (!b.mask[i]) continue;
      const [cx, cy] = L.center(i);
      rr(ctx, cx - ss / 2, cy - ss / 2, ss, ss, ss * 0.26);
      ctx.fill();
    }
  }

  function tiles(ctx, b, L, skip, opt) {
    const s = L.cell * 0.86;
    for (let i = 0; i < b.grid.length; i++) {
      if (b.grid[i] < 0 || (skip && skip.has(i))) continue;
      const [cx, cy] = L.center(i);
      tile(ctx, cx, cy, s, b.grid[i], opt);
    }
  }

  // Стрелка в полёте: след-шлейф от клетки + полупрозрачные копии, как drawFlying в игре
  function flyer(ctx, x0, y0, dir, dist, s, opt = {}) {
    const [dx, dy] = DIRS[dir];
    const x = x0 + dx * dist, y = y0 + dy * dist;
    const color = COL.tiles[dir];
    const tail = opt.tail == null ? dist : opt.tail;
    const sxs = x - dx * tail, sys = y - dy * tail;
    // шлейф
    const g = ctx.createLinearGradient(sxs, sys, x, y);
    g.addColorStop(0, rgba(color, 0));
    g.addColorStop(0.65, rgba(color, (opt.streak || 0.5) * 0.55));
    g.addColorStop(1, rgba(color, opt.streak || 0.5));
    ctx.save();
    ctx.strokeStyle = g;
    ctx.lineCap = 'round';
    ctx.lineWidth = s * 0.66;
    ctx.beginPath(); ctx.moveTo(sxs, sys); ctx.lineTo(x - dx * s * 0.2, y - dy * s * 0.2); ctx.stroke();
    ctx.restore();
    const stretch = opt.stretch == null ? 0.16 : opt.stretch;
    const sx = dx !== 0 ? 1 + stretch : 1 - stretch * 0.35;
    const sy = dy !== 0 ? 1 + stretch : 1 - stretch * 0.35;
    for (let k = 2; k >= 1; k--) {
      R.drawTile(ctx, x - dx * k * s * 0.4, y - dy * k * s * 0.4, s, dir, sx, sy, 0.26 / k, 0, false);
    }
    tile(ctx, x, y, s, dir, { sx, sy, dropColor: opt.dropColor });
    return [x, y];
  }

  // Кольцо подсказки (как в игре: жёлтое скруглённое кольцо) + свечение
  function hintRing(ctx, x, y, s) {
    ctx.save();
    ctx.strokeStyle = COL.star;
    ctx.shadowColor = rgba(COL.star, 0.9);
    ctx.shadowBlur = s * 0.35;
    ctx.lineWidth = Math.max(2, s * 0.085);
    const hs = s * 1.2;
    rr(ctx, x - hs / 2, y - hs / 2, hs, hs, hs * 0.3);
    ctx.stroke();
    ctx.restore();
  }

  // ---------------------------------------------------------------- текст
  // Подбирает размер шрифта, чтобы строки влезли в ширину и высоту
  function fitFont(ctx, lines, weight, maxW, maxH, lh, maxPx) {
    let px = maxPx;
    for (; px > 8; px -= 1) {
      ctx.font = `${weight} ${px}px ${FONT}`;
      const w = Math.max(...lines.map(l => ctx.measureText(l).width));
      if (w <= maxW && px * lh * lines.length <= maxH) break;
    }
    return px;
  }

  function title(ctx, lines, box, opt) {
    const lh = 1.02;
    const px = fitFont(ctx, lines, 900, box.w, box.h, lh, opt.maxPx || 400);
    ctx.font = `900 ${px}px ${FONT}`;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = opt.align || 'left';
    const total = px * lh * lines.length;
    let y = box.y + (box.h - total) / 2 + px * 0.86;
    const x = opt.align === 'center' ? box.x + box.w / 2 : box.x;
    lines.forEach(line => {
      ctx.save();
      if (opt.shadow) {
        ctx.shadowColor = opt.shadow;
        ctx.shadowBlur = px * 0.12;
        ctx.shadowOffsetY = px * 0.06;
      }
      ctx.fillStyle = opt.color;
      ctx.fillText(line, x, y);
      ctx.restore();
      y += px * lh;
    });
    return { px, bottom: box.y + (box.h + total) / 2 };
  }

  // Плашка с хуком (не похожа на кнопку: плоская, без «нажимаемой» тени)
  function label(ctx, text, x, y, maxW, px, opt) {
    ctx.font = `800 ${px}px ${FONT}`;
    while (ctx.measureText(text).width > maxW - px * 1.4 && px > 8) { px -= 1; ctx.font = `800 ${px}px ${FONT}`; }
    const tw = ctx.measureText(text).width;
    const w = tw + px * 1.3, h = px * 1.85;
    const left = opt.align === 'center' ? x - w / 2 : x;
    ctx.save();
    if (opt.shadow) { ctx.shadowColor = opt.shadow; ctx.shadowBlur = px * 0.6; ctx.shadowOffsetY = px * 0.18; }
    ctx.fillStyle = opt.bg;
    rr(ctx, left, y, w, h, h * 0.32);
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = opt.color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, left + px * 0.65, y + h / 2 + px * 0.04);
    return { w, h, left };
  }

  // Мини-логотип из меню игры: три плитки (вверх, вправо, вниз)
  function logo(ctx, x, y, s, gap) {
    [0, 1, 2].forEach((dir, k) => tile(ctx, x + s / 2 + k * (s + gap), y + s / 2, s, dir));
  }

  // ---------------------------------------------------------------- фоны
  function bgLight(ctx, w, h, seed) {
    const g = ctx.createLinearGradient(0, 0, w * 0.3, h);
    g.addColorStop(0, '#FFF9F1');
    g.addColorStop(1, '#F4E4D4');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    decor(ctx, w, h, seed, 0.07);
  }
  function bgCool(ctx, w, h, seed) {
    const g = ctx.createLinearGradient(0, 0, w * 0.4, h);
    g.addColorStop(0, '#EAF3FC');
    g.addColorStop(1, '#B3CDEB');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    const rg = ctx.createRadialGradient(w * 0.72, h * 0.42, 0, w * 0.72, h * 0.42, Math.max(w, h) * 0.55);
    rg.addColorStop(0, 'rgba(255, 255, 255, 0.7)');
    rg.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = rg; ctx.fillRect(0, 0, w, h);
    decor(ctx, w, h, seed, 0.28, '#FFFFFF');
  }
  function bgVivid(ctx, w, h, seed) {
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#F7B48C');
    g.addColorStop(0.55, '#EE8F68');
    g.addColorStop(1, '#E2765A');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    const rg = ctx.createRadialGradient(w * 0.7, h * 0.45, 0, w * 0.7, h * 0.45, Math.max(w, h) * 0.6);
    rg.addColorStop(0, 'rgba(255, 236, 200, 0.45)');
    rg.addColorStop(1, 'rgba(255, 236, 200, 0)');
    ctx.fillStyle = rg; ctx.fillRect(0, 0, w, h);
    decor(ctx, w, h, seed, 0.11, '#FFFFFF');
  }
  // Редкие крупные полупрозрачные плитки на фоне — глубина без шума
  function decor(ctx, w, h, seed, alpha, color) {
    const r = rng(seed);
    const m = Math.min(w, h);
    for (let k = 0; k < 7; k++) {
      const s = m * (0.12 + r() * 0.14);
      const x = r() * w, y = r() * h;
      ctx.save();
      ctx.globalAlpha = alpha * (0.5 + r() * 0.5);
      ctx.translate(x, y); ctx.rotate((r() - 0.5) * 0.5);
      ctx.fillStyle = color || COL.tiles[(r() * 4) | 0];
      rr(ctx, -s / 2, -s / 2, s, s, s * 0.26);
      ctx.fill();
      ctx.restore();
    }
  }

  // ---------------------------------------------------------------- сцены поля
  // A: «поле почти очищено, одна стрелка вылетает» — шлейф по её свободному пути и свечение.
  // Под вылет резервируется место за краем поля, чтобы «герой» не упирался в рамку картинки.
  function sceneLastArrow(ctx, box, cfg) {
    const st = levelState(cfg.level, cfg.keep);
    const b = st.b;
    const go = st.rest[0];                       // её можно убрать прямо сейчас (порядок решения)
    const dir = b.grid[go];
    const [dx, dy] = DIRS[dir];
    const reserve = cfg.reserve == null ? 1.6 : cfg.reserve;
    const ec = dx !== 0 ? reserve : 0, er = dy !== 0 ? reserve : 0;
    const P = 0.32;                              // отступ белой карточки вокруг поля, в клетках
    const cell = Math.min(box.w / (b.cols + ec + 2 * P), box.h / (b.rows + er + 2 * P));
    const ox = box.x + (box.w - cell * (b.cols + ec)) / 2 + (dx < 0 ? ec * cell : 0);
    const oy = box.y + (box.h - cell * (b.rows + er)) / 2 + (dy < 0 ? er * cell : 0);
    const L = { cell, ox, oy, w: cell * b.cols, h: cell * b.rows,
      center(i) { return [ox + ((i % b.cols) + 0.5) * cell, oy + (((i / b.cols) | 0) + 0.5) * cell]; } };
    const s = cell * 0.86;
    const pad = cell * P;
    ctx.save();
    ctx.shadowColor = 'rgba(40, 75, 120, 0.28)';
    ctx.shadowBlur = cell * 0.8;
    ctx.shadowOffsetY = cell * 0.22;
    ctx.fillStyle = COL.card;
    rr(ctx, ox - pad, oy - pad, L.w + pad * 2, L.h + pad * 2, cell * 0.5);
    ctx.fill();
    ctx.restore();
    slots(ctx, b, L, 'rgba(120, 105, 90, 0.09)');
    tiles(ctx, b, L, new Set([go]));
    const [x0, y0] = L.center(go);
    const c = go % b.cols, r = (go / b.cols) | 0;
    const path = dx > 0 ? b.cols - 1 - c : dx < 0 ? c : dy > 0 ? b.rows - 1 - r : r;
    const dist = cell * (path + (cfg.out == null ? 1.45 : cfg.out));   // «герой» целиком за карточкой
    const x = x0 + dx * dist, y = y0 + dy * dist;
    const glow = ctx.createRadialGradient(x, y, 0, x, y, s * 1.7);
    glow.addColorStop(0, rgba(COL.star, 0.65));
    glow.addColorStop(1, rgba(COL.star, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(x - s * 1.8, y - s * 1.8, s * 3.6, s * 3.6);
    flyer(ctx, x0, y0, dir, dist, s, { streak: 0.9, tail: dist + s * 0.15 });
    return L;
  }

  // B: «каскад» — плотное фигурное поле на карточке; свободные стрелки «вверх» уходят залпом,
  // на разной высоте (одни уже над полем, другие ещё летят по своему пустому столбцу).
  // Над карточкой резервируется место под полёт; при crop низ поля уходит за край кадра.
  function sceneCascade(ctx, box, cfg) {
    const st = levelState(cfg.level, cfg.keep);
    const b = st.b;
    const P = 0.38, reserve = cfg.reserve == null ? 2.1 : cfg.reserve, crop = cfg.crop || 0;
    const visRows = b.rows * (1 - crop);
    const stackRows = reserve + P + visRows + (crop ? 0 : P);
    const cell = Math.min(box.w / (b.cols + 2 * P), box.h / stackRows);
    const ox = box.x + (box.w - cell * b.cols) / 2;
    const top = crop ? box.y + box.h - stackRows * cell : box.y + (box.h - stackRows * cell) / 2;
    const oy = top + (reserve + P) * cell;
    const L = { cell, ox, oy, w: cell * b.cols, h: cell * b.rows,
      center(i) { return [ox + ((i % b.cols) + 0.5) * cell, oy + (((i / b.cols) | 0) + 0.5) * cell]; } };
    const pad = cell * P;
    ctx.save();
    ctx.shadowColor = 'rgba(120, 50, 20, 0.35)';
    ctx.shadowBlur = cell * 1.1;
    ctx.shadowOffsetY = cell * 0.3;
    ctx.fillStyle = COL.card;
    rr(ctx, ox - pad, oy - pad, L.w + pad * 2, L.h + pad * 2, cell * 0.6);
    ctx.fill();
    ctx.restore();
    slots(ctx, b, L, 'rgba(120, 105, 90, 0.09)');
    // свободные сейчас стрелки «вверх» в разных столбцах
    const cand = b.removable().filter(i => b.grid[i] === 0).sort((p, q) => (p % b.cols) - (q % b.cols));
    const pick = [];
    for (const i of cand) if (!pick.some(j => Math.abs((j % b.cols) - (i % b.cols)) < 2)) pick.push(i);
    const fly = pick.slice(0, cfg.count || 4);
    tiles(ctx, b, L, new Set(fly));
    const s = cell * 0.86;
    const over = cfg.over || [1.25, -0.9, 0.55, -2.2, 1.5, -0.2];
    fly.forEach((i, k) => {
      const [x0, y0] = L.center(i);
      const r = (i / b.cols) | 0;
      const dist = Math.max(cell * 0.7, cell * (r + 0.5 + over[k % over.length]));
      // мягкое белое свечение, чтобы улетевшие стрелки отделялись от тёплого фона
      const gx = x0, gy = y0 - dist;
      const glow = ctx.createRadialGradient(gx, gy, 0, gx, gy, s * 1.3);
      glow.addColorStop(0, 'rgba(255, 252, 240, 0.55)');
      glow.addColorStop(1, 'rgba(255, 252, 240, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(gx - s * 1.4, gy - s * 1.4, s * 2.8, s * 2.8);
      flyer(ctx, x0, y0, 0, dist, s, { streak: 0.9, tail: dist + s * 0.1, dropColor: 'rgba(110, 45, 20, 0.3)' });
    });
    return L;
  }

  // ---------------------------------------------------------------- обложка
  // Раскладка зависит от пропорций: широкая — текст слева, поле справа;
  // вертикальная — название сверху, поле ниже; квадрат — название сверху, поле снизу.
  function cover(ctx, w, h, variant, lang, over) {
    const T = TEXT[lang] || TEXT.en;
    const ar = w / h;
    const m = Math.min(w, h);
    const safe = Math.round(m * 0.075);           // важное — не у краёв (сверху/снизу)
    const safeX = Math.round(Math.max(safe, w * 0.055));   // и по бокам — с учётом ширины
    const vivid = variant === 'B';
    (vivid ? bgVivid : bgCool)(ctx, w, h, vivid ? 7 : 3);
    const titleColor = vivid ? '#FFFFFF' : COL.ink;
    const titleShadow = vivid ? 'rgba(120, 45, 15, 0.45)' : 'rgba(255, 255, 255, 0.85)';
    const hookOpt = vivid
      ? { bg: '#FFFDFA', color: COL.ink, shadow: 'rgba(110, 40, 10, 0.3)' }
      : { bg: COL.ink, color: '#FFFFFF', shadow: 'rgba(60, 40, 20, 0.25)' };
    const hook = T[variant];

    // сцены: реальные уровни игры, подобранные по виду (см. render.js --find)
    const sceneA = Object.assign({ level: 13, keep: 7 }, over && over.sceneA);
    const sceneAv = Object.assign({ level: 18, keep: 6 }, over && (over.sceneAv || over.sceneA));
    const sceneB = Object.assign({ level: 174, keep: 75, count: 6 }, over && over.sceneB);

    if (ar >= 1.25) {
      // широкая: текст слева, поле справа
      const textW = (w - safeX * 2) * (ar > 2.2 ? 0.42 : 0.47);
      const gap = m * 0.06;
      const boardBox = { x: safeX + textW + gap, y: safe * 0.7, w: w - safeX * 2 - textW - gap, h: h - safe * 1.4 };
      if (vivid) sceneCascade(ctx, { x: boardBox.x, y: boardBox.y, w: boardBox.w, h: h - boardBox.y }, { ...sceneB, crop: 0.3 });
      else sceneLastArrow(ctx, boardBox, sceneA);
      const hookPx = Math.round(m * (ar > 2.2 ? 0.075 : 0.062));
      const titleBox = { x: safeX, y: safe, w: textW, h: h - safe * 2 - hookPx * 2.6 };
      const t = title(ctx, T.title, titleBox, { color: titleColor, shadow: titleShadow, maxPx: m * 0.3 });
      label(ctx, hook, safeX, Math.min(t.bottom + hookPx * 0.7, h - safe - hookPx * 1.85), textW, hookPx, hookOpt);
    } else {
      // вертикальная и квадрат: название сверху по центру, поле ниже
      const portrait = ar < 0.85;
      const titleH = h * (portrait ? 0.24 : 0.2);
      const t = title(ctx, T.title, { x: safe, y: safe, w: w - safe * 2, h: titleH }, { color: titleColor, shadow: titleShadow, align: 'center', maxPx: m * 0.2 });
      const hookPx = Math.round(m * (portrait ? 0.058 : 0.05));
      const hk = label(ctx, hook, w / 2, t.bottom + m * 0.03, w - safe * 2, hookPx, { ...hookOpt, align: 'center' });
      const top = t.bottom + m * 0.03 + hk.h + m * 0.05;
      const boardBox = { x: safe, y: top, w: w - safe * 2, h: h - top - safe * 1.3 };
      if (vivid) sceneCascade(ctx, { x: boardBox.x, y: boardBox.y, w: boardBox.w, h: h - boardBox.y }, { ...sceneB, crop: portrait ? 0.22 : 0.32 });
      else sceneLastArrow(ctx, boardBox, portrait ? sceneAv : sceneA);
    }
  }

  // ---------------------------------------------------------------- иконка
  // Одна идея: стрелка вылетает с поля. Синяя плитка «вверх» с шлейфом на тёплом фоне.
  // maskable: всё важное внутри центрального круга 80% (радиус 0.4 размера).
  // Чистый шлейф для иконки: светлые «копии» плитки, без серой грязи на тёплом фоне
  function whiteTrail(ctx, x, y, s, dir, n, step) {
    const [dx, dy] = DIRS[dir];
    for (let k = n; k >= 1; k--) {
      const ks = s * (1 - k * 0.1);
      ctx.save();
      ctx.globalAlpha = 0.34 / k;
      ctx.fillStyle = '#FFF6EA';
      rr(ctx, x - dx * k * step - ks / 2, y - dy * k * step - ks / 2, ks, ks, ks * 0.26);
      ctx.fill();
      ctx.restore();
    }
  }

  function iconBg(ctx, S) {
    const g = ctx.createLinearGradient(0, 0, S, S);
    g.addColorStop(0, '#F9BE95');
    g.addColorStop(1, '#E5714F');
    ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
    const glow = ctx.createRadialGradient(S * 0.5, S * 0.4, 0, S * 0.5, S * 0.4, S * 0.62);
    glow.addColorStop(0, 'rgba(255, 242, 220, 0.6)');
    glow.addColorStop(1, 'rgba(255, 242, 220, 0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, S, S);
  }

  // design 1 — одна плитка со шлейфом; design 2 — плитка вылетает из ряда поля
  function icon(ctx, size, maskable, design) {
    const S = size;
    iconBg(ctx, S);
    const k = maskable ? 0.76 : 1;                 // maskable: всё внутри центрального круга 80%
    const c = S / 2;
    if ((design || 2) === 1) {
      const s = S * 0.44 * k;
      const y = c - S * 0.06 * k;
      whiteTrail(ctx, c, y, s, 0, 3, s * 0.3);
      tile(ctx, c, y, s, 0, { dropColor: 'rgba(110, 40, 15, 0.35)' });
      return;
    }
    // ряд поля внизу: зелёная плитка, пустая клетка (откуда вылетела синяя), сиреневая
    const ts = S * 0.2 * k, gap = S * 0.035 * k;
    const rowY = c + S * 0.255 * k;
    const xs = [c - ts - gap, c, c + ts + gap];
    ctx.fillStyle = 'rgba(120, 50, 25, 0.16)';
    rr(ctx, xs[1] - ts / 2, rowY - ts / 2, ts, ts, ts * 0.26); ctx.fill();
    tile(ctx, xs[0], rowY, ts, 2, { dropColor: 'rgba(110, 40, 15, 0.3)' });
    tile(ctx, xs[2], rowY, ts, 3, { dropColor: 'rgba(110, 40, 15, 0.3)' });
    // синяя «вверх» уже в полёте
    const s = S * 0.36 * k;
    const y = c - S * 0.13 * k;
    whiteTrail(ctx, c, y, s, 0, 2, s * 0.36);
    tile(ctx, c, y, s, 0, { dropColor: 'rgba(110, 40, 15, 0.35)' });
  }

  window.PromoArt = { cover, icon, levelState, layout, TEXT };
})();
