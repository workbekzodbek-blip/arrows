/*
 * promo/src/vclock.js — виртуальные часы для покадровой записи игры.
 *
 * Подключается до кода игры (addInitScript) и сразу включается: время в странице
 * двигается только вызовом __V.step(мс):
 *   performance.now / Date.now, requestAnimationFrame, setTimeout/setInterval,
 *   а CSS-анимации и переходы (Web Animations API) ставятся на паузу и
 *   продвигаются вручную. Поэтому каждый кадр — ровно то, что игра показала бы
 *   в этот момент, без рывков и пропусков, как бы медленно ни шёл захват.
 * Звуки игры не играют (контекст не создаётся без касания) — их вызовы
 * записываются в __V.sounds с временем, чтобы потом собрать звуковую дорожку.
 */
(() => {
  const realNow = performance.now.bind(performance);
  const realDateNow = Date.now;
  const realRAF = window.requestAnimationFrame.bind(window);
  const realCAF = window.cancelAnimationFrame.bind(window);
  const realST = window.setTimeout.bind(window), realCT = window.clearTimeout.bind(window);
  const realSI = window.setInterval.bind(window), realCI = window.clearInterval.bind(window);

  const V = { on: false, t: 0, base: 0, dateBase: 0, rafs: [], timers: new Map(), id: 1e7, sounds: [] };

  performance.now = () => (V.on ? V.base + V.t : realNow());
  Date.now = () => (V.on ? V.dateBase + V.t : realDateNow());
  window.requestAnimationFrame = cb => {
    if (!V.on) return realRAF(cb);
    const id = V.id++; V.rafs.push([id, cb]); return id;
  };
  window.cancelAnimationFrame = id => { V.rafs = V.rafs.filter(r => r[0] !== id); realCAF(id); };
  const addTimer = (fn, ms, args, every) => {
    const id = V.id++;
    V.timers.set(id, { at: V.t + Math.max(0, +ms || 0), fn, args, every });
    return id;
  };
  window.setTimeout = (fn, ms, ...a) => (V.on ? addTimer(fn, ms, a, 0) : realST(fn, ms, ...a));
  window.setInterval = (fn, ms, ...a) => (V.on ? addTimer(fn, ms, a, Math.max(1, +ms || 1)) : realSI(fn, ms, ...a));
  window.clearTimeout = id => { if (!V.timers.delete(id)) realCT(id); };
  window.clearInterval = id => { if (!V.timers.delete(id)) realCI(id); };

  V.enable = () => { V.base = realNow(); V.dateBase = realDateNow(); V.t = 0; V.on = true; };

  // Продвинуть время на dt мс: таймеры по порядку, затем кадр (rAF), затем CSS-анимации
  V.step = dt => {
    const end = V.t + dt;
    for (let guard = 0; guard < 10000; guard++) {
      let best = null;
      for (const [id, tm] of V.timers) if (tm.at <= end && (!best || tm.at < best[1].at)) best = [id, tm];
      if (!best) break;
      const [id, tm] = best;
      V.t = Math.max(V.t, tm.at);
      if (tm.every) tm.at += tm.every; else V.timers.delete(id);
      try { typeof tm.fn === 'function' ? tm.fn(...tm.args) : 0; } catch (e) { console.error(e); }
    }
    V.t = end;
    const list = V.rafs; V.rafs = [];
    for (const [, cb] of list) { try { cb(V.base + V.t); } catch (e) { console.error(e); } }
    V.syncAnimations(dt);
  };

  // CSS-анимации: новая — на паузу с её текущей позиции, дальше двигаем вручную
  V.syncAnimations = dt => {
    for (const a of document.getAnimations()) {
      if (!a.__v) { a.__v = true; a.pause(); a.__t = a.currentTime || 0; }
      else a.__t += dt;
      a.currentTime = a.__t;
    }
  };

  // Звуки игры → журнал (имя, время в мс от enable)
  V.orig = {};
  V.hookSounds = () => {
    const A = window.ArrowsGame.AudioManager;
    for (const name of ['whoosh', 'click', 'error', 'win', 'lose', 'combo', 'fanfare', 'bomb', 'hammer', 'undo']) {
      if (!V.orig[name]) V.orig[name] = A[name];      // настоящие функции звуков — для дорожки
      A[name] = (...args) => { if (V.on && !V.mute) V.sounds.push({ name, t: V.t, args }); };
    }
  };

  window.__V = V;
  // Включаем сразу: игра с первого кадра живёт на виртуальном времени
  // (её цикл requestAnimationFrame и таймеры двигаются только через __V.step).
  V.enable();
})();
