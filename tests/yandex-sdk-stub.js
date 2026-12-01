/*
 * Заглушка Yandex Games SDK (/sdk.js с домена игры) — только то, что вызывает адаптер yandex
 * в playgama-bridge.js 2.4.4: YaGames.init, environment.i18n, deviceInfo, features.LoadingAPI /
 * GameplayAPI, adv (полноэкранная, за награду, стики-баннер), on('game_api_pause'/'game_api_resume'),
 * getPlayer (гость), getPayments, shortcut, serverTime. Вызовы — в window.__ya.log;
 * window.__ya.emit('game_api_pause') — событие площадки. Язык — window.__yaLang (по умолчанию 'tr').
 */
(function () {
  var log = [];
  var handlers = {};
  var sticky = false;
  window.__ya = {
    log: log,
    emit: function (name) { log.push('emit:' + name); (handlers[name] || []).forEach(function (f) { f(); }); }
  };
  function later(f) { setTimeout(f, 30); }
  var ysdk = {
    environment: { i18n: { lang: window.__yaLang || 'tr', tld: 'com.tr' }, app: { id: '123456' } },
    deviceInfo: { type: 'mobile' },
    features: {
      LoadingAPI: { ready: function () { log.push('LoadingAPI.ready'); } },
      GameplayAPI: {
        start: function () { log.push('GameplayAPI.start'); },
        stop: function () { log.push('GameplayAPI.stop'); }
      }
    },
    on: function (name, f) { (handlers[name] = handlers[name] || []).push(f); },
    serverTime: function () { return Date.now(); },
    shortcut: { canShowPrompt: function () { return Promise.resolve({ canShow: false }); } },
    getPayments: function () { return Promise.resolve({}); },
    getPlayer: function () {
      return Promise.resolve({
        getUniqueID: function () { return 'ya-guest-1'; },
        isAuthorized: function () { return false; },
        getName: function () { return ''; },
        getPhoto: function () { return ''; },
        getPayingStatus: function () { return 'unknown'; },
        getData: function () { return Promise.resolve({}); },
        setData: function () { return Promise.resolve(); }
      });
    },
    adv: {
      getBannerAdvStatus: function () { return Promise.resolve({ stickyAdvIsShowing: sticky }); },
      showBannerAdv: function () { log.push('adv.showBannerAdv'); sticky = true; return Promise.resolve({ stickyAdvIsShowing: true }); },
      hideBannerAdv: function () { log.push('adv.hideBannerAdv'); sticky = false; return Promise.resolve({ stickyAdvIsShowing: false }); },
      showFullscreenAdv: function (o) {
        log.push('adv.showFullscreenAdv');
        var cb = (o && o.callbacks) || {};
        later(function () {
          if (cb.onOpen) cb.onOpen();
          later(function () { if (cb.onClose) cb.onClose(true); });
        });
      },
      showRewardedVideo: function (o) {
        log.push('adv.showRewardedVideo');
        var cb = (o && o.callbacks) || {};
        later(function () {
          if (cb.onOpen) cb.onOpen();
          later(function () {
            if (cb.onRewarded) cb.onRewarded();
            later(function () { if (cb.onClose) cb.onClose(); });
          });
        });
      }
    },
    leaderboards: {
      setScore: function () { log.push('leaderboards.setScore'); return Promise.resolve(); },
      getEntries: function () { log.push('leaderboards.getEntries'); return Promise.resolve({ entries: [] }); }
    }
  };
  window.YaGames = { init: function () { log.push('init'); return Promise.resolve(ysdk); } };
})();
