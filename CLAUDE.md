# Проект: «Логика стрелок» / Arrow Logic — головоломка для Яндекс Игр и других площадок (через Playgama Bridge)

## Название
- ru: «Логика стрелок»; все остальные языки (en, es, pt, de, fr, it, pl, tr, ja): «Arrow Logic» — бренд, не переводим.
- Должно точно совпадать с названием в консолях площадок. Источник — ключ `title` в i18n (заголовок меню и document.title); в index.html по умолчанию `<title>Arrow Logic</title>`.

## Стек
- Чистый HTML5 + CSS + JavaScript, Canvas 2D. Без движков, фреймворков, сборщиков и npm-зависимостей.
- Никаких внешних запросов, CDN, шрифтов и ссылок. Единственный SDK — Playgama Bridge, лежит локально (`playgama-bridge.js`); запросы делает только он сам (SDK площадки, её реклама/облако).

## Архитектура
- Модули: Game, Platform, LevelGenerator, Board, Renderer, UI, SaveManager, Lives, AdsManager, AudioManager (+ Music), i18n.
- Реальное время (жизни) — только через getNow() (серверное время площадки, иначе Date.now()); на паузе не останавливается.
- Игровое время (анимации, задержки win/lose) — только через nowSec()/Game.delay(): на паузе стоит. Не использовать setTimeout для игровых событий.
- Все тексты только через i18n: ru, en, es, pt (бразильский), de, fr, it, pl, tr, ja. Новый ключ — сразу во все 10 языков, переводы короткие «игровые»; после правок текстов проверять вёрстку на 320 и 390 px для каждого языка (de/fr самые длинные). Для японского — только системные шрифты (`html:lang(ja)` в style.css).
- Сохранения только через SaveManager, реклама только через AdsManager, звук только через AudioManager, всё остальное от площадки — только через Platform. Прямые обращения к `window.bridge` — только в Platform, SaveManager и AdsManager.
- Генератор уровней детерминирован от seed = номер уровня; у каждого уровня гарантировано решение (обратная сборка). Не ломать это свойство.

## Playgama Bridge (v2.4.4)
- Файл `playgama-bridge.js` (лицензия LGPL-3.0 — файл не модифицировать) — копия `dist/playgama-bridge.js` из npm `@playgama/bridge@2.4.4` (все адаптеры площадок внутри, без CDN). Обновлять только целиком на новый релиз из github.com/playgama/bridge, сверяя API по исходникам/README этого релиза.
- Конфиг `playgama-bridge-config.json` рядом с index.html: `loadingScreenType: none`, плейсменты рекламы `level_complete` (интерстишл), `hint` и `restore_lives` (за награду). ID игр площадок — в `platforms.<id>` этого файла, если площадка требует.
- Старт: `Game.init()` → `Platform.init()` = `bridge.initialize()` (таймаут 15 с). Ошибка/таймаут → игра всё равно стартует: реклама выключена (на реальной площадке) или заглушка (локально), сохранения в localStorage.
- Локально Bridge определяет платформу как `mock`: реклама — заглушка AdsManager, серверное время не запрашивается, аналитика Bridge не шлётся. Запускать через локальный сервер (`python3 -m http.server`), т.к. по `file://` браузер не даёт Bridge прочитать конфиг (игра работает, но в консоли ошибки).

Где какие методы Bridge вызываются:
| Что | Где | Вызов Bridge |
|---|---|---|
| Инициализация | Platform.init | `bridge.initialize()` |
| Серверное время | Platform.init → getNow() | `bridge.platform.getServerTime()` (кроме mock) |
| Язык | Lang.detect | `bridge.platform.language` → код до `-`/`_` (pt-BR → pt); поддерживаемый → он, иначе en. `?lang=xx` в адресе — только для ручной проверки |
| Игра готова | Game.init, после отрисовки меню | `sendMessage('game_ready')` (на Яндексе = LoadingAPI.ready) |
| Разметка геймплея | Game: startLevel / win / lose / setPause | `sendMessage('level_started' / 'level_completed' / 'level_failed' / 'level_paused' / 'level_resumed', { level })` (на Яндексе = GameplayAPI.start/stop) |
| Пауза и звук площадки | Game.bindSystem | `bridge.platform.on(PAUSE_STATE_CHANGED)`, `on(AUDIO_STATE_CHANGED)` |
| Межстраничная реклама | AdsManager.showInterstitial (Game.next) | `bridge.advertisement.showInterstitial('level_complete')` + `INTERSTITIAL_STATE_CHANGED` |
| Реклама за награду | AdsManager.showRewarded (Game.hint, Game.restoreLives) | `showRewarded('hint' / 'restore_lives')` + `REWARDED_STATE_CHANGED`; награда только при состоянии `rewarded` |
| Баннер | AdsManager.showBanner/hideBanner (меню, победа, «Нет жизней» / старт уровня) | `showBanner('bottom')`, `hideBanner()` — если `isBannerSupported` |
| Сохранения | SaveManager.load/save | `bridge.storage.get/set('arrows_save_v1')` (облако, если доступно; иначе Bridge сам пишет в localStorage), фолбэк — localStorage |

## Требования площадок (держать в голове всегда)
- game_ready — только когда игрок может начать играть (меню отрисовано), один раз.
- Звук и игра на паузе при потере фокуса (visibilitychange, blur/focus, пауза площадки) и во время рекламы. Таймер сердец при этом идёт.
- Язык — только от площадки через Bridge; navigator.language не использовать. `?lang=xx` — только для тестов.
- Частоту интерстишлов контролирует Bridge/площадка; свой лимит не добавлять. Награда за rewarded — только после реального просмотра.
- Реклама только после game_ready (Bridge сам не покажет интерстишл раньше).
- Адаптив: телефон (портрет) и ПК, без скролла страницы, без выделения текста и контекстного меню.

## Звук и музыка
- Граф AudioManager: `sfx` (звуки, вкл/выкл) и `musicBus` (музыка, вкл/выкл) → `master` (плавная пауза: 0.45 с в тишину, затем suspend; возврат 1.2 с) → выход. Настройки `muted` (звуки) и `musicMuted` (музыка) — в SaveManager; кнопки «Музыка» и «Звуки» в HUD и в углу меню.
- Music — генеративная музыка без файлов: пэды на септаккордах (2 банка с кроссфейдом), бас, пул из 8 голосов «челесты», эхо; прогрессии в до мажоре, мелодия — блуждание по пентатонике E4–A5 с мотивами. Все узлы создаются один раз в `Music.build()` — во время игры только автоматизация параметров, новых узлов не создавать.
- AudioContext создаётся только по первому касанию (unlock), музыка нарастает 2.5 с. Громкость `MUSIC_VOLUME` подобрана замером: в среднем на 7–18 дБ тише звуков игры; при изменении звуков или музыки перемерять.

## Сборка архива для площадок
- `./build-zip.sh` → `dist/arrows.zip`: index.html, style.css, game.js, playgama-bridge.js, playgama-bridge-config.json в корне архива. Пересобирать после каждого изменения этих файлов и коммитить вместе с ними.

## Правила работы
- Вноси минимальные точечные правки, не переписывай файлы целиком без необходимости.
- После каждой задачи кратко пиши: что изменено и что мне проверить руками на телефоне.
- Коммить с понятными сообщениями на русском.
