/*
 * Мок «живой площадки» вместо playgama-bridge.js (только для тестов, в архив не входит).
 * Повторяет поведение Playgama Bridge 2.4.4 по его исходникам (адаптер Playgama + базовый
 * адаптер + модуль рекламы), а не «идеальную» площадку:
 *  - пауза и звук Bridge — агрегаторы ключей interstitial / rewarded / visibility / platform;
 *    PAUSE_STATE_CHANGED и AUDIO_STATE_CHANGED шлются только при смене итога;
 *  - visibility: Bridge сам слушает visibilitychange И window blur/focus (на Playgama
 *    isPlatformPageVisibilityApiAllowed = true): blur → hidden, focus → visible —
 *    обработчики вешаются в initialize(), т.е. после тех, что игра повесила раньше;
 *  - реклама: show() сразу шлёт loading; состояние шлётся только при смене; show молча
 *    игнорируется, пока идёт ЛЮБАЯ реклама (loading/opened/rewarded); адаптер сначала
 *    шлёт состояние (игра узнаёт), потом обновляет агрегатор паузы;
 *  - окно игры в iframe — tests/env-shim.js (подключается до страницы).
 * Сценарий показа рекламы задаёт тест: window.__mock.script = [...шаги].
 * Шаги: adOpened, adRewarded, adClosed, adFailed, platPause, platResume, audioOff, audioOn,
 *       hidden, visible, blur, focus, wait:<мс>.
 */
