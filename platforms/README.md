# Платформенные отличия сборок

Код игры общий (`index.html`, `style.css`, `game.js`, `playgama-bridge.js`, `playgama-bridge-config.json` в корне).
`platforms/<имя>/` — файлы, которые при сборке **заменяют** одноимённые общие файлы в архиве `dist/<имя>/arrows.zip`
(подставляются только файлы из списка архива; этот README и прочее не попадают).

- `playgama/` — пусто: сборка = общие файлы как есть.
- `crazygames/playgama-bridge-config.json` — конфиг Bridge для CrazyGames:
  - `sendAnalyticsEvents: false` — Bridge не шлёт свою аналитику на api.playgama.com (на CrazyGames — только запросы SDK площадки);
  - `arrows.ads` — виды рекламы игры (`interstitial`, `rewarded`, `banner`); `false` — не запрашивать; при `rewarded: false`
    «Подсказка» бесплатная, 1 раз на уровень, бустеры — только из запаса и подарков дня (без значка AD), а «Продолжить (+1 ❤)» скрыт. Сейчас всё `false` — Basic Launch, реклама отключена площадкой.
    **Full Launch:** поставить `true` (или убрать ключ `arrows`) и пересобрать.
- `yandex/playgama-bridge-config.json` — конфиг Bridge для Яндекс Игр (Bridge узнаёт Яндекс по домену `*.yandex.net`,
  SDK `/sdk.js` — с домена игры):
  - `sendAnalyticsEvents: false` — без запросов на api.playgama.com (на Яндексе только SDK площадки);
  - нет `saas` и `leaderboards` — таблицы лидеров Playgama на Яндексе нет, кнопки скрыты;
  - `arrows.ads.banner: "sticky"` — стики-баннер Яндекса показывается один раз после game_ready и не прячется
    (он вне поля игры, iframe ужимается; скрытие на каждом уровне дёргало бы поле). Интерстишл и rewarded — включены.
  - Тест: `./build-zip.sh yandex && node tests/yandex.test.js`.

Сборка: `./build-zip.sh` (все), `./build-zip.sh crazygames`, `./build-zip.sh playgama`, `./build-zip.sh yandex`.
