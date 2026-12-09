/*
 * Тест генератора уровней (без браузера):
 *   — 3000 уровней подряд для нескольких seed забега — каждый решаем (обратная сборка);
 *   — фигурные уровни (каждый 5-й): 200 seed × уровни 5…100, обычные и зимние фигуры —
 *     решаемы, фигура действительно применена, размер и плотность — по кривой; на максимуме
 *     (10×12) поле расти не может, фигура — передышка: стрелок не меньше 0,45 от соседнего уровня;
 *   — детерминированность: (seed, уровень, xmas) → то же поле;
 *   — бустеры: удаление любых стрелок (молот — одной, бомба — 3×3) решаемость не ломает.
 *   node tests/levels.test.js
 */
'use strict';
const { LevelGenerator, Board, mulberry32, THEME_SHAPES, XMAS_SHAPES } = require('../game.js');

let fail = 0;
const check = (ok, name, info) => {
  console.log((ok ? '✓ ' : '✗ ') + name + (ok ? '' : '  ' + JSON.stringify(info)));
  if (!ok) fail++;
};

// 1. Решаемость 3000 уровней для нескольких seed
for (const seed of [0, 1, 12345, 987654321]) {
  const bad = [];
  for (let l = 1; l <= 3000; l++) {
    const d = LevelGenerator.generate(l, seed);
    if (!LevelGenerator.verify(d)) bad.push(l);
  }
  check(bad.length === 0, 'seed ' + seed + ': 3000 уровней решаемы', bad.slice(0, 10));
}

// 2. Фигурные уровни: 200 seed
for (const xmas of [false, true]) {
  const names = xmas ? XMAS_SHAPES : THEME_SHAPES;
  const used = {};
  let bad = [], plain = 0, weak = [], total = 0;
  for (let k = 0; k < 200; k++) {
    const seed = (k * 2654435761) >>> 0 || 7;
    for (let l = 5; l <= 100; l += 5) {
      total++;
      const d = LevelGenerator.generate(l, seed, { xmas });
      if (!LevelGenerator.verify(d)) bad.push([seed, l]);
      if (!d.shape || names.indexOf(d.shape) < 0) plain++;
      else used[d.shape] = (used[d.shape] || 0) + 1;
      const n = LevelGenerator.generate(l + 1, seed, { xmas });
      if (d.count < n.count * 0.45) weak.push([seed, l, d.count, n.count]);
    }
  }
  check(bad.length === 0, (xmas ? 'зимние' : 'обычные') + ' фигуры: ' + total + ' уровней (200 seed) решаемы', bad.slice(0, 5));
  check(plain === 0 && names.every(n => used[n] > 0), (xmas ? 'зимние' : 'обычные') + ' фигуры: каждый 5-й уровень фигурный, все фигуры встречаются', { plain, used });
  check(weak.length === 0, (xmas ? 'зимние' : 'обычные') + ' фигуры: сложность по кривой', weak.slice(0, 5));
  // не фигурные-картинки на остальных уровнях
  const d7 = LevelGenerator.generate(7, 99, { xmas });
  check(names.indexOf(d7.shape) < 0, (xmas ? 'зимние' : 'обычные') + ': уровень 7 — без фигуры-картинки', d7.shape);
}

// 3. Детерминированность
{
  const a = LevelGenerator.generate(35, 4242, { xmas: true }), b = LevelGenerator.generate(35, 4242, { xmas: true });
  const c = LevelGenerator.generate(35, 4242);
  check(a.shape === b.shape && Array.from(a.grid).join() === Array.from(b.grid).join() && a.shape !== c.shape,
    'детерминированность: (seed, уровень, xmas) → то же поле; зима — другая фигура', [a.shape, c.shape]);
}

// 4. Бустеры: удаление стрелок не ломает решаемость
{
  const rng = mulberry32(77);
  let bad = 0, n = 0;
  for (let k = 0; k < 400; k++) {
    const d = LevelGenerator.generate(3 + Math.floor(rng() * 80), Math.floor(rng() * 1e9));
    const b = new Board(d);
    // несколько молотов и бомб в случайных местах, между ними — честные ходы
    for (let step = 0; step < 6 && b.remaining > 0; step++) {
      const i = Math.floor(rng() * b.grid.length);
      if (rng() < 0.5) { if (b.grid[i] >= 0) b.remove(i); }
      else {
        const c0 = i % b.cols, r0 = (i / b.cols) | 0;
        for (let r = r0 - 1; r <= r0 + 1; r++) for (let c = c0 - 1; c <= c0 + 1; c++) {
          if (c >= 0 && r >= 0 && c < b.cols && r < b.rows) b.remove(r * b.cols + c);
        }
      }
      const free = b.removable();
      if (free.length) b.remove(free[Math.floor(rng() * free.length)]);
      n++;
      if (!LevelGenerator.verify({ level: d.level, cols: b.cols, rows: b.rows, mask: b.mask, grid: b.grid })) { bad++; break; }
    }
  }
  check(bad === 0, 'бустеры: ' + n + ' удалений (молот/бомба) — поле остаётся решаемым', bad);
}

console.log(fail ? '\nПРОВАЛ: ' + fail : '\nВсе проверки генератора прошли');
process.exit(fail ? 1 : 0);
