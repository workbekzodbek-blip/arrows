/*
 * Мок «живой площадки» вместо playgama-bridge.js (только для тестов, в архив не входит).
 * Эмулирует Bridge 2.4.4 (platform.id = 'playgama'): события паузы/звука площадки,
 * состояния рекламы, а также окно игры в iframe: document.hidden, document.hasFocus(),
 * blur/focus окна. Сценарий показа рекламы задаёт тест: window.__mock.script = [...шаги].
 * Шаги: adOpened, adRewarded, adClosed, adFailed, platPause, platResume, audioOff, audioOn,
 *       hidden, visible, blur, focus, wait:<мс>.
 */
(function () {
  'use strict';
  const listeners = {};
  const emit = (ev, v) => (listeners[ev] || []).slice().forEach(fn => { try { fn(v); } catch (e) { console.error(e); } });
  const on = (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); };
  const off = (ev, fn) => { listeners[ev] = (listeners[ev] || []).filter(f => f !== fn); };

  // окружение iframe
  const env = { hidden: false, focused: true };
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => env.hidden });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => env.hidden ? 'hidden' : 'visible' });
  document.hasFocus = () => env.focused;
  // реальная площадка: window.focus() из iframe фокус не возвращает
  window.focus = () => {};

  const EVENT_NAME = {
    PAUSE_STATE_CHANGED: 'pause_state_changed', AUDIO_STATE_CHANGED: 'audio_state_changed',
    INTERSTITIAL_STATE_CHANGED: 'interstitial_state_changed', REWARDED_STATE_CHANGED: 'rewarded_state_changed'
  };
  const INTERSTITIAL_STATE = { LOADING: 'loading', OPENED: 'opened', CLOSED: 'closed', FAILED: 'failed' };
  const REWARDED_STATE = { LOADING: 'loading', OPENED: 'opened', REWARDED: 'rewarded', CLOSED: 'closed', FAILED: 'failed' };
  const store = {};
  const log = [];

  const mock = {
    env, log, script: ['adOpened', 'adClosed'], running: false,
    step(s) {
      log.push(s);
      const kind = mock.kind;
      const adEv = kind === 'rewarded' ? EVENT_NAME.REWARDED_STATE_CHANGED : EVENT_NAME.INTERSTITIAL_STATE_CHANGED;
      const setAd = st => { if (kind === 'rewarded') ads.rewardedState = st; else ads.interstitialState = st; emit(adEv, st); };
      switch (s) {
        case 'adOpened': setAd('opened'); break;
        case 'adRewarded': setAd('rewarded'); break;
        case 'adClosed': setAd('closed'); break;
        case 'adFailed': setAd('failed'); break;
        case 'platPause': platform.isPaused = true; emit(EVENT_NAME.PAUSE_STATE_CHANGED, true); break;
        case 'platResume': platform.isPaused = false; emit(EVENT_NAME.PAUSE_STATE_CHANGED, false); break;
        case 'audioOff': platform.isAudioEnabled = false; emit(EVENT_NAME.AUDIO_STATE_CHANGED, false); break;
        case 'audioOn': platform.isAudioEnabled = true; emit(EVENT_NAME.AUDIO_STATE_CHANGED, true); break;
        case 'hidden': env.hidden = true; document.dispatchEvent(new Event('visibilitychange')); break;
        case 'visible': env.hidden = false; document.dispatchEvent(new Event('visibilitychange')); break;
        case 'blur': env.focused = false; window.dispatchEvent(new Event('blur')); break;
        case 'focus': env.focused = true; window.dispatchEvent(new Event('focus')); break;
        default: break;
      }
    },
    async play(kind) {
      mock.kind = kind; mock.running = true;
      if (kind === 'rewarded') ads.rewardedState = 'loading'; else ads.interstitialState = 'loading';
      for (const s of mock.script) {
        // шаги идут вперемешку с кадрами игры, как на площадке
        const ms = s.startsWith('wait:') ? +s.slice(5) : 16 + Math.floor(Math.random() * 40);
        await new Promise(r => setTimeout(r, ms));
        if (!s.startsWith('wait:')) mock.step(s);
      }
      mock.running = false;
    }
  };

  const platform = {
    id: 'playgama', language: 'ru', isPaused: false, isAudioEnabled: true,
    sendMessage(m, o) { log.push('msg:' + m + (o && o.level ? ':' + o.level : '')); return Promise.resolve(); },
    on, off
  };
  const ads = {
    interstitialState: null, rewardedState: null, isBannerSupported: true,
    showBanner() {}, hideBanner() {},
    showInterstitial() { mock.play('interstitial'); },
    showRewarded() { mock.play('rewarded'); },
    on, off
  };
  window.__mock = mock;
  window.bridge = {
    EVENT_NAME, INTERSTITIAL_STATE, REWARDED_STATE, platform, advertisement: ads,
    storage: {
      get: k => Promise.resolve(store[k] || null),
      set: (k, v) => { store[k] = v; return Promise.resolve(); }
    },
    initialize: () => Promise.resolve()
  };
})();
