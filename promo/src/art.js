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
    tiles: ['#3E8BFF', '#FF8A2A', '#25C96A', '#A25BFF'],     // = Renderer COLORS в игре
    shadows: ['#1D57CF', '#D2600B', '#12964B', '#6E2FD4'],
    plate: 'rgba(14, 6, 52, 0.38)', slot: 'rgba(255, 255, 255, 0.07)',
    ink: '#3B3632', inkSoft: '#8C847B', card: '#FFFDFA',
    accent: '#F0A783', accentDark: '#DE8C66', star: '#F5C04E', heart: '#EE7B7B'
  };
  const FONT = '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';

  // Тексты обложек. Название — точно как в игре/консолях: «Логика стрелок» / «Arrow Logic».
  // Хук — не больше одного на картинку: A — вопрос-вызов, B — «Как далеко ты пройдёшь?» (режим забега).
  const TEXT = {
    ru: { title: ['Логика', 'стрелок'], A: 'Сможешь очистить поле?', B: 'Как далеко ты пройдёшь?' },
    en: { title: ['Arrow', 'Logic'], A: 'Can you clear the board?', B: 'How far can you go?' }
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
      ctx.shadowColor = opt.dropColor || 'rgba(8, 0, 40, 0.35)';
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
  // Фон игры (style.css --bg): сине-фиолетовый градиент + искры (Renderer.drawSparkles)
  function bgGame(ctx, w, h, seed, pal) {
    const g = ctx.createLinearGradient(w * 0.42, 0, w * 0.58, h);
    g.addColorStop(0, pal[0]); g.addColorStop(0.45, pal[1]); g.addColorStop(1, pal[2]);
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    const m = Math.max(w, h);
    const rad = (x, y, r, c, a) => {
      const rg = ctx.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, rgba(c, a)); rg.addColorStop(1, rgba(c, 0));
      ctx.fillStyle = rg; ctx.fillRect(0, 0, w, h);
    };
    rad(w * 0.5, 0, m * 0.65, pal[3], 0.85);
    rad(w, h, m * 0.6, pal[4], 0.8);
    sparkles(ctx, w, h, seed);
  }
  function sparkles(ctx, w, h, seed) {
    const r = rng(seed * 31 + 5), m = Math.min(w, h), n = Math.round(w * h / (m * m) * 26);
    ctx.save();
    ctx.fillStyle = '#FFFFFF';
    for (let k = 0; k < n; k++) {
      const x = r() * w, y = r() * h, big = r() < 0.25, rs = m * (0.0025 + r() * 0.003);
      ctx.globalAlpha = 0.18 + r() * 0.5;
      if (big) {
        const rr2 = rs * 3.2;
        ctx.fillRect(x - rr2, y - rs * 0.3, rr2 * 2, rs * 0.6);
        ctx.fillRect(x - rs * 0.3, y - rr2, rs * 0.6, rr2 * 2);
      }
      ctx.beginPath(); ctx.arc(x, y, rs, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }
  const PAL_A = ['#4A35D6', '#3A24B0', '#241473', '#6A55FF', '#8A3BE0'];   // как в игре
  const PAL_B = ['#7A2BD0', '#4E1A9C', '#1E0A4A', '#B04DFF', '#FF5FA8'];   // тот же стиль, теплее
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
    ctx.fillStyle = COL.plate;
    rr(ctx, ox - pad, oy - pad, L.w + pad * 2, L.h + pad * 2, cell * 0.5);
    ctx.fill();
    ctx.restore();
    slots(ctx, b, L, COL.slot);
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
    ctx.fillStyle = COL.plate;
    rr(ctx, ox - pad, oy - pad, L.w + pad * 2, L.h + pad * 2, cell * 0.6);
    ctx.fill();
    ctx.restore();
    slots(ctx, b, L, COL.slot);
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
      flyer(ctx, x0, y0, 0, dist, s, { streak: 0.9, tail: dist + s * 0.1 });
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
    bgGame(ctx, w, h, vivid ? 7 : 3, vivid ? PAL_B : PAL_A);
    const titleColor = '#FFFFFF';
    const titleShadow = 'rgba(10, 0, 50, 0.5)';
    const hookOpt = vivid
      ? { bg: '#FF8A2A', color: '#FFFFFF', shadow: 'rgba(20, 0, 50, 0.4)' }
      : { bg: '#FFFFFF', color: '#2A1A7A', shadow: 'rgba(10, 0, 50, 0.4)' };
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
      const hookPx = Math.round(m * (portrait ? 0.058 : 0.05));
      const head = (c, y0) => {
        const t = title(c, T.title, { x: safe, y: y0, w: w - safe * 2, h: titleH }, { color: titleColor, shadow: titleShadow, align: 'center', maxPx: m * 0.2 });
        const hk = label(c, hook, w / 2, t.bottom + m * 0.03, w - safe * 2, hookPx, { ...hookOpt, align: 'center' });
        return t.bottom + m * 0.03 + hk.h + m * 0.05;
      };
      // 9:16 и выше: поле упирается в ширину, остаётся лишняя высота.
      // A — делим её поровну: над названием, между надписью и полем, под полем.
      // B — сначала показываем больше строк каскада (низ по-прежнему обрезан краем кадра),
      //     остаток — поровну над названием и между надписью и каскадом
      let y0 = safe, gapB = 0, crop = portrait ? 0.22 : 0.32;
      if (ar < 0.62) {
        const tmp = document.createElement('canvas'); tmp.width = w; tmp.height = h;
        const top0 = head(tmp.getContext('2d'), safe);
        const bw = w - safe * 2;
        if (!vivid) {
          const sc = sceneAv, st = levelState(sc.level, sc.keep), b = st.b;
          const [dx, dy] = DIRS[b.grid[st.rest[0]]], res = sc.reserve == null ? 1.6 : sc.reserve;
          const ec = dx ? res : 0, er = dy ? res : 0;
          const bh = h - top0 - safe * 1.3;
          const cell = Math.min(bw / (b.cols + ec + 0.64), bh / (b.rows + er + 0.64));
          const extra = Math.max(0, bh - cell * (b.rows + er + 0.64));
          y0 = safe + extra * 0.36; gapB = extra * 0.3;
        } else {
          const b = levelState(sceneB.level, sceneB.keep).b;
          const cell = bw / (b.cols + 0.76);
          const vis = (h - top0) / cell - 2.1 - 0.38;
          crop = clamp(1 - vis / b.rows, 0.1, crop);
          const extra = Math.max(0, (h - top0) - cell * (2.1 + 0.38 + b.rows * (1 - crop)));
          y0 = safe + extra * 0.5;
        }
      }
      const top = head(ctx, y0) + gapB;
      const boardBox = { x: safe, y: top, w: w - safe * 2, h: h - top - safe * 1.3 - (y0 - safe) };
      if (vivid) sceneCascade(ctx, { x: boardBox.x, y: boardBox.y, w: boardBox.w, h: h - boardBox.y }, { ...sceneB, crop });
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

  // Основная иконка — концепт 1 «Прорыв» (см. CONCEPTS ниже). maskable: плитка целиком
  // в центральном круге 80% (радиус 0.4 S), фон и хвост — на весь квадрат.
  // design: 'pastel' — прежняя пастельная иконка (архив, promo/icons/concepts/archive-pastel-512.png).
  function icon(ctx, size, maskable, design) {
    if (design === 'pastel' || design === 1 || design === 2) return iconPastel(ctx, size, maskable, design === 1 ? 1 : 2);
    if (maskable) CONCEPTS[1](ctx, size, { s: 0.5, x: 0.5, y: 0.5 });
    else CONCEPTS[1](ctx, size);
  }
  // прежняя пастельная: design 1 — одна плитка со шлейфом; design 2 — плитка вылетает из ряда поля
  function iconPastel(ctx, size, maskable, design) {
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

  // ---------------------------------------------------------------- концепты новой иконки
  // Насыщенный тёмный фон и плитки ярче игровых, но форма плитки — ровно как в игре
  // (Renderer.drawTile: скругление 0.26, «торец» снизу 0.06, блик, белая стрелка).
  // Цвет по направлению — как в игре: вверх синий, вправо оранжевый, вниз зелёный, влево сиреневый.
  const VIVID = {
    tiles: ['#3FA2FF', '#FF8A3D', '#22D58E', '#A77BFF'],
    tops: ['#7CC2FF', '#FFB077', '#6CF0B8', '#C8AEFF'],
    shadows: ['#1F5FC4', '#C9521A', '#0E9460', '#6A3FD1'],
    red: '#FF4D5E'
  };

  function vtile(ctx, x, y, s, dir, o = {}) {
    const sx = o.sx || 1, sy = o.sy || 1;
    ctx.save();
    ctx.globalAlpha = o.alpha == null ? 1 : o.alpha;
    ctx.translate(x, y);
    ctx.scale(sx, sy);
    const r = s * 0.26, h = s / 2;
    // тень на фоне и «торец» плитки
    ctx.save();
    if (o.drop !== false) {
      ctx.shadowColor = o.dropColor || 'rgba(0, 0, 18, 0.55)';
      ctx.shadowBlur = s * 0.2;
      ctx.shadowOffsetY = s * 0.1;
    }
    ctx.fillStyle = o.flash ? '#B3283A' : VIVID.shadows[dir];
    rr(ctx, -h, -h + s * 0.07, s, s, r); ctx.fill();
    ctx.restore();
    // лицевая сторона: сверху светлее
    const g = ctx.createLinearGradient(0, -h, 0, h);
    g.addColorStop(0, o.flash ? '#FF8A95' : VIVID.tops[dir]);
    g.addColorStop(0.55, o.flash ? VIVID.red : VIVID.tiles[dir]);
    g.addColorStop(1, o.flash ? VIVID.red : VIVID.tiles[dir]);
    ctx.fillStyle = g;
    rr(ctx, -h, -h, s, s, r); ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    rr(ctx, -h + s * 0.08, -h + s * 0.06, s * 0.84, s * 0.4, r * 0.8); ctx.fill();
    // стрелка — как в игре, чуть толще для мелких размеров
    ctx.rotate(dir * Math.PI / 2);
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = s * (o.stroke || 0.125);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(0, s * 0.24); ctx.lineTo(0, -s * 0.22);
    ctx.moveTo(-s * 0.17, -s * 0.05); ctx.lineTo(0, -s * 0.23); ctx.lineTo(s * 0.17, -s * 0.05);
    ctx.stroke();
    ctx.restore();
  }

  // Шлейф полёта: «хвост кометы» — градиентная полоса цвета плитки от неё назад,
  // плюс тонкие белые линии скорости по бокам (не поверх хвоста)
  function vtrail(ctx, x, y, s, dir, o = {}) {
    const [dx, dy] = DIRS[dir];
    const len = (o.len || 1.2) * s, w = s * (o.width || 0.82);
    const x1 = x - dx * len, y1 = y - dy * len;
    const g = ctx.createLinearGradient(x, y, x1, y1);
    const a = o.alpha || 0.6;
    g.addColorStop(0, rgba(VIVID.tops[dir], a));
    g.addColorStop(0.3, rgba(VIVID.tiles[dir], a * 0.5));
    g.addColorStop(1, rgba(VIVID.tiles[dir], 0));
    // сужающийся «хвост кометы»: у плитки ширина w, к концу — 0.2 w
    const px = -dy, py = dx, w0 = w / 2, w1 = w * 0.1;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';     // хвост светится на тёмном фоне, а не «грязнит» его
    ctx.filter = `blur(${Math.max(0.5, s * 0.04)}px)`;   // мягкие края
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(x + px * w0, y + py * w0);
    ctx.lineTo(x1 + px * w1, y1 + py * w1);
    ctx.lineTo(x1 - px * w1, y1 - py * w1);
    ctx.lineTo(x - px * w0, y - py * w0);
    ctx.closePath(); ctx.fill();
    ctx.restore();
    (o.lines || []).forEach(([off, l, lw]) => {     // off — сдвиг поперёк (в s), l — длина (в s), lw — толщина (в s)
      const px = -dy, py = dx;
      const x0 = x + px * off * s - dx * s * 0.2, y0 = y + py * off * s - dy * s * 0.2;
      const x2 = x0 - dx * l * s, y2 = y0 - dy * l * s;
      const lg = ctx.createLinearGradient(x0, y0, x2, y2);
      lg.addColorStop(0, 'rgba(255, 255, 255, 0.85)');
      lg.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.strokeStyle = lg; ctx.lineCap = 'round'; ctx.lineWidth = lw * s;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x2, y2); ctx.stroke();
    });
  }

  function glow(ctx, x, y, r, color, a) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, rgba(color, a));
    g.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  function darkBg(ctx, S, c0, c1, cx, cy) {
    const g = ctx.createRadialGradient(S * cx, S * cy, 0, S * cx, S * cy, S * 0.95);
    g.addColorStop(0, c0);
    g.addColorStop(1, c1);
    ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
  }

  const CONCEPTS = {
    // 1 «Прорыв»: одна огромная плитка вырывается за правый край, за ней хвост и линии скорости
    // l — раскладка в долях S: s — сторона плитки, x/y — центр (по умолчанию плитка уходит за правый край)
    1(ctx, S, l = { s: 0.72, x: 0.66, y: 0.52 }) {
      darkBg(ctx, S, '#2A3A9C', '#080C2C', 0.66, 0.4);
      const s = S * l.s, x = S * l.x, y = S * l.y;
      glow(ctx, x, y, S * 0.6, '#FF8A3D', 0.42);
      vtrail(ctx, x, y, s, 1, { len: 1.25, width: 0.86, alpha: 0.95, lines: [[-0.42, 0.75, 0.035], [0.47, 0.6, 0.035], [-0.6, 0.38, 0.028], [0.64, 0.3, 0.028]] });
      vtile(ctx, x, y, s, 1, { sx: 1.1, sy: 0.95, stroke: 0.13 });
    },
    // 2 «Упёрлась»: стрелка давит в стену; та, что прямо на пути, смотрит навстречу и горит красным
    2(ctx, S) {
      darkBg(ctx, S, '#0F6E7A', '#03242C', 0.42, 0.45);
      const ws = S * 0.36, wx = S * 0.83;
      vtile(ctx, wx, S * 0.5 - ws * 1.12, ws, 2, { stroke: 0.14 });
      vtile(ctx, wx, S * 0.5 + ws * 1.12, ws, 0, { stroke: 0.14 });
      // препятствие: красная обводка, как в игре
      ctx.save();
      ctx.shadowColor = VIVID.red; ctx.shadowBlur = S * 0.06;
      ctx.strokeStyle = VIVID.red; ctx.lineWidth = S * 0.028;
      const bs = ws * 1.16;
      rr(ctx, wx - bs / 2, S * 0.5 - bs / 2, bs, bs, bs * 0.3); ctx.stroke();
      ctx.restore();
      vtile(ctx, wx, S * 0.5, ws, 3, { stroke: 0.14 });
      // герой: прижат к стене, сплющен ударом
      const hs = S * 0.5, hx = S * 0.34;
      glow(ctx, hx, S * 0.5, S * 0.42, '#FF8A3D', 0.3);
      vtile(ctx, hx, S * 0.5, hs, 1, { sx: 0.93, sy: 1.05, stroke: 0.13 });
      // «искры» удара между ними
      ctx.strokeStyle = '#FFFFFF'; ctx.lineCap = 'round'; ctx.lineWidth = S * 0.022;
      const ix = (hx + hs * 0.47 + wx - ws * 0.58) / 2;
      [[-0.09, -0.07], [0, -0.1], [0.09, -0.07]].forEach(([a, b], k) => {
        const yy = S * 0.5 + (k - 1) * S * 0.095;
        ctx.beginPath(); ctx.moveTo(ix - S * 0.012, yy + a * S * 0.15); ctx.lineTo(ix + S * 0.012, yy + a * S * 0.4); ctx.stroke();
        void b;
      });
    },
    // 3 «Каскад»: три крупные стрелки уходят вверх лесенкой, у каждой хвост
    3(ctx, S) {
      darkBg(ctx, S, '#6A24B0', '#17042F', 0.55, 0.3);
      const s = S * 0.34;
      const list = [[S * 0.2, S * 0.66], [S * 0.5, S * 0.43], [S * 0.8, S * 0.2]];
      list.forEach(([x, y]) => glow(ctx, x, y, s * 1.25, '#3FA2FF', 0.3));
      list.forEach(([x, y]) => vtrail(ctx, x, y, s, 0, { len: 1.9, width: 0.86, alpha: 0.7 }));
      list.forEach(([x, y]) => vtile(ctx, x, y, s, 0, { sx: 0.95, sy: 1.1, stroke: 0.14 }));
    },
    // 4 «Вертушка»: четыре цвета игры разлетаются из центра в четыре стороны со сдвигом — закручено
    4(ctx, S) {
      darkBg(ctx, S, '#23286A', '#06071A', 0.5, 0.5);
      glow(ctx, S / 2, S / 2, S * 0.3, '#FFE7A8', 0.55);
      const s = S * 0.32, a = S * 0.135, b = S * 0.265, c = S / 2;
      const pos = [[c - a, c - b], [c + b, c - a], [c + a, c + b], [c - b, c + a]];   // вверх, вправо, вниз, влево
      pos.forEach(([x, y], dir) => vtrail(ctx, x, y, s, dir, { len: 1.2, width: 0.86, alpha: 0.7 }));
      pos.forEach(([x, y], dir) => {
        const [dx, dy] = DIRS[dir];
        vtile(ctx, x, y, s, dir, { sx: dx ? 1.08 : 0.96, sy: dy ? 1.08 : 0.96, stroke: 0.14 });
      });
    }
  };
  const CONCEPT_NAMES = { 1: 'Прорыв', 2: 'Упёрлась', 3: 'Каскад', 4: 'Вертушка' };

  // ---------------------------------------------------------------- картинки для формы Playgama
  // Те же концепты, что у иконки (A — 1 «Прорыв», B — 3 «Каскад»), но перекомпонованные под любой
  // w×h: плитки целиком внутри безопасной зоны 10% от краёв (Playgama скругляет углы и кадрирует),
  // фон, хвосты и линии скорости — на весь кадр. Вертикаль: плитка крупно по центру, линии скорости
  // заполняют высоту, внизу название «Arrow Logic».
  function darkBgWH(ctx, w, h, c0, c1, cx, cy) {
    const g = ctx.createRadialGradient(w * cx, h * cy, 0, w * cx, h * cy, Math.max(w, h) * 0.95);
    g.addColorStop(0, c0);
    g.addColorStop(1, c1);
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  }
  // Линии скорости по всему кадру (детерминированно): dir — направление полёта,
  // яркий конец — по ходу движения. avoid(x, y) → true — линию в этом месте не рисуем.
  function speedLines(ctx, w, h, dir, n, seed, avoid, title) {
    const r = rng(seed), [dx, dy] = DIRS[dir], m = Math.min(w, h);
    const along = dx ? w : h, across = dx ? h : w;
    for (let k = 0; k < n; k++) {
      const c = across * (0.02 + 0.96 * (k + 0.2 + r() * 0.6) / n);     // равномерно поперёк, с разбросом
      const l = along * (0.12 + r() * 0.3);
      const head = along * (0.15 + r() * 0.95);                           // где у линии яркий конец
      const lw = m * (0.006 + r() * 0.01), a = 0.25 + r() * 0.5;
      const hx = dx ? (dx > 0 ? head : w - head) : c, hy = dy ? (dy > 0 ? head : h - head) : c;
      if (avoid && avoid(hx, hy)) continue;
      let tx = hx - dx * l, ty = hy - dy * l;
      if (title) {                                                       // место под названием
        if (dy && hy < h * 0.77) ty = Math.min(ty, h * 0.77);             // вертикальная — обрезаем хвост над ним
        if (Math.max(hy, ty) > h * 0.77 && Math.min(hy, ty) < h * 0.9) continue;
        if (Math.hypot(tx - hx, ty - hy) < m * 0.08) continue;
      }
      const g = ctx.createLinearGradient(hx, hy, tx, ty);
      g.addColorStop(0, `rgba(255, 255, 255, ${a})`);
      g.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.strokeStyle = g; ctx.lineCap = 'round'; ctx.lineWidth = lw;
      ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(tx, ty); ctx.stroke();
    }
  }
  // Название внизу вертикали: белое, жирное, в одну строку, нижний край — не ниже 90% высоты
  function bottomTitle(ctx, w, h, text, glowColor) {
    const px = fitFont(ctx, [text], 900, w * 0.76, h * 0.07, 1, w * 0.13);
    ctx.font = `900 ${px}px ${FONT}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    const y = h * 0.865;
    ctx.save();
    ctx.shadowColor = glowColor; ctx.shadowBlur = px * 0.5;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(text, w / 2, y);
    ctx.restore();
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 20, 0.6)'; ctx.shadowBlur = px * 0.12; ctx.shadowOffsetY = px * 0.05;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(text, w / 2, y);
    ctx.restore();
    return { top: y - px * 0.75, px };
  }
  const PG_TITLE = 'Arrow Logic';
  // A — «Прорыв»: оранжевая плитка «вправо» в полёте, шлейф и световые полосы слева
  function playgamaA(ctx, w, h) {
    const portrait = h / w > 1.3;
    darkBgWH(ctx, w, h, '#2A3A9C', '#080C2C', portrait ? 0.6 : 0.62, portrait ? 0.4 : 0.42);
    // плитка (с растяжением sx 1.1 и «торцом» снизу) целиком в зоне 10%..90%
    const s = portrait ? w * 0.6 : w * 0.56;
    const x = w * 0.9 - s * 0.55 - w * 0.012, y = portrait ? h * 0.43 : h * 0.5;
    if (portrait) {
      // линии скорости по всей высоте — не за плиткой и не за названием
      speedLines(ctx, w, h, 1, 34, 11, (px, py) => Math.abs(py - y) < s * 0.42 && px > x - s * 0.5, true);
    }
    glow(ctx, x, y, Math.min(w, h) * (portrait ? 0.62 : 0.6), '#FF8A3D', 0.42);
    vtrail(ctx, x, y, s, 1, { len: portrait ? 1.6 : 1.3, width: 0.86, alpha: 0.95,
      lines: [[-0.42, 0.85, 0.035], [0.47, 0.7, 0.035], [-0.6, 0.45, 0.028], [0.64, 0.38, 0.028]] });
    vtile(ctx, x, y, s, 1, { sx: 1.1, sy: 0.95, stroke: 0.13 });
    if (portrait) bottomTitle(ctx, w, h, PG_TITLE, 'rgba(255, 138, 61, 0.55)');
  }
  // B — «Каскад»: три синие плитки «вверх» лесенкой, у каждой хвост вниз
  function playgamaB(ctx, w, h) {
    const portrait = h / w > 1.3;
    darkBgWH(ctx, w, h, '#6A24B0', '#17042F', 0.55, portrait ? 0.32 : 0.3);
    let s, list;
    if (portrait) {
      s = w * 0.27;
      const cy = h * 0.38, step = s * 0.9;
      list = [[w * 0.24, cy + step], [w * 0.5, cy], [w * 0.76, cy - step]];
    } else {
      s = w * 0.27;
      list = [[w * 0.26, h * 0.685], [w * 0.5, h * 0.485], [w * 0.74, h * 0.285]];
    }
    list.forEach(([x, y]) => glow(ctx, x, y, s * 1.25, '#3FA2FF', 0.3));
    // вертикаль: у каждой плитки по бокам хвоста — белые линии скорости вниз, к названию
    const lines = portrait ? [[-0.56, 1.9, 0.026], [0.58, 1.35, 0.026]] : [];
    list.forEach(([x, y]) => vtrail(ctx, x, y, s, 0, { len: portrait ? 3.6 : 1.9, width: 0.86, alpha: 0.7, lines }));
    list.forEach(([x, y]) => vtile(ctx, x, y, s, 0, { sx: 0.95, sy: 1.1, stroke: 0.14 }));
    if (portrait) bottomTitle(ctx, w, h, PG_TITLE, 'rgba(63, 162, 255, 0.6)');
  }
  function playgama(ctx, w, h, variant) { (variant === 'B' ? playgamaB : playgamaA)(ctx, w, h); }

  function iconConcept(ctx, S, n) { ctx.save(); CONCEPTS[n](ctx, S); ctx.restore(); }

  // Лист сравнения: каталог 96 px среди ярких заглушек (светлая и тёмная тема) + концепты 512 и 64 px
  function conceptSheet(ctx, W, H) {
    ctx.fillStyle = '#F4F5F7'; ctx.fillRect(0, 0, W, H);
    const pad = 48;
    const text = (t, x, y, px, w, color) => { ctx.font = `${w || 800} ${px}px ${FONT}`; ctx.fillStyle = color || '#1D2230'; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left'; ctx.fillText(t, x, y); };
    text('Arrow Logic — 4 концепта иконки', pad, 70, 40);
    text('Каталог: иконки 96×96 среди ярких заглушек. Концепты — с номерами, заглушки — без.', pad, 108, 20, 500, '#5A6070');

    // заглушки: яркие квадраты с простыми белыми фигурами (как чужие иконки в витрине)
    const ph = [['#FF3D7F', '#FF9A3D', 'circle'], ['#00C2FF', '#0062FF', 'star'], ['#FFD23D', '#FF7A00', 'tri'], ['#7CFF4D', '#00A86B', 'diamond'],
      ['#FF4DD8', '#7A2BFF', 'ring'], ['#FF5A36', '#C8102E', 'bars'], ['#3DFFD9', '#00897B', 'circle'], ['#FFB800', '#E8008A', 'star']];
    function placeholder(x, y, s, k) {
      const [a, b, shape] = ph[k];
      const g = ctx.createLinearGradient(x, y, x + s, y + s); g.addColorStop(0, a); g.addColorStop(1, b);
      ctx.fillStyle = g; ctx.fillRect(x, y, s, s);
      ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.strokeStyle = 'rgba(255,255,255,0.92)'; ctx.lineWidth = s * 0.08;
      const c = s / 2;
      ctx.beginPath();
      if (shape === 'circle') { ctx.arc(x + c, y + c, s * 0.24, 0, Math.PI * 2); ctx.fill(); }
      else if (shape === 'ring') { ctx.arc(x + c, y + c, s * 0.24, 0, Math.PI * 2); ctx.stroke(); }
      else if (shape === 'tri') { ctx.moveTo(x + c, y + s * 0.24); ctx.lineTo(x + s * 0.76, y + s * 0.74); ctx.lineTo(x + s * 0.24, y + s * 0.74); ctx.fill(); }
      else if (shape === 'diamond') { ctx.moveTo(x + c, y + s * 0.2); ctx.lineTo(x + s * 0.8, y + c); ctx.lineTo(x + c, y + s * 0.8); ctx.lineTo(x + s * 0.2, y + c); ctx.fill(); }
      else if (shape === 'bars') { [0.28, 0.46, 0.64].forEach((f, i) => ctx.fillRect(x + s * f, y + s * (0.6 - i * 0.12), s * 0.12, s * (0.16 + i * 0.12))); }
      else { for (let i = 0; i < 10; i++) { const ang = -Math.PI / 2 + i * Math.PI / 5, rad = i % 2 ? s * 0.11 : s * 0.27; ctx.lineTo(x + c + Math.cos(ang) * rad, y + c + Math.sin(ang) * rad); } ctx.fill(); }
    }
    // каталог 6×2: концепты стоят вразброс
    const order = ['p0', 'c1', 'p1', 'p2', 'c3', 'p3', 'p4', 'p5', 'c2', 'p6', 'p7', 'c4'];
    function catalog(x0, y0, dark) {
      const cardW = 150, cardH = 178, gap = 18, icon = 96, cols = 6;
      const bw = cols * cardW + (cols - 1) * gap + 40, bh = 2 * cardH + gap + 40;
      ctx.fillStyle = dark ? '#16181D' : '#FFFFFF';
      rr(ctx, x0, y0, bw, bh, 22); ctx.fill();
      order.forEach((id, k) => {
        const cx = x0 + 20 + (k % cols) * (cardW + gap), cy = y0 + 20 + ((k / cols) | 0) * (cardH + gap);
        const ix = cx + (cardW - icon) / 2, iy = cy + 12;
        ctx.save();
        rr(ctx, ix, iy, icon, icon, icon * 0.22); ctx.clip();
        if (id[0] === 'c') { ctx.translate(ix, iy); iconConcept(ctx, icon, +id[1]); }
        else placeholder(ix, iy, icon, +id[1]);
        ctx.restore();
        // «название» и «рейтинг» — серые полоски, как подписи в витрине
        ctx.fillStyle = dark ? '#3A3E47' : '#E3E5EA';
        rr(ctx, cx + 22, iy + icon + 14, cardW - 44, 12, 6); ctx.fill();
        rr(ctx, cx + 40, iy + icon + 34, cardW - 80, 10, 5); ctx.fill();
        if (id[0] === 'c') {
          ctx.fillStyle = dark ? '#FFFFFF' : '#1D2230';
          ctx.font = `800 15px ${FONT}`; ctx.textAlign = 'center';
          ctx.fillText(id[1], cx + cardW / 2, iy + icon + 66);
          ctx.textAlign = 'left';
        }
      });
      return { bw, bh };
    }
    const c1 = catalog(pad, 140, false);
    catalog(pad + c1.bw + 32, 140, true);
    // каждый концепт: 512 px, под ним 64 и 48 px — всё в натуральную величину
    const y1 = 140 + c1.bh + 64;
    text('Каждый концепт: 512 px, под ним 64 и 48 px — в натуральную величину', pad, y1 - 14, 20, 500, '#5A6070');
    for (let n = 1; n <= 4; n++) {
      const x = pad + (n - 1) * (512 + 32), big = 512, yb = y1 + 46;
      text(`${n} — ${CONCEPT_NAMES[n]}`, x, y1 + 30, 28);
      ctx.save(); rr(ctx, x, yb, big, big, big * 0.2); ctx.clip(); ctx.translate(x, yb); iconConcept(ctx, big, n); ctx.restore();
      const ys = yb + big + 24;
      ctx.save(); rr(ctx, x, ys, 64, 64, 14); ctx.clip(); ctx.translate(x, ys); iconConcept(ctx, 64, n); ctx.restore();
      ctx.save(); rr(ctx, x + 88, ys + 16, 48, 48, 11); ctx.clip(); ctx.translate(x + 88, ys + 16); iconConcept(ctx, 48, n); ctx.restore();
      // те же 64 и 48 на тёмной подложке
      ctx.fillStyle = '#16181D'; rr(ctx, x + 160, ys - 8, 176, 80, 16); ctx.fill();
      ctx.save(); rr(ctx, x + 172, ys, 64, 64, 14); ctx.clip(); ctx.translate(x + 172, ys); iconConcept(ctx, 64, n); ctx.restore();
      ctx.save(); rr(ctx, x + 256, ys + 16, 48, 48, 11); ctx.clip(); ctx.translate(x + 256, ys + 16); iconConcept(ctx, 48, n); ctx.restore();
    }
    void H;
  }
  conceptSheet.size = [2240, 1330];

  // ---------------------------------------------------------------- эндкард ролика
  // t — секунды с начала эндкарда. Ни одного неподвижного кадра: плитки игры плывут
  // по направлению своих стрелок, вся сцена медленно наезжает. iconImg — готовая иконка (canvas).
  const ease = { out: q => 1 - Math.pow(1 - q, 3), back: q => { const c = 1.9; return 1 + (c + 1) * Math.pow(q - 1, 3) + c * Math.pow(q - 1, 2); } };
  const seg = (v, a, b) => clamp((v - a) / (b - a), 0, 1);
  function endcard(ctx, w, h, t, lang, iconImg) {
    const T = TEXT[lang] || TEXT.en;
    const m = Math.min(w, h), land = w > h;
    bgGame(ctx, w, h, 11, PAL_A);
    const ix = land ? w * 0.3 : w / 2, iy = land ? h * 0.5 : h * 0.3;
    const rg = ctx.createRadialGradient(ix, iy, 0, ix, iy, m * 0.75);
    rg.addColorStop(0, 'rgba(255, 180, 120, 0.35)'); rg.addColorStop(1, 'rgba(255, 180, 120, 0)');
    ctx.fillStyle = rg; ctx.fillRect(0, 0, w, h);
    // плывущие плитки (детерминированно)
    const r = rng(29);
    for (let k = 0; k < 16; k++) {
      const s = m * (0.055 + r() * 0.06), dir = (r() * 4) | 0, [dx, dy] = DIRS[dir];
      const sp = m * (0.05 + r() * 0.05), a = 0.2 + r() * 0.16;
      const span = (dx ? w : h) + s * 2;
      let x = r() * w, y = r() * h;
      if (dx) x = ((x + dx * sp * t) % span + span) % span - s; else y = ((y + dy * sp * t) % span + span) % span - s;
      R.drawTile(ctx, x, y, s, dir, 1, 1, a, 0, false);
    }
    const z = 1 + 0.035 * t;
    ctx.save();
    ctx.translate(w / 2, h / 2); ctx.scale(z, z); ctx.translate(-w / 2, -h / 2);
    // иконка: выпрыгивает с отскоком
    const pi = seg(t, 0.05, 0.6), pa = seg(t, 0.12, 0.85);
    if (pi > 0 && iconImg) {
      const S = (land ? h * 0.42 : w * 0.5) * (0.7 + 0.3 * ease.back(pi));
      ctx.save();
      ctx.shadowColor = 'rgba(8, 0, 40, 0.55)'; ctx.shadowBlur = m * 0.05; ctx.shadowOffsetY = m * 0.018;
      ctx.globalAlpha = pa * pa * (3 - 2 * pa);     // иконка проявляется плавно
      ctx.drawImage(iconImg, ix - S / 2, iy - S / 2, S, S);
      ctx.restore();
    }
    // название и вопрос: въезжают снизу
    const box = land ? { x: w * 0.5, y: h * 0.2, w: w * 0.44, h: h * 0.4 } : { x: w * 0.07, y: h * 0.5, w: w * 0.86, h: h * 0.2 };
    const sm = q => q * q * (3 - 2 * q);
    const pt = sm(seg(t, 0.2, 0.75)), pl = sm(seg(t, 0.36, 0.9));
    ctx.save();
    ctx.globalAlpha = pt; ctx.translate(0, (1 - pt) * m * 0.05);
    const tt = title(ctx, T.title, box, { color: '#FFFFFF', shadow: 'rgba(10, 0, 50, 0.5)', align: land ? 'left' : 'center', maxPx: m * (land ? 0.2 : 0.17) });
    ctx.restore();
    const hookPx = Math.round(m * (land ? 0.06 : 0.058));
    ctx.save();
    ctx.globalAlpha = pl; ctx.translate(0, (1 - pl) * m * 0.05);
    label(ctx, T.A, land ? box.x : w / 2, tt.bottom + m * 0.045, land ? box.w : w * 0.88, hookPx,
      { bg: '#FFFFFF', color: '#2A1A7A', shadow: 'rgba(10, 0, 50, 0.4)', align: land ? 'left' : 'center' });
    ctx.restore();
    ctx.restore();
  }

  window.PromoArt = { cover, icon, levelState, layout, TEXT, iconConcept, conceptSheet, CONCEPT_NAMES, vtile, endcard, playgama, bgCool, bgLight, bgGame: (ctx, w, h, seed) => bgGame(ctx, w, h, seed, PAL_A) };
})();