(function () {
  'use strict';
  const listeners = {};
  const emit = (ev, v) => (listeners[ev] || []).slice().forEach(fn => { try { fn(v); } catch (e) { console.error(e); } });
  const on = (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); };
  const off = (ev, fn) => { listeners[ev] = (listeners[ev] || []).filter(f => f !== fn); };

  const { env, envStep } = window.__shim;   // tests/env-shim.js

  const EVENT_NAME = {
    PAUSE_STATE_CHANGED: 'pause_state_changed', AUDIO_STATE_CHANGED: 'audio_state_changed',
    INTERSTITIAL_STATE_CHANGED: 'interstitial_state_changed', REWARDED_STATE_CHANGED: 'rewarded_state_changed'
  };
  const INTERSTITIAL_STATE = { LOADING: 'loading', OPENED: 'opened', CLOSED: 'closed', FAILED: 'failed' };
  const REWARDED_STATE = { LOADING: 'loading', OPENED: 'opened', REWARDED: 'rewarded', CLOSED: 'closed', FAILED: 'failed' };
  const store = {};
  const log = [];

  // агрегаторы Bridge (базовый адаптер, класс p)
  function aggregator(cb) {
    const keys = { interstitial: false, rewarded: false, visibility: false, platform: false };
    let total = false;
    return {
      set(k, v) {
        if (keys[k] === v) return;
        keys[k] = v;
        const t = Object.values(keys).some(Boolean);
        if (t !== total) { total = t; cb(t); }
      },
      get total() { return total; }, keys
    };
  }
  const pauseAgg = aggregator(p => { log.push('bridge:pause:' + p); emit(EVENT_NAME.PAUSE_STATE_CHANGED, p); });
  const audioAgg = aggregator(m => { log.push('bridge:audio:' + !m); emit(EVENT_NAME.AUDIO_STATE_CHANGED, !m); });
  let vis = null;
  function setVisibility(v) {   // _setVisibilityState
    if (vis === v) return;
    vis = v;
    pauseAgg.set('visibility', v === 'hidden');
    audioAgg.set('visibility', v === 'hidden');
  }

  // модуль рекламы (дедупликация состояний) + адаптер (сначала событие, потом агрегатор)
  const ads = {
    interstitialState: 'closed', rewardedState: 'closed', isBannerSupported: true,
    showBanner() {}, hideBanner() {},
    showInterstitial() {
      if (inProgress()) { log.push('bridge:ignored:interstitial'); return; }   // #De() — молча
      setInt('loading', false);
      mock.play('interstitial');
    },
    showRewarded() {
      if (inProgress()) { log.push('bridge:ignored:rewarded'); return; }
      setRew('loading', false);
      mock.play('rewarded');
    },
    on, off
  };
  function inProgress() {
    return ['loading', 'opened'].includes(ads.interstitialState) || ['loading', 'opened', 'rewarded'].includes(ads.rewardedState);
  }
  function setInt(st, fromAdapter = true) {
    if (ads.interstitialState !== st) { ads.interstitialState = st; emit(EVENT_NAME.INTERSTITIAL_STATE_CHANGED, st); }
    if (fromAdapter) { pauseAgg.set('interstitial', st === 'opened'); audioAgg.set('interstitial', st === 'opened'); }
  }
  function setRew(st, fromAdapter = true) {
    if (ads.rewardedState !== st) { ads.rewardedState = st; emit(EVENT_NAME.REWARDED_STATE_CHANGED, st); }
    if (fromAdapter) {
      const a = st === 'opened' || st === 'rewarded';
      pauseAgg.set('rewarded', a); audioAgg.set('rewarded', a);
    }
  }

  const mock = {
    env, log, script: ['adOpened', 'adClosed'], running: false, kind: null,
    pauseAgg, audioAgg,
    step(s) {
      log.push(s);
      const setAd = st => (mock.kind === 'rewarded' ? setRew(st) : setInt(st));
      switch (s) {
        case 'adOpened': setAd('opened'); break;
        case 'adRewarded': setRew('rewarded'); break;
        case 'adClosed': setAd('closed'); break;
        case 'adFailed': setAd('failed'); break;
        case 'platPause': pauseAgg.set('platform', true); break;    // _setPauseState (настоящая пауза площадки)
        case 'platResume': pauseAgg.set('platform', false); break;
        case 'audioOff': audioAgg.set('platform', true); break;      // _setAudioState
        case 'audioOn': audioAgg.set('platform', false); break;
        default: envStep(s); break;   // hidden, visible, blur, focus
      }
    },
    async play(kind) {
      mock.kind = kind; mock.running = true;
      for (const s of mock.script) {
        // шаги идут вперемешку с кадрами игры, как на площадке
        const ms = s.startsWith('wait:') ? +s.slice(5) : 16 + Math.floor(Math.random() * 40);
        await new Promise(r => setTimeout(r, ms));
        if (!s.startsWith('wait:')) mock.step(s);
      }
      mock.running = false;
    },
    // между сценариями теста: всё как на старте (поздний closed, фокус, видимость, площадка)
    reset() {
      mock.script = [];
      setInt('closed'); setRew('closed');
      ['platResume', 'audioOn'].forEach(mock.step);
      if (env.hidden) mock.step('visible');
      if (!env.focused) mock.step('focus');
    }
  };

  const platform = {
    id: 'playgama', language: 'ru',
    get isPaused() { return pauseAgg.total; },
    get isAudioEnabled() { return !audioAgg.total; },
    sendMessage(m, o) { log.push('msg:' + m + (o && o.level ? ':' + o.level : '')); return Promise.resolve(); },
    on, off
  };
  window.__mock = mock;
  window.bridge = {
    EVENT_NAME, INTERSTITIAL_STATE, REWARDED_STATE, platform, advertisement: ads,
    // свои события аналитики (Bridge ≥ 2.3.0: bridge.analytics.send(name, data))
    analytics: { send(n, d) { log.push('analytics:' + n + (d && d.level ? ':' + d.level : '')); } },
    storage: {
      get: k => Promise.resolve(store[k] || null),
      set: (k, v) => { store[k] = v; return Promise.resolve(); }
    },
    // как в базовом адаптере: видимость страницы слушается с момента создания адаптера
    initialize() {
      setVisibility(document.visibilityState);
      document.addEventListener('visibilitychange', () => setVisibility(document.visibilityState));
      window.addEventListener('blur', () => setVisibility('hidden'));
      window.addEventListener('focus', () => setVisibility('visible'));
      return Promise.resolve();
    }
  };
})();
