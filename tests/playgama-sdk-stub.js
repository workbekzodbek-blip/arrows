/*
 * Заглушка внешнего SDK площадки Playgama (https://playgama.com/platform-sdk/v1.js) — только
 * для теста с НАСТОЯЩИМ playgama-bridge.js (node tests/ad-pause.test.js --real-bridge):
 * адаптер Playgama, агрегатор паузы, обработчики blur/focus и модуль рекламы — из Bridge,
 * подменено только то, что Bridge грузит с площадки. Ниже — ровно те части SDK, которые
 * вызывает адаптер Playgama в Bridge 2.4.4 (advService.subscribeToAdStateChanges и т.д.).
 * Сценарий показа рекламы — как в tests/mock-platform.js: window.__mock.script = [...шаги].
 * Шаги: adOpened, adRewarded, adClosed, adFailed (→ колбэк SDK open/rewarded/close/error),
 *       hidden, visible, blur, focus (tests/env-shim.js), wait:<мс>.
 * Шагов platPause/platResume/audioOff/audioOn у Playgama нет (адаптер их не шлёт).
 */
(function () {
  'use strict';
  const { envStep } = window.__shim;   // tests/env-shim.js
  const log = [];
  const store = {};
  let adCb = null;
  const sdkEvent = (kind, state) => { if (adCb) adCb(kind, state, {}); };

  const mock = {
    log, script: ['adOpened', 'adClosed'], running: false, kind: null, real: true,
    step(s) {
      log.push(s);
      switch (s) {
        case 'adOpened': sdkEvent(mock.kind, 'open'); break;
        case 'adRewarded': sdkEvent('rewarded', 'rewarded'); break;
        case 'adClosed': sdkEvent(mock.kind, 'close'); break;
        case 'adFailed': sdkEvent(mock.kind, 'error'); break;
        default: envStep(s); break;
      }
    },
    async play(kind) {
      mock.kind = kind; mock.running = true;
      for (const s of mock.script) {
        const ms = s.startsWith('wait:') ? +s.slice(5) : 16 + Math.floor(Math.random() * 40);
        await new Promise(r => setTimeout(r, ms));
        if (!s.startsWith('wait:')) mock.step(s);
      }
      mock.running = false;
    },
    // между сценариями: поздний close у «залипшей» рекламы, вкладка видна, фокус у игры
    reset() {
      mock.script = [];
      sdkEvent('interstitial', 'close');
      sdkEvent('rewarded', 'close');
      if (window.__shim.env.hidden) envStep('visible');
      if (!window.__shim.env.focused) envStep('focus');
    }
  };
  window.__mock = mock;

  window.PLAYGAMA_SDK = {
    advService: {
      subscribeToAdStateChanges(cb) { adCb = cb; },
      // площадка сама решает частоту рекламы (иначе Bridge держит свои паузы между интерстишлами)
      configureAdFrequency: () => Promise.resolve(true),
      showInterstitial() { mock.play('interstitial'); },
      showRewarded() { mock.play('rewarded'); },
      showAdvancedBanners: () => Promise.resolve(),
      hideAdvancedBanners() {},
      checkAdBlock: () => Promise.resolve(false)
    },
    platformService: {
      isReady: Promise.resolve(),
      getLanguage: () => 'ru',
      getIsCloudSaveSupported: () => true,
      getIsPlayerAuthorizationSupported: () => false,
      getIsPaymentsSupported: () => false,
      getAdditionalParams: () => ({})
    },
    gameService: {
      gameReady() { log.push('msg:game_ready'); },
      sendMessage(m, o) { log.push('msg:' + m + (o && o.level ? ':' + o.level : '')); }
    },
    cloudSaveApi: {
      getState: () => Promise.resolve(Object.assign({}, store)),
      setItems: items => { Object.assign(store, items); return Promise.resolve(); }
    },
    storageApi: { setItems() {}, deleteItems() {} }
  };
})();
