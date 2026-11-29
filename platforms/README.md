# Платформенные отличия сборок

Код игры общий (`index.html`, `style.css`, `game.js`, `playgama-bridge.js`, `playgama-bridge-config.json` в корне).
`platforms/<имя>/` — файлы, которые при сборке **заменяют** одноимённые общие файлы в архиве `dist/<имя>/arrows.zip`
(подставляются только файлы из списка архива; этот README и прочее не попадают).

- `playgama/` — пусто: сборка = общие файлы как есть.
- `crazygames/playgama-bridge-config.json` — конфиг Bridge для CrazyGames:
  - `sendAnalyticsEvents: false` — Bridge не шлёт свою аналитику на api.playgama.com (на CrazyGames — только запросы SDK площадки);
  - `arrows.ads` — виды рекламы игры (`interstitial`, `rewarded`, `banner`); `false` — не запрашивать; при `rewarded: false`
    «Подсказка» бесплатная, 1 раз на уровень, а «Продолжить (+1 ❤)» скрыт. Сейчас всё `false` — Basic Launch, реклама отключена площадкой.
    **Full Launch:** поставить `true` (или убрать ключ `arrows`) и пересобрать.

Сборка: `./build-zip.sh` (все), `./build-zip.sh crazygames`, `./build-zip.sh playgama`.
