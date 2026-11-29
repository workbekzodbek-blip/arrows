/*
 * Заглушка SDK CrazyGames v3 (sdk.crazygames.com/crazygames-sdk-v3.js) — только то, что вызывает
 * адаптер crazy_games в playgama-bridge.js 2.4.4: init, user, game, data, ad, banner.
 * Реклама отвечает adError с кодом adsDisabled — как в Basic Launch. Вызовы — в window.__cg.log.
 */
(function () {
  var log = [];
  var store = {};
  window.__cg = { log: log };
  window.CrazyGames = {
    SDK: {
      environment: 'crazygames',
      init: function () { log.push('init'); return Promise.resolve(); },
      user: {
        isUserAccountAvailable: false,
        systemInfo: { countryCode: 'US', device: { type: 'mobile' }, browser: { name: 'chrome' }, os: { name: 'android' } },
        getUser: function () { return Promise.resolve(null); },
        showAuthPrompt: function () { return Promise.reject(new Error('stub')); }
      },
      game: {
        settings: { muteAudio: false },
        addSettingsChangeListener: function () {},
        gameplayStart: function () { log.push('gameplayStart'); },
        gameplayStop: function () { log.push('gameplayStop'); },
        loadingStart: function () { log.push('loadingStart'); },
        loadingStop: function () { log.push('loadingStop'); },
        happytime: function () { log.push('happytime'); }
      },
      data: {
        getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
        setItem: function (k, v) { log.push('data.setItem:' + k); store[k] = String(v); },
        removeItem: function (k) { delete store[k]; }
      },
      ad: {
        requestAd: function (type, cb) {
          log.push('ad:' + type);
          setTimeout(function () { if (cb && cb.adError) cb.adError({ code: 'adsDisabled', message: 'Ads are disabled' }); }, 50);
        },
        hasAdblock: function () { return Promise.resolve(false); }
      },
      banner: {
        requestResponsiveBanner: function () { log.push('banner:request'); return Promise.reject({ code: 'adsDisabled' }); },
        clearAllBanners: function () { log.push('banner:clear'); }
      }
    }
  };
})();
