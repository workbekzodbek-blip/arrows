/*
 * «Логика стрелок» / Arrow Logic — логическая головоломка для Яндекс Игр и других площадок.
 * Canvas 2D, без движков и внешних библиотек.
 *
 * Модули: CONFIG, I18N/Lang, Platform (Playgama Bridge), LevelGenerator,
 *         Board, Renderer, UI, SaveManager, Lives, AdsManager, AudioManager, Debug, Game.
 */
'use strict';

(function (global) {

  // ============================================================
  // CONFIG
  // ============================================================
  const CONFIG = {
    LIVES: 3,                   // сердец на ВЕСЬ забег: между уровнями не восстанавливаются
    MAX_CONTINUES: 2,           // «Продолжить за рекламу» (+1 сердце) — не больше 2 раз за ВЕСЬ забег
    TUTORIAL_LEVELS: 2,         // уровни 1–2 — обучение 4×4
    // Межстраничная после уровня — не на уровнях 1–NO_AD_LEVELS забега и не в первые NO_AD_FIRST_SEC с
    // игрового времени забега (run.playSec: только идущий уровень, без пауз и рекламы). «Продолжить» —
    // тот же забег (счёт не сбрасывается), новый забег — заново.
    NO_AD_LEVELS: 2,
    NO_AD_FIRST_SEC: 60,
    IDLE_HINT_SEC: 8,           // обучение (уровни 1–2 у нового игрока): после 8 с бездействия — кольцо на одной свободной стрелке
    SHAPES_FROM_LEVEL: 12,      // фигурные поля с этого уровня
    SHAPE_CHANCE: 0.4,          // доля фигурных уровней после SHAPES_FROM_LEVEL
    THEMED_EVERY: 5,            // каждый 5-й уровень — фигура-картинка (сердце, звезда, кот, домик, ракета; в декабре — ёлка, снежинка, подарок)
    MAX_COLS: 10,
    MAX_ROWS: 12,
    CURVE_END_LEVEL: 40,        // к этому уровню сложность выходит на максимум
    TIP_UNTIL_LEVEL: 2,         // подсказка-текст внизу на первых уровнях (пока рекорд маленький)
    SAVE_KEY: 'arrows_save_v1',
    FAKE_AD_MS: 1200,           // длительность рекламы-заглушки (только локально)
    BRIDGE_INIT_TIMEOUT_MS: 8000,  // не дождались bridge.initialize() — стартуем без него (позже — подхватим)
    STORAGE_TIMEOUT_MS: 4000,   // облачное сохранение не ответило — берём localStorage
    AD_OPEN_TIMEOUT_MS: 20000,  // реклама так и не открылась — возвращаем игру
    AD_BLUR_GRACE_MS: 1500,     // blur окна в течение стольких мс после рекламы — от неё, не пауза
    WIN_AD_DELAY_MS: 600,       // уровень пройден: короткая анимация победы, затем сразу интерстишл
    AD_STUCK_MS: 1000,          // касание в игре позже стольких мс от старта рекламы: реклама экран уже не закрывает
    AD_REWARDED_CLOSE_MS: 2000, // после состояния rewarded ждём closed не дольше — дальше реклама считается закрытой
    COMBO_RESET_SEC: 2.5,       // нарастающий звук улёта: пауза между тапами дольше — снова с первой ступени
    DEBUG_TAPS: 5,              // столько быстрых тапов по «Уровень N» в HUD — отладочная панель
    DEBUG_SHOW_EVENTS: 40       // событий в панели (в «Скопировать лог» — до 200)
  };

  // 0 — вверх, 1 — вправо, 2 — вниз, 3 — влево
  const DIRS = [
    { dx: 0, dy: -1, angle: 0 },
    { dx: 1, dy: 0, angle: Math.PI / 2 },
    { dx: 0, dy: 1, angle: Math.PI },
    { dx: -1, dy: 0, angle: -Math.PI / 2 }
  ];

  // ============================================================
  // Утилиты
  // ============================================================
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const Ease = {
    outBack(t, s = 1.70158) { const u = t - 1; return 1 + (s + 1) * u * u * u + s * u * u; },
    outCubic(t) { const u = 1 - t; return 1 - u * u * u; },
    inCubic(t) { return t * t * t; },
    inQuad(t) { return t * t; }
  };
  function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function mixColor(a, b, t) {
    const ca = hexToRgb(a), cb = hexToRgb(b);
    return 'rgb(' + Math.round(lerp(ca[0], cb[0], t)) + ',' +
      Math.round(lerp(ca[1], cb[1], t)) + ',' + Math.round(lerp(ca[2], cb[2], t)) + ')';
  }
  // Игровые часы (сек) для анимаций и игровых задержек: на паузе стоят.
  const Clock = {
    pausedAt: null,
    lost: 0,
    now() {
      const real = performance.now() / 1000;
      return (this.pausedAt !== null ? this.pausedAt : real) - this.lost;
    },
    setPaused(p) {
      const real = performance.now() / 1000;
      if (p && this.pausedAt === null) this.pausedAt = real;
      else if (!p && this.pausedAt !== null) { this.lost += real - this.pausedAt; this.pausedAt = null; }
    }
  };
  const nowSec = () => Clock.now();

  // ============================================================
  // I18N
  // ============================================================
  // Языки: ru, en, es, pt (бразильский), de, fr, it, pl, tr, ja.
  // Название игры (title) — как в консолях площадок: ru «Логика стрелок»,
  // остальные языки — бренд «Arrow Logic» (не переводим).
  // Переводы — короткие, «игровые», не дословные. Во французском перед ! : стоит
  // неразрывный пробел ( ), чтобы знак не переносился на новую строку.
  const I18N = {
    ru: {
      title: 'Логика стрелок',
      play: 'Играть',
      level: 'Уровень {n}',
      hint: 'Подсказка',
      tip: 'Нажми на стрелку — она улетит, если путь свободен',
      next: 'Дальше',
      levelDone: 'Уровень {n} пройден',
      praise1: 'Отлично!',
      praise2: 'Здорово!',
      praise3: 'Так держать!',
      praise4: 'Блестяще!',
      gameOver: 'Игра окончена',
      levelsPassed: 'Пройдено уровней',
      best: 'Рекорд: {n}',
      newBest: 'Новый рекорд!',
      continueRun: 'Продолжить забег',
      toMenu: 'В меню',
      continueAd: 'Продолжить',
      restart: 'Начать заново',
      adNotWatched: 'Реклама закрыта раньше — без награды',
      adBadge: 'AD',
      livesLabel: 'Жизни',
      soundLabel: 'Звуки',
      musicLabel: 'Музыка',
      adRewarded: 'Реклама за награду…',
      adInterstitial: 'Реклама…',
      adTapToClose: 'Нажми, чтобы закрыть без награды',
      adUnavailable: 'Реклама сейчас недоступна, попробуй позже',
      hintActive: 'Подсказка уже на поле',
      debugCopy: 'Скопировать лог',
      debugCopied: 'Лог скопирован',
      debugCopyManual: 'Выдели текст и скопируй',
      debugClose: 'Закрыть',
      leaders: 'Лидеры',
      leaderboard: 'Таблица лидеров',
      lbPlayer: 'Игрок',
      lbLevel: 'Уровень',
      lbLoading: 'Загрузка…',
      lbError: 'Не удалось загрузить',
      lbEmpty: 'Пока пусто — стань первым!',
      you: 'Ты',
      playerN: 'Игрок #{id}',
      yourPlace: 'Твоё место: {n}',
      yourBest: 'Твой рекорд: {n}',
      back: 'Назад',
      lbPassed: '🔥 Ты обогнал {name}! Теперь ты {n}-й',
      lbNext: 'Следующий: {name} — уровень {n} (ещё {k})',
      lbFirst: '👑 Ты на первом месте!',
      paused: 'Пауза',
      tapToResume: 'Нажми, чтобы продолжить',
      wasBest: 'Было: {n}',
      tutTap: 'Нажми!',
      tutBlocked: 'Путь занят — сначала освободи',
      bomb: 'Бомба',
      hammer: 'Молот',
      undo: 'Отмена',
      cancel: 'Отменить',
      pickBomb: 'Выбери клетку — взрыв 3×3',
      pickHammer: 'Выбери стрелку',
      undoNothing: 'Ошибок на уровне не было',
      dailyTitle: 'Ежедневный подарок',
      dailyDay: 'День {n}',
      dailyOpen: 'Открыть',
      dailyClaim: 'Забрать',
      dailyNote: 'Заходи каждый день: на 7-й — сундук!'
    },
    en: {
      title: 'Arrow Logic',
      play: 'Play',
      level: 'Level {n}',
      hint: 'Hint',
      tip: 'Tap an arrow — it flies away if its path is clear',
      next: 'Next',
      levelDone: 'Level {n} cleared',
      praise1: 'Great!',
      praise2: 'Nice!',
      praise3: 'Keep it up!',
      praise4: 'Brilliant!',
      gameOver: 'Game over',
      levelsPassed: 'Levels cleared',
      best: 'Best: {n}',
      newBest: 'New record!',
      continueRun: 'Continue run',
      toMenu: 'Menu',
      continueAd: 'Continue',
      restart: 'Restart',
      adNotWatched: 'Ad closed early — no reward',
      adBadge: 'AD',
      livesLabel: 'Lives',
      soundLabel: 'Sounds',
      musicLabel: 'Music',
      adRewarded: 'Ad for a reward…',
      adInterstitial: 'Advertisement…',
      adTapToClose: 'Tap to close without reward',
      adUnavailable: 'Ad is not available right now, try again later',
      hintActive: 'A hint is already shown',
      debugCopy: 'Copy log',
      debugCopied: 'Log copied',
      debugCopyManual: 'Select the text and copy it',
      debugClose: 'Close',
      leaders: 'Leaders',
      leaderboard: 'Leaderboard',
      lbPlayer: 'Player',
      lbLevel: 'Level',
      lbLoading: 'Loading…',
      lbError: 'Couldn’t load',
      lbEmpty: 'No one here yet — be the first!',
      you: 'You',
      playerN: 'Player #{id}',
      yourPlace: 'Your rank: {n}',
      yourBest: 'Your best: {n}',
      back: 'Back',
      lbPassed: '🔥 You passed {name}! Now #{n}',
      lbNext: 'Next: {name} — level {n} ({k} to go)',
      lbFirst: '👑 You’re #1!',
      paused: 'Paused',
      tapToResume: 'Tap to continue',
      wasBest: 'Previous: {n}',
      tutTap: 'Tap!',
      tutBlocked: 'Path blocked — clear it first',
      bomb: 'Bomb',
      hammer: 'Hammer',
      undo: 'Undo',
      cancel: 'Cancel',
      pickBomb: 'Pick a cell — 3×3 blast',
      pickHammer: 'Pick an arrow',
      undoNothing: 'No mistakes to undo',
      dailyTitle: 'Daily gift',
      dailyDay: 'Day {n}',
      dailyOpen: 'Open',
      dailyClaim: 'Collect',
      dailyNote: 'Come back daily: day 7 is a chest!'
    },
    es: {
      title: 'Arrow Logic',
      play: 'Jugar',
      level: 'Nivel {n}',
      hint: 'Pista',
      tip: 'Toca una flecha: saldrá volando si el camino está libre',
      next: 'Siguiente',
      levelDone: 'Nivel {n} superado',
      praise1: '¡Genial!',
      praise2: '¡Bien hecho!',
      praise3: '¡Sigue así!',
      praise4: '¡Brillante!',
      gameOver: 'Fin de la partida',
      levelsPassed: 'Niveles superados',
      best: 'Récord: {n}',
      newBest: '¡Nuevo récord!',
      continueRun: 'Seguir la partida',
      toMenu: 'Menú',
      continueAd: 'Continuar',
      restart: 'Reiniciar',
      adNotWatched: 'Anuncio cerrado antes: sin premio',
      adBadge: 'AD',
      livesLabel: 'Vidas',
      soundLabel: 'Sonidos',
      musicLabel: 'Música',
      adRewarded: 'Anuncio con recompensa…',
      adInterstitial: 'Anuncio…',
      adTapToClose: 'Toca para cerrar sin recompensa',
      adUnavailable: 'No hay anuncios ahora. Inténtalo más tarde',
      hintActive: 'Ya tienes una pista en el tablero',
      debugCopy: 'Copiar registro',
      debugCopied: 'Registro copiado',
      debugCopyManual: 'Selecciona el texto y cópialo',
      debugClose: 'Cerrar',
      leaders: 'Líderes',
      leaderboard: 'Clasificación',
      lbPlayer: 'Jugador',
      lbLevel: 'Nivel',
      lbLoading: 'Cargando…',
      lbError: 'No se pudo cargar',
      lbEmpty: 'Aún no hay nadie. ¡Sé el primero!',
      you: 'Tú',
      playerN: 'Jugador #{id}',
      yourPlace: 'Tu puesto: {n}',
      yourBest: 'Tu récord: {n}',
      back: 'Atrás',
      lbPassed: '🔥 ¡Superaste a {name}! Ahora eres #{n}',
      lbNext: 'Siguiente: {name} — nivel {n} (faltan {k})',
      lbFirst: '👑 ¡Estás en primer lugar!',
      paused: 'Pausa',
      tapToResume: 'Toca para continuar',
      wasBest: 'Antes: {n}',
      tutTap: '¡Toca!',
      tutBlocked: 'Camino ocupado: libéralo primero',
      bomb: 'Bomba',
      hammer: 'Martillo',
      undo: 'Deshacer',
      cancel: 'Cancelar',
      pickBomb: 'Elige casilla: explosión 3×3',
      pickHammer: 'Elige una flecha',
      undoNothing: 'No hay errores que deshacer',
      dailyTitle: 'Regalo diario',
      dailyDay: 'Día {n}',
      dailyOpen: 'Abrir',
      dailyClaim: 'Recoger',
      dailyNote: 'Vuelve cada día: ¡el día 7, un cofre!'
    },
    pt: {
      title: 'Arrow Logic',
      play: 'Jogar',
      level: 'Nível {n}',
      hint: 'Dica',
      tip: 'Toque em uma seta: ela sai voando se o caminho estiver livre',
      next: 'Próximo',
      levelDone: 'Nível {n} concluído',
      praise1: 'Ótimo!',
      praise2: 'Muito bem!',
      praise3: 'Continue assim!',
      praise4: 'Brilhante!',
      gameOver: 'Fim de jogo',
      levelsPassed: 'Níveis concluídos',
      best: 'Recorde: {n}',
      newBest: 'Novo recorde!',
      continueRun: 'Continuar partida',
      toMenu: 'Menu',
      continueAd: 'Continuar',
      restart: 'Recomeçar',
      adNotWatched: 'Anúncio fechado antes: sem prêmio',
      adBadge: 'AD',
      livesLabel: 'Vidas',
      soundLabel: 'Sons',
      musicLabel: 'Música',
      adRewarded: 'Anúncio com recompensa…',
      adInterstitial: 'Anúncio…',
      adTapToClose: 'Toque para fechar sem recompensa',
      adUnavailable: 'Nenhum anúncio agora. Tente mais tarde',
      hintActive: 'A dica já está no tabuleiro',
      debugCopy: 'Copiar log',
      debugCopied: 'Log copiado',
      debugCopyManual: 'Selecione o texto e copie',
      debugClose: 'Fechar',
      leaders: 'Líderes',
      leaderboard: 'Ranking',
      lbPlayer: 'Jogador',
      lbLevel: 'Nível',
      lbLoading: 'Carregando…',
      lbError: 'Não foi possível carregar',
      lbEmpty: 'Ninguém ainda — seja o primeiro!',
      you: 'Você',
      playerN: 'Jogador #{id}',
      yourPlace: 'Sua posição: {n}',
      yourBest: 'Seu recorde: {n}',
      back: 'Voltar',
      lbPassed: '🔥 Você ultrapassou {name}! Agora é #{n}',
      lbNext: 'Próximo: {name} — nível {n} (faltam {k})',
      lbFirst: '👑 Você está em 1º lugar!',
      paused: 'Pausado',
      tapToResume: 'Toque para continuar',
      wasBest: 'Antes: {n}',
      tutTap: 'Toque!',
      tutBlocked: 'Caminho bloqueado: libere primeiro',
      bomb: 'Bomba',
      hammer: 'Martelo',
      undo: 'Desfazer',
      cancel: 'Cancelar',
      pickBomb: 'Escolha a casa: explosão 3×3',
      pickHammer: 'Escolha uma seta',
      undoNothing: 'Nenhum erro para desfazer',
      dailyTitle: 'Presente diário',
      dailyDay: 'Dia {n}',
      dailyOpen: 'Abrir',
      dailyClaim: 'Pegar',
      dailyNote: 'Volte todo dia: no 7º, um baú!'
    },
    de: {
      title: 'Arrow Logic',
      play: 'Spielen',
      level: 'Level {n}',
      hint: 'Tipp',
      tip: 'Tippe auf einen Pfeil – er fliegt los, wenn der Weg frei ist',
      next: 'Weiter',
      levelDone: 'Level {n} geschafft',
      praise1: 'Super!',
      praise2: 'Stark!',
      praise3: 'Weiter so!',
      praise4: 'Genial!',
      gameOver: 'Spiel vorbei',
      levelsPassed: 'Geschaffte Level',
      best: 'Rekord: {n}',
      newBest: 'Neuer Rekord!',
      continueRun: 'Weiterspielen',
      toMenu: 'Menü',
      continueAd: 'Weiter',
      restart: 'Neu starten',
      adNotWatched: 'Werbung abgebrochen – keine Belohnung',
      adBadge: 'AD',
      livesLabel: 'Leben',
      soundLabel: 'Soundeffekte',
      musicLabel: 'Musik',
      adRewarded: 'Werbung für eine Belohnung…',
      adInterstitial: 'Werbung…',
      adTapToClose: 'Tippen zum Schließen ohne Belohnung',
      adUnavailable: 'Gerade keine Werbung verfügbar. Versuch es später',
      hintActive: 'Der Tipp ist schon auf dem Feld',
      debugCopy: 'Log kopieren',
      debugCopied: 'Log kopiert',
      debugCopyManual: 'Text markieren und kopieren',
      debugClose: 'Schließen',
      leaders: 'Bestenliste',
      leaderboard: 'Bestenliste',
      lbPlayer: 'Spieler',
      lbLevel: 'Level',
      lbLoading: 'Lädt…',
      lbError: 'Laden fehlgeschlagen',
      lbEmpty: 'Noch leer – sei der Erste!',
      you: 'Du',
      playerN: 'Spieler #{id}',
      yourPlace: 'Dein Platz: {n}',
      yourBest: 'Dein Rekord: {n}',
      back: 'Zurück',
      lbPassed: '🔥 {name} überholt! Jetzt Platz {n}',
      lbNext: 'Nächster: {name} – Level {n} (noch {k})',
      lbFirst: '👑 Du bist auf Platz 1!',
      paused: 'Pause',
      tapToResume: 'Tippen zum Fortsetzen',
      wasBest: 'Vorher: {n}',
      tutTap: 'Tippen!',
      tutBlocked: 'Weg blockiert – erst frei machen',
      bomb: 'Bombe',
      hammer: 'Hammer',
      undo: 'Zurück',
      cancel: 'Abbrechen',
      pickBomb: 'Feld wählen – 3×3-Explosion',
      pickHammer: 'Pfeil wählen',
      undoNothing: 'Kein Fehler zum Zurücknehmen',
      dailyTitle: 'Tagesgeschenk',
      dailyDay: 'Tag {n}',
      dailyOpen: 'Öffnen',
      dailyClaim: 'Einsammeln',
      dailyNote: 'Komm täglich: an Tag 7 eine Truhe!'
    },
    fr: {
      title: 'Arrow Logic',
      play: 'Jouer',
      level: 'Niveau {n}',
      hint: 'Indice',
      tip: 'Touche une flèche : elle s’envole si la voie est libre',
      next: 'Suivant',
      levelDone: 'Niveau {n} réussi',
      praise1: 'Bravo !',
      praise2: 'Super !',
      praise3: 'Continue comme ça !',
      praise4: 'Brillant !',
      gameOver: 'Partie terminée',
      levelsPassed: 'Niveaux réussis',
      best: 'Record : {n}',
      newBest: 'Nouveau record !',
      continueRun: 'Reprendre la partie',
      toMenu: 'Menu',
      continueAd: 'Continuer',
      restart: 'Recommencer',
      adNotWatched: 'Pub fermée trop tôt : pas de bonus',
      adBadge: 'AD',
      livesLabel: 'Vies',
      soundLabel: 'Effets sonores',
      musicLabel: 'Musique',
      adRewarded: 'Pub avec récompense…',
      adInterstitial: 'Publicité…',
      adTapToClose: 'Touche pour fermer sans récompense',
      adUnavailable: 'Aucune pub pour le moment. Réessaie plus tard',
      hintActive: 'L’indice est déjà affiché',
      debugCopy: 'Copier le journal',
      debugCopied: 'Journal copié',
      debugCopyManual: 'Sélectionne le texte et copie-le',
      debugClose: 'Fermer',
      leaders: 'Classement',
      leaderboard: 'Classement',
      lbPlayer: 'Joueur',
      lbLevel: 'Niveau',
      lbLoading: 'Chargement…',
      lbError: 'Échec du chargement',
      lbEmpty: 'Personne pour l’instant, sois le premier !',
      you: 'Toi',
      playerN: 'Joueur #{id}',
      yourPlace: 'Ta place : {n}',
      yourBest: 'Ton record : {n}',
      back: 'Retour',
      lbPassed: '🔥 Tu dépasses {name} ! Place {n}',
      lbNext: 'Suivant : {name} — niveau {n} (encore {k})',
      lbFirst: '👑 Tu es premier !',
      paused: 'Pause',
      tapToResume: 'Touche pour continuer',
      wasBest: 'Avant : {n}',
      tutTap: 'Touche !',
      tutBlocked: 'Voie bloquée : libère-la d’abord',
      bomb: 'Bombe',
      hammer: 'Marteau',
      undo: 'Annuler',
      cancel: 'Annuler',
      pickBomb: 'Choisis une case : 3×3',
      pickHammer: 'Choisis une flèche',
      undoNothing: 'Aucune erreur à annuler',
      dailyTitle: 'Cadeau du jour',
      dailyDay: 'Jour {n}',
      dailyOpen: 'Ouvrir',
      dailyClaim: 'Récupérer',
      dailyNote: 'Reviens chaque jour : un coffre au 7e !'
    },
    it: {
      title: 'Arrow Logic',
      play: 'Gioca',
      level: 'Livello {n}',
      hint: 'Aiuto',
      tip: 'Tocca una freccia: vola via se la strada è libera',
      next: 'Avanti',
      levelDone: 'Livello {n} superato',
      praise1: 'Ottimo!',
      praise2: 'Bravo!',
      praise3: 'Continua così!',
      praise4: 'Fantastico!',
      gameOver: 'Partita finita',
      levelsPassed: 'Livelli superati',
      best: 'Record: {n}',
      newBest: 'Nuovo record!',
      continueRun: 'Continua la partita',
      toMenu: 'Menu',
      continueAd: 'Continua',
      restart: 'Ricomincia',
      adNotWatched: 'Video chiuso prima: niente premio',
      adBadge: 'AD',
      livesLabel: 'Vite',
      soundLabel: 'Effetti sonori',
      musicLabel: 'Musica',
      adRewarded: 'Annuncio con premio…',
      adInterstitial: 'Pubblicità…',
      adTapToClose: 'Tocca per chiudere senza premio',
      adUnavailable: 'Nessun annuncio ora. Riprova più tardi',
      hintActive: 'L’aiuto è già sul campo',
      debugCopy: 'Copia log',
      debugCopied: 'Log copiato',
      debugCopyManual: 'Seleziona il testo e copialo',
      debugClose: 'Chiudi',
      leaders: 'Classifica',
      leaderboard: 'Classifica',
      lbPlayer: 'Giocatore',
      lbLevel: 'Livello',
      lbLoading: 'Caricamento…',
      lbError: 'Caricamento non riuscito',
      lbEmpty: 'Ancora nessuno: sii il primo!',
      you: 'Tu',
      playerN: 'Giocatore #{id}',
      yourPlace: 'La tua posizione: {n}',
      yourBest: 'Il tuo record: {n}',
      back: 'Indietro',
      lbPassed: '🔥 Hai superato {name}! Ora sei {n}º',
      lbNext: 'Prossimo: {name} — livello {n} (ancora {k})',
      lbFirst: '👑 Sei al primo posto!',
      paused: 'Pausa',
      tapToResume: 'Tocca per continuare',
      wasBest: 'Prima: {n}',
      tutTap: 'Tocca!',
      tutBlocked: 'Strada occupata: liberala prima',
      bomb: 'Bomba',
      hammer: 'Martello',
      undo: 'Annulla',
      cancel: 'Annulla',
      pickBomb: 'Scegli casella: boom 3×3',
      pickHammer: 'Scegli una freccia',
      undoNothing: 'Nessun errore da annullare',
      dailyTitle: 'Regalo del giorno',
      dailyDay: 'Giorno {n}',
      dailyOpen: 'Apri',
      dailyClaim: 'Prendi',
      dailyNote: 'Torna ogni giorno: al 7° un forziere!'
    },
    pl: {
      title: 'Arrow Logic',
      play: 'Graj',
      level: 'Poziom {n}',
      hint: 'Podpowiedź',
      tip: 'Dotknij strzałki – odleci, jeśli droga jest wolna',
      next: 'Dalej',
      levelDone: 'Poziom {n} ukończony',
      praise1: 'Świetnie!',
      praise2: 'Brawo!',
      praise3: 'Tak trzymaj!',
      praise4: 'Genialnie!',
      gameOver: 'Koniec gry',
      levelsPassed: 'Ukończone poziomy',
      best: 'Rekord: {n}',
      newBest: 'Nowy rekord!',
      continueRun: 'Kontynuuj grę',
      toMenu: 'Menu',
      continueAd: 'Graj dalej',
      restart: 'Od nowa',
      adNotWatched: 'Reklama przerwana — bez nagrody',
      adBadge: 'AD',
      livesLabel: 'Życia',
      soundLabel: 'Dźwięki',
      musicLabel: 'Muzyka',
      adRewarded: 'Reklama z nagrodą…',
      adInterstitial: 'Reklama…',
      adTapToClose: 'Dotknij, aby zamknąć bez nagrody',
      adUnavailable: 'Brak reklam w tej chwili. Spróbuj później',
      hintActive: 'Podpowiedź jest już na planszy',
      debugCopy: 'Kopiuj log',
      debugCopied: 'Log skopiowany',
      debugCopyManual: 'Zaznacz tekst i skopiuj',
      debugClose: 'Zamknij',
      leaders: 'Ranking',
      leaderboard: 'Ranking',
      lbPlayer: 'Gracz',
      lbLevel: 'Poziom',
      lbLoading: 'Ładowanie…',
      lbError: 'Nie udało się wczytać',
      lbEmpty: 'Pusto — bądź pierwszy!',
      you: 'Ty',
      playerN: 'Gracz #{id}',
      yourPlace: 'Twoje miejsce: {n}',
      yourBest: 'Twój rekord: {n}',
      back: 'Wstecz',
      lbPassed: '🔥 Wyprzedzono: {name}! Miejsce {n}',
      lbNext: 'Następny: {name} — poziom {n} (jeszcze {k})',
      lbFirst: '👑 Jesteś na 1. miejscu!',
      paused: 'Pauza',
      tapToResume: 'Dotknij, aby kontynuować',
      wasBest: 'Było: {n}',
      tutTap: 'Dotknij!',
      tutBlocked: 'Droga zajęta — najpierw ją zwolnij',
      bomb: 'Bomba',
      hammer: 'Młot',
      undo: 'Cofnij',
      cancel: 'Anuluj',
      pickBomb: 'Wybierz pole — wybuch 3×3',
      pickHammer: 'Wybierz strzałkę',
      undoNothing: 'Brak błędów do cofnięcia',
      dailyTitle: 'Codzienny prezent',
      dailyDay: 'Dzień {n}',
      dailyOpen: 'Otwórz',
      dailyClaim: 'Odbierz',
      dailyNote: 'Wracaj codziennie: 7. dnia skrzynia!'
    },
    tr: {
      title: 'Arrow Logic',
      play: 'Oyna',
      level: 'Bölüm {n}',
      hint: 'İpucu',
      tip: 'Bir oka dokun: yolu açıksa uçup gider',
      next: 'Sonraki',
      levelDone: '{n}. bölüm geçildi',
      praise1: 'Harika!',
      praise2: 'Süper!',
      praise3: 'Böyle devam!',
      praise4: 'Muhteşem!',
      gameOver: 'Oyun bitti',
      levelsPassed: 'Geçilen bölüm',
      best: 'Rekor: {n}',
      newBest: 'Yeni rekor!',
      continueRun: 'Oyuna devam et',
      toMenu: 'Menü',
      continueAd: 'Devam et',
      restart: 'Yeniden başla',
      adNotWatched: 'Reklam erken kapandı, ödül yok',
      adBadge: 'AD',
      livesLabel: 'Canlar',
      soundLabel: 'Ses efektleri',
      musicLabel: 'Müzik',
      adRewarded: 'Ödüllü reklam…',
      adInterstitial: 'Reklam…',
      adTapToClose: 'Ödülsüz kapatmak için dokun',
      adUnavailable: 'Şu an reklam yok. Sonra tekrar dene',
      hintActive: 'İpucu zaten gösteriliyor',
      debugCopy: 'Günlüğü kopyala',
      debugCopied: 'Günlük kopyalandı',
      debugCopyManual: 'Metni seç ve kopyala',
      debugClose: 'Kapat',
      leaders: 'Liderler',
      leaderboard: 'Liderlik tablosu',
      lbPlayer: 'Oyuncu',
      lbLevel: 'Bölüm',
      lbLoading: 'Yükleniyor…',
      lbError: 'Yüklenemedi',
      lbEmpty: 'Henüz kimse yok — ilk sen ol!',
      you: 'Sen',
      playerN: 'Oyuncu #{id}',
      yourPlace: 'Sıralaman: {n}',
      yourBest: 'Rekorun: {n}',
      back: 'Geri',
      lbPassed: '🔥 {name} geride kaldı! Artık {n}. sıradasın',
      lbNext: 'Sıradaki: {name} — bölüm {n} ({k} kaldı)',
      lbFirst: '👑 Birincisin!',
      paused: 'Duraklatıldı',
      tapToResume: 'Devam etmek için dokun',
      wasBest: 'Önceki: {n}',
      tutTap: 'Dokun!',
      tutBlocked: 'Yol kapalı — önce onu aç',
      bomb: 'Bomba',
      hammer: 'Çekiç',
      undo: 'Geri al',
      cancel: 'İptal',
      pickBomb: 'Bir kare seç — 3×3 patlama',
      pickHammer: 'Bir ok seç',
      undoNothing: 'Geri alınacak hata yok',
      dailyTitle: 'Günlük hediye',
      dailyDay: '{n}. gün',
      dailyOpen: 'Aç',
      dailyClaim: 'Al',
      dailyNote: 'Her gün gel: 7. gün sandık!'
    },
    ja: {
      title: 'Arrow Logic',
      play: 'プレイ',
      level: 'レベル {n}',
      hint: 'ヒント',
      tip: '矢印をタップ！進む先が空いていれば飛んでいくよ',
      next: '次へ',
      levelDone: 'レベル{n} クリア',
      praise1: 'すごい！',
      praise2: 'いいね！',
      praise3: 'その調子！',
      praise4: 'お見事！',
      gameOver: 'ゲームオーバー',
      levelsPassed: 'クリアしたレベル',
      best: '最高記録：{n}',
      newBest: '新記録！',
      continueRun: 'つづきから',
      toMenu: 'メニュー',
      continueAd: 'つづける',
      restart: 'やり直す',
      adNotWatched: '途中で閉じたので報酬なし',
      adBadge: '広告',
      livesLabel: 'ライフ',
      soundLabel: '効果音',
      musicLabel: '音楽',
      adRewarded: 'リワード広告…',
      adInterstitial: '広告…',
      adTapToClose: 'タップで閉じる（報酬なし）',
      adUnavailable: '今は広告を表示できません。あとで試してね',
      hintActive: 'ヒントはもう表示中です',
      debugCopy: 'ログをコピー',
      debugCopied: 'ログをコピーしました',
      debugCopyManual: 'テキストを選択してコピー',
      debugClose: '閉じる',
      leaders: 'ランキング',
      leaderboard: 'ランキング',
      lbPlayer: 'プレイヤー',
      lbLevel: 'レベル',
      lbLoading: '読み込み中…',
      lbError: '読み込めませんでした',
      lbEmpty: 'まだ誰もいません。一番乗りしよう！',
      you: 'あなた',
      playerN: 'プレイヤー #{id}',
      yourPlace: 'あなたの順位：{n}位',
      yourBest: 'あなたの記録：{n}',
      back: '戻る',
      lbPassed: '🔥 {name}を追い抜いた！ 今{n}位',
      lbNext: '次の目標：{name}（レベル{n}、あと{k}）',
      lbFirst: '👑 1位だ！',
      paused: '一時停止',
      tapToResume: 'タップで再開',
      wasBest: '前回：{n}',
      tutTap: 'タップ！',
      tutBlocked: '道がふさがってる！先に空けよう',
      bomb: 'ボム',
      hammer: 'ハンマー',
      undo: '取り消し',
      cancel: 'キャンセル',
      pickBomb: 'マスを選んで！3×3を爆破',
      pickHammer: '矢印を選んで！',
      undoNothing: '取り消すミスはありません',
      dailyTitle: 'デイリーギフト',
      dailyDay: '{n}日目',
      dailyOpen: '開ける',
      dailyClaim: '受け取る',
      dailyNote: '毎日来てね！7日目は宝箱！'
    }
  };

  const Lang = {
    code: 'ru',
    // Язык площадки через Bridge (на Яндексе это ysdk.environment.i18n.lang).
    // Поддерживаемый → он, иначе en. ?lang=xx в адресе — только для ручной проверки:
    // перекрывает автоопределение, если указан поддерживаемый код.
    detect() {
      let forced = null;
      try { forced = this.normalize(new URLSearchParams(global.location.search).get('lang')); } catch (e) { /* ignore */ }
      // без платформы (Bridge не поднялся) — язык браузера, иначе только от площадки
      let browser = null;
      if (!Platform.ready) { try { browser = this.normalize(navigator.language); } catch (e) { /* ignore */ } }
      this.code = forced || this.normalize(Platform.language()) || browser || 'en';
    },
    // 'pt-BR' → 'pt', 'en_US' → 'en', 'DE' → 'de'; неподдерживаемый → null
    normalize(raw) {
      const l = String(raw || '').trim().toLowerCase().split(/[-_]/)[0];
      return Object.prototype.hasOwnProperty.call(I18N, l) ? l : null;
    },
    t(key, vars) {
      let s = (I18N[this.code] && I18N[this.code][key]) || I18N.en[key] || key;
      if (vars) for (const k in vars) s = s.replace('{' + k + '}', vars[k]);
      return s;
    },
    apply(root) {
      root.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = this.t(el.dataset.i18n); });
      root.querySelectorAll('[data-i18n-aria]').forEach(el => { el.setAttribute('aria-label', this.t(el.dataset.i18nAria)); });
      document.documentElement.lang = this.code;
      document.title = this.t('title');
    }
  };

  // ============================================================
  // Platform — тонкая обёртка над Playgama Bridge (window.bridge, v2.4.4)
  // Все прямые обращения к bridge — только здесь, в SaveManager и AdsManager.
  // ============================================================
  const Platform = {
    ready: false,      // bridge.initialize() завершился успешно

    get bridge() { return global.bridge || null; },

    // до/без успешного initialize() модули Bridge не трогаем (иначе он пишет ошибки в консоль)
    id() {
      try { return this.ready ? String(this.bridge.platform.id) : 'none'; } catch (e) { return 'none'; }
    },
    // Локальный запуск без площадки: Bridge определяет платформу как 'mock'
    isLocal() {
      const id = this.id();
      if (id === 'mock') return true;
      if (id !== 'none') return false;
      const h = global.location ? global.location.hostname : '';
      return !h || h === 'localhost' || h === '127.0.0.1';
    },
    language() {
      try { return this.ready ? String(this.bridge.platform.language || '') : ''; } catch (e) { return ''; }
    },
    // Настройки игры из playgama-bridge-config.json (ключ "arrows", своё для каждой сборки —
    // platforms/<имя>/): { ads: { interstitial, rewarded, banner } }. Без Bridge — {}.
    gameOptions() {
      try {
        const o = this.ready && this.bridge.options;
        return (o && o.arrows && typeof o.arrows === 'object') ? o.arrows : {};
      } catch (e) { return {}; }
    },

    // Не бросает: при ошибке или таймауте игра стартует без Bridge
    // Bridge Playgama грузит SDK площадки (playgama.com/platform-sdk/v1.js) и при ошибке загрузки
    // (блокировщик рекламы, сеть) initialize() НЕ завершается никогда — ни resolve, ни reject.
    // Поэтому ждём не дольше BRIDGE_INIT_TIMEOUT_MS и играем «без платформы»; если initialize
    // всё-таки завершится позже — onLateReady (Game подхватывает Bridge).
    onLateReady: null,
    async init() {
      const b = this.bridge;
      if (!b) {
        console.warn('[Platform] Bridge не загружен — игра без платформы');
        Debug.log('bridge: script not loaded — no platform');
        return;
      }
      const p = new Promise((resolve, reject) => {
        try { Promise.resolve(b.initialize()).then(resolve, reject); } catch (e) { reject(e); }
      });
      // SDK площадки не загрузился (Bridge бросает «Failed to load: …» без обработки) —
      // initialize уже не завершится, таймаут не ждём
      let onReject = null;
      const blocked = new Promise((resolve, reject) => {
        onReject = e => {
          const m = e && e.reason && e.reason.message ? String(e.reason.message) : '';
          if (/^Failed to load/.test(m)) reject(new Error('sdk blocked: ' + m.replace(/^Failed to load:\s*/, '')));
        };
        global.addEventListener('unhandledrejection', onReject);
      });
      try {
        await withTimeout(Promise.race([p, blocked]), CONFIG.BRIDGE_INIT_TIMEOUT_MS);
        this.ready = true;
        Debug.log('bridge: ready, platform ' + this.id());
      } catch (e) {
        const msg = e && e.message ? e.message : String(e);
        console.warn('[Platform] bridge.initialize(): ' + msg + ' — игра без платформы', e);
        Debug.log('bridge: initialize ' + msg + ' — no platform');
        if (msg === 'timeout' || /^sdk blocked/.test(msg)) {
          p.then(() => {
            if (this.ready) return;
            this.ready = true;
            Debug.log('bridge: late ready, platform ' + this.id());
            if (this.onLateReady) this.onLateReady();
          }, () => {});
        }
      }
      global.removeEventListener('unhandledrejection', onReject);
      blocked.catch(() => {});
    },

    // game_ready, level_started, level_completed, level_failed, level_paused, level_resumed
    // Сообщения Bridge 2.4.4 (platform.sendMessage): game_ready, level_started/completed/failed/
    // paused/resumed, gameplay_started/stopped, in_game_loading_started/stopped,
    // player_got_achievement. Адаптер Playgama: game_ready → gameService.gameReady(), остальные →
    // gameService.sendMessage(имя, параметры) SDK площадки. До game_ready сообщения копятся и
    // уходят сразу после него (новый игрок: уровень 1 стартует раньше game_ready).
    readySent: false,
    queue: [],
    gameplayOn: false,   // последнее отправленное gameplay_started/stopped
    send(message, options) {
      if (message !== 'game_ready' && !this.readySent) { this.queue.push([message, options]); return; }
      Debug.log('msg ' + message + (options && options.level ? ' ' + options.level : ''));
      if (message === 'game_ready') {
        this.readySent = true;
        this._send(message, options);
        const q = this.queue;
        this.queue = [];
        q.forEach(([m, o]) => this.send(m, o));
        if (this.gameplayOn) this.send('gameplay_started');
        return;
      }
      this._send(message, options);
    },
    // Игрок реально играет (уровень на экране, без паузы и рекламы) — gameplay_started, иначе
    // gameplay_stopped; только при смене, без дублей подряд. До game_ready — только запоминаем.
    gameplay(on) {
      on = !!on;
      if (on === this.gameplayOn) return;
      this.gameplayOn = on;
      if (this.readySent) this.send(on ? 'gameplay_started' : 'gameplay_stopped');
    },
    _send(message, options) {
      if (!this.ready) return;
      try { this.bridge.platform.sendMessage(message, options).catch(() => {}); } catch (e) { /* ignore */ }
    },

    // Конец забега. В Bridge 2.4.4 нет отдельного сообщения «забег окончен»; gameplay_stopped
    // уже ушёл на экране «Игра окончена» (Game.updateGameplay). Рекорд в таблицу лидеров
    // уходит раньше — сразу при новом рекорде (Leaderboard.submit из Game.win).
    runFinished(score, best) {
      console.log('[Platform] run finished:', score, 'best:', best);
      Debug.log('run finished: score ' + score + ', best ' + best);
    },

    // Таблица лидеров — только SaaS Playgama (Bridge 2.4.4: leaderboards.type === 'in_game' через
    // бэкенд Playgama). SaaS у Bridge включён, если площадка есть в saas.leaderboards.platforms
    // конфига или это playgama / playgama_sandbox / standalone при saas.publicToken. Нативные
    // таблицы площадок (Яндекс и др.) не используем; CrazyGames и игра без Bridge — недоступно.
    // Bridge отправляет только счёт ({ score }); имя игрока сервер берёт сам (по x-player-id).
    LB_ID: 'best_level',
    lbAvailable() {
      try {
        if (!this.ready) return false;
        const b = this.bridge, id = this.id();
        const saas = (b.options && b.options.saas) || {};
        const auto = ['playgama', 'playgama_sandbox', 'standalone'].indexOf(id) >= 0 && !!saas.publicToken;
        const lb = saas.leaderboards;
        const listed = !!(lb && Array.isArray(lb.platforms) && lb.platforms.indexOf(id) >= 0);
        return (auto || listed) && b.leaderboards.type === 'in_game';
      } catch (e) { return false; }
    },
    playerId() {
      try { return this.ready && this.bridge.player.id ? String(this.bridge.player.id) : ''; } catch (e) { return ''; }
    },
    // Bridge отклоняет без причины (reject()), если у игрока нет id (гость без аккаунта в qa_tool)
    lbSetScore(score) { return Promise.resolve().then(() => this.bridge.leaderboards.setScore(this.LB_ID, score)); },
    lbGetEntries() { return Promise.resolve().then(() => this.bridge.leaderboards.getEntries(this.LB_ID)); },

    // Пауза/звук от площадки. ВАЖНО: Bridge сам складывает в эту паузу (и в «звук выключен»)
    // рекламу, visibilitychange и blur/focus окна (на Playgama и др. площадках, где Bridge
    // следит за страницей) — см. Game.syncPlatform.
    onPause(fn) {
      if (!this.ready) return;
      this.bridge.platform.on(this.bridge.EVENT_NAME.PAUSE_STATE_CHANGED, p => {
        Debug.log('bridge pause: ' + !!p);
        fn(!!p);
      });
      if (this.bridge.platform.isPaused) fn(true);
    },
    isPaused() {
      try { return this.ready && !!this.bridge.platform.isPaused; } catch (e) { return false; }
    },
    onAudio(fn) {
      if (!this.ready) return;
      this.bridge.platform.on(this.bridge.EVENT_NAME.AUDIO_STATE_CHANGED, on => {
        Debug.log('bridge audio: ' + !!on);
        fn(!!on);
      });
      if (!this.bridge.platform.isAudioEnabled) fn(false);
    },
    isAudioEnabled() {
      try { return !this.ready || this.bridge.platform.isAudioEnabled !== false; } catch (e) { return true; }
    },

    // Свои события аналитики: bridge.analytics.send(name, data) (Bridge ≥ 2.3.0; data — плоский
    // объект строк/чисел/булевых). Уходят в аналитику Playgama (кроме сборок с sendAnalyticsEvents:
    // false) и в SDK площадки, если её адаптер это умеет. Без Bridge — только лог.
    track(name, data) {
      if (!this.ready) return false;
      try {
        const a = this.bridge.analytics;
        if (!a || typeof a.send !== 'function') return false;
        a.send(name, data || {});
        return true;
      } catch (e) { return false; }
    }
  };

  // ============================================================
  // Analytics — свои события (tutorial_complete, level_start, level_win, level_fail,
  // booster_used, daily_gift_claimed). Только через Platform.track; все — в лог отладочной панели.
  // ============================================================
  const Analytics = {
    sent: [],   // последние события (для тестов и отладки)
    event(name, data) {
      const d = {};
      if (data) for (const k in data) { const v = data[k]; if (v != null && typeof v !== 'object') d[k] = v; }
      const ok = Platform.track(name, d);
      this.sent.push({ name, data: d });
      if (this.sent.length > 100) this.sent.shift();
      Debug.log('analytics ' + name + ' ' + JSON.stringify(d) + (ok ? '' : ' (no bridge)'));
    }
  };

  function withTimeout(promise, ms) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout')), ms);
      Promise.resolve(promise).then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
    });
  }

  // ============================================================
  // PRNG
  // ============================================================
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hash32(x) {
    let h = x | 0;
    h = Math.imul(h ^ (h >>> 16), 0x85EBCA6B);
    h = Math.imul(h ^ (h >>> 13), 0xC2B2AE35);
    return (h ^ (h >>> 16)) >>> 0;
  }
  // Перемешиваем номер уровня, чтобы соседние seed давали непохожие уровни
  function seedFromLevel(level) { return hash32((level * 0x9E3779B1) ^ 0x5BD1E995); }
  // Seed уровня внутри забега: (seed забега, номер уровня). runSeed = 0 — «каноничные»
  // уровни без забега (промо, тесты) — те же, что seedFromLevel(level).
  function levelSeed(runSeed, level) {
    runSeed = runSeed >>> 0;
    return runSeed ? hash32(seedFromLevel(level) ^ Math.imul(runSeed, 0x27D4EB2F) ^ runSeed >>> 7) : seedFromLevel(level);
  }

  // ============================================================
  // LevelGenerator
  // ============================================================
  // Фигуры: u, v — нормализованные координаты центра клетки в [-1, 1]
  const SHAPES = {
    diamond: (u, v) => Math.abs(u) + Math.abs(v) <= 1.1,
    circle: (u, v) => u * u + v * v <= 1.15,
    cross: (u, v) => Math.abs(u) <= 0.45 || Math.abs(v) <= 0.42,
    frame: (u, v) => Math.abs(u) > 0.36 || Math.abs(v) > 0.3,
    octagon: (u, v) => Math.abs(u) + Math.abs(v) <= 1.45,
    hourglass: (u, v) => Math.abs(u) <= Math.abs(v) + 0.32,
    heart: (u, v) => {
      const x = u * 1.22, y = -v * 1.18 + 0.12;
      const a = x * x + y * y - 1;
      return a * a * a - x * x * y * y * y <= 0;
    },
    arch: (u, v) => !(v > 0.15 && Math.abs(u) < 0.36)
  };
  const SHAPE_NAMES = Object.keys(SHAPES);
  // Фигуры-картинки — каждый CONFIG.THEMED_EVERY-й уровень; в декабре (забег, начатый в декабре) — зимние
  function inPoly(x, y, pts) { let ins = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, yi] = pts[i], [xj, yj] = pts[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) ins = !ins; } return ins; }
  const STAR = []; for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + k * Math.PI / 5, r = k % 2 ? 0.6 : 1.22; STAR.push([Math.cos(a) * r, Math.sin(a) * r + 0.16]); }
  const THEMED = {
    heart: SHAPES.heart,
    star: (u, v) => inPoly(u, v, STAR),
    cat: (u, v) => {
      const head = (u * u) / 0.86 + ((v - 0.2) * (v - 0.2)) / 0.62 <= 1;
      const ear = s => inPoly(u, v, [[s * 0.92, -1.05], [s * 0.2, -0.45], [s * 0.95, -0.2]]);
      return head || ear(1) || ear(-1);
    },
    house: (u, v) => {
      if (v > 0.5 && Math.abs(u) < 0.17) return false;   // дверь
      return (v <= 0 && v >= -1.05 && Math.abs(u) <= (v + 1.05) * 1.0) ||
        (v > -0.05 && Math.abs(u) <= 0.74) || (u > 0.42 && u < 0.7 && v > -0.95 && v < -0.45);
    },
    rocket: (u, v) => {
      const body = v > -1.05 && v < 0.62 && Math.abs(u) <= 0.42 * Math.sqrt(Math.min(1, (v + 1.05) / 0.75));
      const fins = v >= 0.2 && v <= 0.95 && Math.abs(u) <= 0.42 + (v - 0.2) * 0.75;
      const flame = v > 0.6 && Math.abs(u) <= 0.22;
      return body || fins || flame;
    },
    tree: (u, v) => {
      if (v > 0.68) return Math.abs(u) <= 0.22;
      for (const [top, bot, w] of [[-1.05, -0.35, 0.62], [-0.62, 0.12, 0.85], [-0.2, 0.7, 1.05]]) {
        if (v >= top && v <= bot && Math.abs(u) <= w * (v - top) / (bot - top) + 0.12) return true;
      }
      return false;
    },
    snowflake: (u, v) => {
      const r = Math.hypot(u, v);
      if (r > 1.05) return false;
      if (r < 0.42) return true;
      for (let k = 0; k < 3; k++) { const a = k * Math.PI / 3 + Math.PI / 2; if (Math.abs(u * Math.sin(a) - v * Math.cos(a)) < 0.26) return true; }
      return false;
    },
    gift: (u, v) => (Math.abs(u) <= 0.8 && v >= -0.3) || (Math.abs(u) <= 1 && v >= -0.55 && v < -0.3) ||
      Math.hypot(Math.abs(u) - 0.38, (v + 0.8) * 1.2) <= 0.34
  };
  const THEME_SHAPES = ['heart', 'star', 'cat', 'house', 'rocket'];
  const XMAS_SHAPES = ['tree', 'snowflake', 'gift'];
  Object.keys(THEMED).forEach(k => { if (!SHAPES[k]) SHAPES[k] = THEMED[k]; });

  const LevelGenerator = {
    // opts.xmas — зимние фигуры (забег начат в декабре)
    params(level, rng, opts) {
      if (level <= CONFIG.TUTORIAL_LEVELS) {
        // Обучение: 4×4, 5 и 7 стрелок — коротко, забег будут начинать много раз
        return { cols: 4, rows: 4, count: level === 1 ? 5 : 7, density: null, shape: null };
      }
      // Дальше быстрый рост в начале (к 5–7-му уже интересно) и плавный выход на максимум
      const t = clamp((level - CONFIG.TUTORIAL_LEVELS) / (CONFIG.CURVE_END_LEVEL - CONFIG.TUTORIAL_LEVELS), 0, 1);
      const e = Math.pow(t, 0.6);
      let cols = Math.round(4 + (CONFIG.MAX_COLS - 4) * e);
      let rows = Math.round(4 + (CONFIG.MAX_ROWS - 4) * e);
      const density = clamp(0.55 + 0.35 * e + (rng() - 0.5) * 0.04, 0.3, 0.92);

      let shape = null;
      if (level % CONFIG.THEMED_EVERY === 0) {
        // фигура-картинка: поле на 2 больше, плотность по кривой — сложность та же
        const list = opts && opts.xmas ? XMAS_SHAPES : THEME_SHAPES;
        shape = list[Math.floor(rng() * list.length)];
        cols = Math.min(CONFIG.MAX_COLS, cols + 2);
        rows = Math.min(CONFIG.MAX_ROWS, rows + 2);
        return { cols, rows, count: null, density, shape, themed: true };
      }
      if (level >= CONFIG.SHAPES_FROM_LEVEL && rng() < CONFIG.SHAPE_CHANCE) {
        shape = SHAPE_NAMES[Math.floor(rng() * SHAPE_NAMES.length)];
        // фигура «съедает» клетки — немного увеличиваем поле
        cols = Math.min(CONFIG.MAX_COLS, cols + 1);
        rows = Math.min(CONFIG.MAX_ROWS, rows + 1);
      }
      return { cols, rows, count: null, density, shape };
    },

    buildMask(cols, rows, shape, themed) {
      const mask = new Uint8Array(cols * rows);
      const fn = shape ? SHAPES[shape] : null;
      let count = 0;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const u = ((c + 0.5) / cols) * 2 - 1;
          const v = ((r + 0.5) / rows) * 2 - 1;
          const on = fn ? fn(u, v) : true;
          mask[r * cols + c] = on ? 1 : 0;
          if (on) count++;
        }
      }
      // защита: если фигура вышла слишком «худой» — обычное поле
      if (fn && (count < cols * rows * (themed ? 0.35 : 0.45) || count < 10)) return this.buildMask(cols, rows, null);
      return { mask, shape: fn ? shape : null };
    },

    // Свободен ли путь от клетки i до края поля в направлении d
    pathLength(grid, cols, rows, i, d) {
      const { dx, dy } = DIRS[d];
      let c = (i % cols) + dx, r = ((i / cols) | 0) + dy, len = 0;
      while (c >= 0 && c < cols && r >= 0 && r < rows) {
        if (grid[r * cols + c] >= 0) return -1;
        c += dx; r += dy; len++;
      }
      return len;
    },

    pickDir(grid, cols, rows, i, rng) {
      let total = 0;
      const w = [0, 0, 0, 0];
      for (let d = 0; d < 4; d++) {
        const len = this.pathLength(grid, cols, rows, i, d);
        if (len >= 0) { w[d] = 1 + len * 0.6; total += w[d]; }
      }
      if (total === 0) return -1;
      let x = rng() * total;
      for (let d = 0; d < 4; d++) {
        if (w[d] === 0) continue;
        x -= w[d];
        if (x <= 0) return d;
      }
      for (let d = 3; d >= 0; d--) if (w[d] > 0) return d;
      return -1;
    },

    // Обратная сборка: добавляем стрелки по одной, у каждой новой путь свободен.
    build(cols, rows, cells, target, density, rng) {
      const grid = new Int8Array(cols * rows).fill(-1);
      // Чем выше плотность, тем сильнее начинаем с центра (иначе центр «запирается»)
      const bias = Math.max(0, density - 0.5) * 6;
      const maxD = Math.max(1, Math.floor((Math.min(cols, rows) - 1) / 2));
      const keyed = cells.map(i => {
        const c = i % cols, r = (i / cols) | 0;
        const d = Math.min(c, r, cols - 1 - c, rows - 1 - r);
        return { i, k: (Math.min(d, maxD) / maxD) * bias + rng() };
      }).sort((a, b) => b.k - a.k);

      const order = [];
      for (let n = 0; n < keyed.length && order.length < target; n++) {
        const i = keyed[n].i;
        const d = this.pickDir(grid, cols, rows, i, rng);
        if (d < 0) continue;
        grid[i] = d;
        order.push(i);
      }
      return { grid, order };
    },

    // runSeed — seed забега (0 — каноничные уровни для промо/тестов)
    // opts.xmas — зимние фигуры (детерминированно: флаг хранится в забеге, run.xmas)
    generate(level, runSeed = 0, opts) {
      level = Math.max(1, level | 0);
      const rng = mulberry32(levelSeed(runSeed, level));
      const p = this.params(level, rng, opts);
      const { cols, rows } = p;
      const { mask, shape } = this.buildMask(cols, rows, p.shape, p.themed);

      const cells = [];
      for (let i = 0; i < mask.length; i++) if (mask[i]) cells.push(i);
      const density = p.density != null ? p.density : p.count / cells.length;
      const target = Math.min(cells.length, p.count != null ? p.count : Math.round(cells.length * density));

      let best = null;
      for (let attempt = 0; attempt < 8; attempt++) {
        const res = this.build(cols, rows, cells, target, density, rng);
        if (!best || res.order.length > best.order.length) best = res;
        if (res.order.length >= target) break;
      }

      return {
        level, cols, rows, mask, shape,
        grid: best.grid,
        count: best.order.length,
        target,
        solution: best.order.slice().reverse() // один гарантированный порядок решения
      };
    },

    // Проверка решаемости жадной симуляцией (для отладки/тестов)
    verify(data) {
      const b = new Board(data);
      let progress = true;
      while (b.remaining > 0 && progress) {
        progress = false;
        for (let i = 0; i < b.grid.length; i++) {
          if (b.grid[i] >= 0 && b.firstBlocker(i) < 0) { b.remove(i); progress = true; }
        }
      }
      return b.remaining === 0;
    }
  };

  // ============================================================
  // Board — логика поля
  // ============================================================
  class Board {
    constructor(data) {
      this.level = data.level;
      this.cols = data.cols;
      this.rows = data.rows;
      this.mask = data.mask;
      this.grid = Int8Array.from(data.grid);
      this.remaining = 0;
      for (let i = 0; i < this.grid.length; i++) if (this.grid[i] >= 0) this.remaining++;
    }
    dir(i) { return this.grid[i]; }
    // Индекс первой стрелки на пути или -1, если путь свободен
    firstBlocker(i) {
      const d = this.grid[i];
      if (d < 0) return -1;
      const { dx, dy } = DIRS[d];
      let c = (i % this.cols) + dx, r = ((i / this.cols) | 0) + dy;
      while (c >= 0 && c < this.cols && r >= 0 && r < this.rows) {
        const j = r * this.cols + c;
        if (this.grid[j] >= 0) return j;
        c += dx; r += dy;
      }
      return -1;
    }
    canRemove(i) { return this.grid[i] >= 0 && this.firstBlocker(i) < 0; }
    remove(i) {
      if (this.grid[i] < 0) return;
      this.grid[i] = -1;
      this.remaining--;
    }
    removable() {
      const out = [];
      for (let i = 0; i < this.grid.length; i++) if (this.canRemove(i)) out.push(i);
      return out;
    }
  }

  // ============================================================
  // SaveManager: bridge.storage (облако площадки, где есть) → фолбэк localStorage
  // Пишем только при изменении прогресса (Bridge сам отправляет в облако не чаще раза в 5 с).
  // ============================================================
  const BOOSTERS = ['hint', 'bomb', 'hammer', 'undo'];

  const SaveManager = {
    // best — рекорд (уровней пройдено за один забег);
    // run — текущий забег или null: { seed, level (текущий уровень), lives (сердца забега),
    //   continues (продолжений за рекламу за весь забег), prevBest (рекорд на старте забега) };
    // muted — звуки выключены, musicMuted — музыка выключена;
    // lbSent — рекорд, уже принятый таблицей лидеров: { p: id игрока Bridge, s: счёт } или null.
    // tutorialDone — обучение на уровне 1 пройдено (или пропущено).
    // boosters / gifts — запас бустеров { hint, bomb, hammer, undo }: стартовый и из ежедневного подарка
    // (тратится сначала подарочный — для аналитики source: gift | stock).
    data: { best: 0, run: null, muted: false, musicMuted: false, lbSent: null, tutorialDone: false,
      boosters: { hint: 1, bomb: 1, hammer: 1, undo: 1 }, gifts: { hint: 0, bomb: 0, hammer: 0, undo: 0 },
      // ежедневный подарок: first — день первого запуска, last — день последнего подарка, streak — день серии 1..7
      daily: { first: 0, last: 0, streak: 0 } },
    async load() {
      let d = null;
      if (Platform.ready) {
        // облако может не ответить вовсе — не ждём дольше STORAGE_TIMEOUT_MS
        try { d = await withTimeout(Platform.bridge.storage.get(CONFIG.SAVE_KEY), CONFIG.STORAGE_TIMEOUT_MS); } catch (e) {
          Debug.log('storage.get: ' + (e && e.message ? e.message : e) + ' — localStorage');
          d = this._loadLocal();
        }
      } else d = this._loadLocal();
      if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { d = null; } }
      this._apply(d);
      // ?reset=1 — только для тестов: сброс рекорда и забега (настройки звука остаются)
      if (/[?&]reset=1(&|$)/.test((global.location && global.location.search) || '')) {
        this.data.best = 0;
        this.data.run = null;
        this.data.tutorialDone = false;
        BOOSTERS.forEach(k => { this.data.boosters[k] = 1; this.data.gifts[k] = 0; });
        this.data.daily = { first: 0, last: 0, streak: 0 };
        this.save();
      }
    },
    _loadLocal() {
      try { return JSON.parse(localStorage.getItem(CONFIG.SAVE_KEY) || 'null'); } catch (e) { return null; }
    },
    _apply(d) {
      try {
        if (!d || typeof d !== 'object') return;
        // старые сохранения (уровни подряд + звёзды): рекорд = старый уровень − 1;
        // stars, lives, livesTs игнорируются
        if (typeof d.best === 'number') this.data.best = Math.max(0, d.best | 0);
        else if (typeof d.level === 'number') this.data.best = Math.max(0, (d.level | 0) - 1);
        this.data.run = this._validRun(d.run);
        this.data.muted = !!d.muted;
        // старые сохранения: была одна кнопка звука — выключенный звук выключает и музыку
        this.data.musicMuted = typeof d.musicMuted === 'boolean' ? d.musicMuted : !!d.muted;
        const l = d.lbSent;
        this.data.lbSent = l && typeof l === 'object' && typeof l.p === 'string' && Number.isFinite(l.s) ? { p: l.p, s: Math.max(0, l.s | 0) } : null;
        this.data.tutorialDone = !!d.tutorialDone || this.data.best > 0;
        const cnt = (o, k, def) => (o && typeof o === 'object' && Number.isFinite(o[k]) ? clamp(o[k] | 0, 0, 999) : def);
        BOOSTERS.forEach(k => {
          this.data.boosters[k] = cnt(d.boosters, k, 1);   // старые сохранения — стартовый запас
          this.data.gifts[k] = cnt(d.gifts, k, 0);
        });
        const dl = d.daily && typeof d.daily === 'object' ? d.daily : {};
        this.data.daily = {
          first: Number.isFinite(dl.first) ? dl.first | 0 : 0,
          last: Number.isFinite(dl.last) ? dl.last | 0 : 0,
          streak: Number.isFinite(dl.streak) ? clamp(dl.streak | 0, 0, 7) : 0
        };
      } catch (e) { /* приватный режим / битые данные — играем с нуля */ }
    },
    _validRun(r) {
      if (!r || typeof r !== 'object' || !Number.isFinite(r.seed) || !(r.level >= 1)) return null;
      return {
        seed: r.seed >>> 0,
        level: Math.max(1, r.level | 0),
        lives: clamp(r.lives | 0, 0, CONFIG.LIVES),
        continues: clamp(r.continues | 0, 0, CONFIG.MAX_CONTINUES),
        prevBest: Math.max(0, r.prevBest | 0),
        playSec: Number.isFinite(r.playSec) ? Math.max(0, r.playSec) : 0,
        xmas: !!r.xmas
      };
    },
    save() {
      const json = JSON.stringify(this.data);
      if (Platform.ready) {
        try {
          Platform.bridge.storage.set(CONFIG.SAVE_KEY, json).catch(() => this._saveLocal(json));
          return;
        } catch (e) { /* ниже — localStorage */ }
      }
      this._saveLocal(json);
    },
    _saveLocal(json) {
      try { localStorage.setItem(CONFIG.SAVE_KEY, json); } catch (e) { /* ignore */ }
    },
    setMuted(m) { this.data.muted = !!m; this.save(); },
    setMusicMuted(m) { this.data.musicMuted = !!m; this.save(); },
    // таблица лидеров приняла счёт s от игрока p
    setLbSent(p, s) { this.data.lbSent = { p, s }; this.save(); },
    lbSentFor(p) { const l = this.data.lbSent; return l && l.p === p ? l.s : 0; }
  };

  // ============================================================
  // Run — забег: уровни подряд с 1-го, счёт = пройденные уровни.
  // Своё случайное зерно на каждый забег; сохраняется после каждого изменения,
  // поэтому закрытая посреди забега игра продолжается с того же уровня.
  // Забег обнуляется только проигрышем (Game.endRun).
  // ============================================================
  const Run = {
    get cur() { return SaveManager.data.run; },
    active() { return !!SaveManager.data.run; },
    score() { const r = this.cur; return r ? r.level - 1 : 0; },   // пройдено уровней
    start() {
      SaveManager.data.run = {
        seed: (Math.floor(Math.random() * 0xFFFFFFFF) >>> 0) || 1,
        level: 1, lives: CONFIG.LIVES, continues: 0, prevBest: SaveManager.data.best, playSec: 0,
        xmas: new Date().getMonth() === 11   // забег начат в декабре — зимние фигуры до конца забега
      };
      SaveManager.save();
    },
    // уровень пройден: рекорд обновляется сразу; сердца не восстанавливаются (они на весь забег)
    completeLevel() {
      const r = this.cur;
      r.level++;
      if (r.level - 1 > SaveManager.data.best) SaveManager.data.best = r.level - 1;
      SaveManager.save();
    },
    // интерстишл после уровня level этого забега (до completeLevel) — см. CONFIG.NO_AD_*
    adAllowed(level) {
      const r = this.cur;
      return !!r && level > CONFIG.NO_AD_LEVELS && r.playSec >= CONFIG.NO_AD_FIRST_SEC;
    },
    isNewBest() { const r = this.cur; return !!r && this.score() > r.prevBest; },
    end() { SaveManager.data.run = null; SaveManager.save(); }
  };

  // ============================================================
  // Lives — 3 сердца на весь забег (хранятся в забеге, между уровнями не восстанавливаются). Без таймеров.
  // ============================================================
  const Lives = {
    count() { return Run.cur ? Run.cur.lives : CONFIG.LIVES; },
    lose() { const r = Run.cur; if (r && r.lives > 0) { r.lives--; SaveManager.save(); } },
    // «Продолжить за рекламу» — не больше CONFIG.MAX_CONTINUES раз за весь забег
    canContinue() { return !!Run.cur && Run.cur.continues < CONFIG.MAX_CONTINUES; },
    // бустер «Отмена»: вернуть сердце, потерянное ошибкой (не больше CONFIG.LIVES)
    restore() { const r = Run.cur; if (r && r.lives < CONFIG.LIVES) { r.lives++; SaveManager.save(); return true; } return false; },
    addContinue() {
      const r = Run.cur;
      r.continues++;
      r.lives = Math.min(CONFIG.LIVES, r.lives + 1);
      SaveManager.save();
    }
  };

  // ============================================================
  // Boosters — запас бустеров (сохранение). Подарочные тратятся первыми.
  // ============================================================
  const Boosters = {
    count(t) { const d = SaveManager.data; return (d.boosters[t] | 0) + (d.gifts[t] | 0); },
    // списать один; возвращает источник 'gift' | 'stock' или null, если запаса нет
    take(t) {
      const d = SaveManager.data;
      let src = null;
      if (d.gifts[t] > 0) { d.gifts[t]--; src = 'gift'; } else if (d.boosters[t] > 0) { d.boosters[t]--; src = 'stock'; }
      if (src) SaveManager.save();
      return src;
    },
    add(t, n, gift) {
      const d = SaveManager.data;
      (gift ? d.gifts : d.boosters)[t] = clamp(((gift ? d.gifts : d.boosters)[t] | 0) + n, 0, 999);
      SaveManager.save();
    }
  };

  // ============================================================
  // Daily — ежедневный подарок, серия 7 дней по ЛОКАЛЬНОЙ дате. Пропуск дня — серия с начала,
  // после 7-го — снова с 1-го. Показывается в меню при первом заходе за день, начиная со 2-го дня
  // игры (первый день — без окна: новый игрок сразу играет). Награды — в подарочный запас бустеров.
  // ============================================================
  const Daily = {
    REWARDS: [null,
      { hint: 1 }, { hammer: 1 }, { bomb: 1 }, { undo: 1 }, { hint: 2 }, { bomb: 2 },
      { hint: 2, bomb: 2, hammer: 2, undo: 2 }],   // 7-й — сундук
    now: () => new Date(),   // тесты подменяют
    // номер локального дня (полночь по часам устройства)
    today() { const d = this.now(); return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5); },
    // первый запуск — запомнить день (в этот день подарка нет)
    init() {
      const dl = SaveManager.data.daily;
      if (!dl.first) { dl.first = this.today(); SaveManager.save(); }
    },
    available() {
      const dl = SaveManager.data.daily, t = this.today();
      return !!dl.first && t > dl.first && t > dl.last;   // часы назад — подарка нет
    },
    // какой день серии сегодня: вчера был подарок — следующий (после 7-го — 1-й), иначе — 1-й
    nextDay() {
      const dl = SaveManager.data.daily;
      return dl.last === this.today() - 1 && dl.streak > 0 ? dl.streak % 7 + 1 : 1;
    },
    claim() {
      if (!this.available()) return null;
      const day = this.nextDay(), r = this.REWARDS[day];
      const dl = SaveManager.data.daily;
      dl.last = this.today();
      dl.streak = day;
      for (const k in r) Boosters.add(k, r[k], true);   // и сохраняет
      Analytics.event('daily_gift_claimed', { day });
      Debug.log('daily gift: day ' + day);
      return { day, reward: r };
    }
  };

  // ============================================================
  // Leaderboard — таблица лидеров best_level (SaaS Playgama через Bridge, см. Platform.lbAvailable).
  // Счёт = рекорд (SaveManager.data.best). Отправка — при новом рекорде, в фоне: игра никогда не
  // ждёт ответа, ошибки — в лог отладочной панели. Принятый сервером счёт помнится (lbSent) —
  // неотправленный рекорд (сеть, игра без Bridge) уйдёт при следующем старте с таблицей.
  // Свой ник передать нельзя (Bridge шлёт только { score }) — имена от сервера Playgama.
  // ============================================================
  const Leaderboard = {
    TIMEOUT_MS: 10000,   // запрос без ответа дольше — ошибка (fetch Bridge без таймаута)
    TOP: 10,
    chain: Promise.resolve(),   // запросы по очереди: таблица читается после отправки рекорда
    available() { return Platform.lbAvailable(); },

    // Новый рекорд (или неотправленный старый) → setScore. Без ожидания, без исключений.
    submit(why) {
      if (!this.available()) return;
      this.chain = this.chain.then(() => {
        const best = SaveManager.data.best, pid = Platform.playerId();
        if (best <= 0 || best <= SaveManager.lbSentFor(pid)) return;
        Debug.log('lb setScore ' + best + ' (' + why + ', player ' + (pid || '-') + ')');
        return withTimeout(Platform.lbSetScore(best), this.TIMEOUT_MS).then(r => {
          if (this.isError(r)) throw r;
          if (best > SaveManager.lbSentFor(pid)) SaveManager.setLbSent(pid, best);
          Debug.log('lb setScore ok ' + best + ' ' + this.brief(r));
        }).catch(e => Debug.log('lb setScore FAILED ' + best + ': ' + this.brief(e)));
      });
    },

    // Таблица: { rows: [{ id, name, score, rank, me }] по месту, mine: своя строка или null }.
    // Отклоняется при ошибке/таймауте/странном ответе (причина — в лог).
    load() {
      const p = this.chain.then(() => withTimeout(Platform.lbGetEntries(), this.TIMEOUT_MS)).then(r => {
        const list = Array.isArray(r) ? r : (r && Array.isArray(r.entries) ? r.entries : null);
        if (!list) throw r;
        const me = Platform.playerId();
        const rows = list.filter(e => e && typeof e === 'object').map((e, i) => {
          const id = e.id == null ? '' : String(e.id);
          return {
            id,
            name: typeof e.name === 'string' ? e.name.trim() : '',
            score: Math.max(0, Number(e.score) || 0),
            rank: Number(e.rank) >= 1 ? Math.floor(Number(e.rank)) : i + 1,
            me: !!me && id === me
          };
        }).sort((a, b) => a.rank - b.rank);
        const mine = rows.find(x => x.me) || null;
        Debug.log('lb getEntries: ' + rows.length + ' rows, me ' + (mine ? '#' + mine.rank : '-'));
        const data = { rows, mine };
        this.cache = { data, at: performance.now() };
        return data;
      });
      p.catch(e => Debug.log('lb getEntries FAILED: ' + this.brief(e)));
      return p;
    },

    // Кэш таблицы для строки на экране победы: грузится в фоне при старте забега и открытии
    // меню, не чаще раза в CACHE_MS (любая успешная загрузка — тоже в кэш). Экран победы
    // запросов не делает — только сравнивает счёт забега с кэшем.
    CACHE_MS: 5 * 60 * 1000,
    RETRY_MS: 60 * 1000,   // не загрузилось — фоновая попытка снова не раньше чем через минуту
    cache: null,       // { data, at: performance.now() }
    prefetching: false,
    failedAt: -Infinity,
    prefetch(why) {
      if (!this.available() || this.prefetching) return;
      const now = performance.now();
      if (this.cache && now - this.cache.at < this.CACHE_MS) return;
      if (now - this.failedAt < this.RETRY_MS) return;
      this.prefetching = true;
      Debug.log('lb prefetch (' + why + ')');
      this.load().then(() => { this.prefetching = false; }, () => { this.prefetching = false; this.failedAt = performance.now(); });
    },
    // Строка экрана победы для счёта забега score (пройдено уровней) — по кэшу, себя не считаем:
    //   обогнал в этом уровне (у него ровно score − 1) → { key: 'lbPassed', name, n: место };
    //   иначе ближайший выше (счёт ≥ score) → { key: 'lbNext', name, n: его уровень, k: сколько ещё };
    //   выше никого → { key: 'lbFirst' }. Нет кэша / таблица пуста → null.
    // Равный счёт — он впереди (сервер не поднимает новичка выше при равенстве).
    progressLine(score) {
      if (!this.available() || !this.cache || !(score > 0)) return null;
      const others = this.cache.data.rows.filter(r => !r.me);
      if (!others.length) return null;
      const ahead = others.filter(r => r.score >= score);
      const passed = others.find(r => r.score === score - 1);   // первый по месту из обойдённых
      if (passed) return { key: 'lbPassed', name: this.displayName(passed), n: ahead.length + 1 };
      if (!ahead.length) return { key: 'lbFirst' };
      const next = ahead[ahead.length - 1];   // ближайший выше: последний по месту среди «впереди»
      return { key: 'lbNext', name: this.displayName(next), n: next.score, k: next.score - score + 1 };
    },

    // Имя от сервера; пустое — «Игрок #последние 4 символа id»
    displayName(row) {
      return row.name || Lang.t('playerN', { id: row.id.slice(-4) || '?' });
    },

    // Bridge возвращает разобранный JSON ответа как есть, даже при HTTP-ошибке
    isError(r) {
      return !!r && typeof r === 'object' && !Array.isArray(r) &&
        (!!r.error || r.success === false || r.statusCode >= 400 || r.status >= 400);
    },
    brief(x) {
      if (x === undefined) return 'rejected (no player id?)';
      if (x && x.message) return String(x.message).slice(0, 120);
      try { return JSON.stringify(x).slice(0, 120); } catch (e) { return String(x); }
    }
  };

  // ============================================================
  // Music — генеративная фоновая музыка (Web Audio, без файлов).
  // Спокойный лоу-фай/эмбиент: пэды на септаккордах, мягкий бас, редкие ноты
  // «челесты». Все узлы создаются ОДИН раз в build(); дальше меняются только
  // частоты и огибающие — новые узлы во время игры не появляются.
  // Используется только из AudioManager.
  // ============================================================
  const Music = {
    BPM: 66,
    BEATS_PER_CHORD: 8,           // 2 такта на аккорд
    LOOKAHEAD: 1.5,               // сек: насколько вперёд планируем события
    // Аккорды (MIDI): все диатонические в до мажоре, мягкие септ-/секстаккорды
    CHORDS: {
      Cmaj7: [0, 4, 7, 11], Am7: [9, 0, 4, 7], Fmaj7: [5, 9, 0, 4], G6: [7, 11, 2, 4],
      Em7: [4, 7, 11, 2], Dm7: [2, 5, 9, 0]
    },
    ROOT: { Cmaj7: 36, Am7: 45, Fmaj7: 41, G6: 43, Em7: 40, Dm7: 38 },   // бас (C2..A2)
    PROGRESSIONS: [
      ['Cmaj7', 'Am7', 'Fmaj7', 'G6'],
      ['Fmaj7', 'Em7', 'Dm7', 'Cmaj7'],
      ['Am7', 'Dm7', 'G6', 'Cmaj7'],
      ['Cmaj7', 'Fmaj7', 'Em7', 'Am7'],
      ['Dm7', 'G6', 'Cmaj7', 'Am7'],
      ['Fmaj7', 'G6', 'Em7', 'Am7']
    ],
    // Мелодия: пентатоника до мажора E4..A5 (без высоких частот)
    SCALE: [64, 67, 69, 72, 74, 76, 79, 81],
    MEL_VOICES: 8,

    built: false,
    playing: false,

    build(ctx, dest) {
      if (this.built) return;
      this.ctx = ctx;
      const g = v => { const n = ctx.createGain(); n.gain.value = v; return n; };
      // общий фильтр: срезаем верх
      this.tone = ctx.createBiquadFilter();
      this.tone.type = 'lowpass'; this.tone.frequency.value = 2000; this.tone.Q.value = 0.4;
      this.tone.connect(dest);
      // «пространство»: эхо с затуханием и фильтром в петле
      this.send = g(0.32);
      this.delay = ctx.createDelay(2);
      this.delay.delayTime.value = (60 / this.BPM) * 0.75;
      this.fb = g(0.38);
      this.dlp = ctx.createBiquadFilter(); this.dlp.type = 'lowpass'; this.dlp.frequency.value = 1300;
      this.send.connect(this.delay); this.delay.connect(this.dlp); this.dlp.connect(this.fb);
      this.fb.connect(this.delay); this.dlp.connect(this.tone);

      // пэды: 2 банка по 4 голоса (по 2 слегка расстроенных треугольника), кроссфейд между аккордами
      this.padFilter = ctx.createBiquadFilter();
      this.padFilter.type = 'lowpass'; this.padFilter.frequency.value = 850; this.padFilter.Q.value = 0.5;
      this.padFilter.connect(this.tone);
      this.lfo = ctx.createOscillator(); this.lfo.frequency.value = 0.045;
      this.lfoAmt = g(260); this.lfo.connect(this.lfoAmt); this.lfoAmt.connect(this.padFilter.frequency);
      this.lfo.start();
      this.banks = [0, 1].map(() => [0, 1, 2, 3].map(() => {
        const vg = g(0);
        const oscs = [-5, 5].map(cents => {
          const o = ctx.createOscillator(); o.type = 'triangle'; o.detune.value = cents;
          o.connect(vg); o.start(); return o;
        });
        vg.connect(this.padFilter);
        return { oscs, gain: vg, level: 0 };   // level — уровень, к которому голос пришёл
      }));
      this.bank = 0;

      // бас: один синус
      this.bassOsc = ctx.createOscillator(); this.bassOsc.type = 'sine';
      this.bassGain = g(0); this.bassOsc.connect(this.bassGain); this.bassGain.connect(this.tone);
      this.bassOsc.start();

      // ноты «челесты»: пул голосов (основной тон + тихая октава), переиспользуются по кругу
      this.mel = [];
      for (let i = 0; i < this.MEL_VOICES; i++) {
        const vg = g(0);
        const o1 = ctx.createOscillator(); o1.type = 'sine';
        const o2 = ctx.createOscillator(); o2.type = 'sine';
        const og = g(0.16);
        o1.connect(vg); o2.connect(og); og.connect(vg);
        vg.connect(this.tone); vg.connect(this.send);
        o1.start(); o2.start();
        this.mel.push({ o1, o2, gain: vg, freeAt: 0 });
      }
      this.built = true;
    },

    midi(n) { return 440 * Math.pow(2, (n - 69) / 12); },

    start() {
      if (!this.built || this.playing) return;
      this.playing = true;
      const now = this.ctx.currentTime;
      if (!this.nextTime || this.nextTime < now) {
        this.nextTime = now + 0.1;
        this.prog = null; this.step = 4;
      }
    },
    stop() { this.playing = false; },

    // Планировщик: вызывается по таймеру AudioManager; планирует аккорды до now + LOOKAHEAD.
    // Пока контекст на паузе (suspend), его время стоит — ничего лишнего не планируется.
    tick(until) {
      if (!this.playing) return;
      const end = until != null ? until : this.ctx.currentTime + this.LOOKAHEAD;
      const chordLen = this.BEATS_PER_CHORD * 60 / this.BPM;
      // если таймер долго не вызывался (вкладка в фоне) — не догоняем прошлое
      if (this.nextTime < this.ctx.currentTime - 0.05) this.nextTime = this.ctx.currentTime + 0.1;
      while (this.nextTime < end) {
        this.chord(this.nextTime, chordLen);
        this.nextTime += chordLen;
      }
    },

    // Выбор следующего аккорда: прогрессии по 4 аккорда, каждая следующая — случайная другая;
    // у каждой прогрессии своя «плотность» мелодии (иногда — только пэды, «передышка»).
    nextChord() {
      if (!this.prog || this.step >= 4) {
        const options = this.PROGRESSIONS.filter(p => p !== this.prog);
        this.prog = options[Math.floor(Math.random() * options.length)];
        this.step = 0;
        const r = Math.random();
        this.density = r < 0.15 ? 0 : r < 0.45 ? 0.14 : r < 0.8 ? 0.22 : 0.3;
        // иногда повторяем запомненный мотив (с транспозицией) — узнаваемость без зацикливания
        this.useMotif = this.motif && this.motif.length > 2 && Math.random() < 0.35;
        this.motifShift = Math.floor(Math.random() * 3) - 1;
        if (!this.useMotif) this.motif = [];
      }
      return this.prog[this.step++];
    },

    // Расположение аккорда с плавным голосоведением (минимум движения голосов)
    voicing(name) {
      const pcs = this.CHORDS[name];
      const prev = this.lastVoicing || [55, 60, 64, 67];
      let best = null, bestCost = Infinity;
      for (let inv = 0; inv < 4; inv++) {
        for (let base = 48; base <= 60; base++) {
          if ((base % 12) !== pcs[inv]) continue;
          const v = [base]; let ok = true;
          for (let k = 1; k < 4; k++) {
            let n = v[k - 1] + 1;
            while ((n % 12) !== pcs[(inv + k) % 4]) n++;
            v.push(n);
          }
          if (v[0] < 50 || v[3] > 74) ok = false;
          if (!ok) continue;
          const cost = v.reduce((s, n, k) => s + Math.abs(n - prev[k]), 0) + Math.random() * 2;
          if (cost < bestCost) { bestCost = cost; best = v; }
        }
      }
      this.lastVoicing = best;
      return best;
    },

    chord(t, len) {
      const name = this.nextChord();
      const notes = this.voicing(name);
      // пэды: новый банк плавно входит, старый плавно уходит
      const fadeIn = 2.2, fadeOut = 2.8, padVol = 0.075;
      const outBank = this.banks[this.bank];
      this.bank = 1 - this.bank;
      const inBank = this.banks[this.bank];
      // затухание начинается с фактического уровня голоса — без скачков громкости
      outBank.forEach(v => {
        v.gain.gain.cancelScheduledValues(t);
        v.gain.gain.setValueAtTime(v.level, t);
        v.gain.gain.linearRampToValueAtTime(0, t + fadeOut);
        v.level = 0;
      });
      inBank.forEach((v, k) => {
        const f = this.midi(notes[k]);
        v.oscs.forEach(o => o.frequency.setValueAtTime(f, t));
        v.level = padVol * (0.85 + Math.random() * 0.3);
        v.gain.gain.cancelScheduledValues(t);
        v.gain.gain.setValueAtTime(0, t);
        v.gain.gain.linearRampToValueAtTime(v.level, t + fadeIn);
      });
      // бас: мягкая атака, медленное затухание
      const bg = this.bassGain.gain;
      // остаток предыдущей ноты баса к моменту t (экспонента ниже) — продолжаем с него
      const rest = this.bassPlayed ? Math.max(0.0001, 0.16 * Math.exp(-(len - 0.4) / 2.2)) : 0.0001;
      this.bassPlayed = true;
      bg.cancelScheduledValues(t);
      bg.setValueAtTime(rest, t);
      this.bassOsc.frequency.setValueAtTime(this.midi(this.ROOT[name]), t);
      bg.linearRampToValueAtTime(0.16, t + 0.35);
      bg.setTargetAtTime(0.0001, t + 0.4, 2.2);
      this.melody(t, len, name);
    },

    // Мелодия на аккорд: 16 восьмых, редкие ноты; случайное блуждание по пентатонике
    // с предпочтением шагов, на сильных долях — тона аккорда.
    melody(t, len, name) {
      const slot = len / 16;
      const pcs = this.CHORDS[name];
      if (this.useMotif) {
        const part = this.motif.filter(m => m.step === this.step - 1);
        part.forEach(m => {
          const idx = clamp(m.idx + this.motifShift, 0, this.SCALE.length - 1);
          this.note(t + m.s * slot, this.SCALE[idx], m.vel);
        });
        return;
      }
      if (this.density === 0) return;
      if (this.idx == null) this.idx = 3;
      for (let s = 0; s < 16; s++) {
        const strong = s % 4 === 0;
        const p = this.density * (strong ? 1.6 : s % 2 === 0 ? 0.9 : 0.45);
        if (Math.random() >= p) continue;
        const r = Math.random();
        let step = r < 0.32 ? 1 : r < 0.64 ? -1 : r < 0.78 ? 2 : r < 0.92 ? -2 : 0;
        let idx = clamp(this.idx + step, 0, this.SCALE.length - 1);
        if (strong) {   // на сильной доле — ближайший тон аккорда
          for (let d = 0; d < this.SCALE.length; d++) {
            const a = idx + d, b = idx - d;
            if (a < this.SCALE.length && pcs.includes(this.SCALE[a] % 12)) { idx = a; break; }
            if (b >= 0 && pcs.includes(this.SCALE[b] % 12)) { idx = b; break; }
          }
        }
        this.idx = idx;
        const vel = 0.6 + Math.random() * 0.4;
        this.note(t + s * slot, this.SCALE[idx], vel);
        if (this.motif.length < 24) this.motif.push({ step: this.step - 1, s, idx, vel });
      }
    },

    // Нота «челесты»: мягкая атака, долгое естественное затухание
    note(t, n, vel) {
      let v = this.mel[0];
      for (const x of this.mel) if (x.freeAt < v.freeAt) v = x;
      const f = this.midi(n);
      v.o1.frequency.setValueAtTime(f, t);
      v.o2.frequency.setValueAtTime(f * 2, t);
      const gg = v.gain.gain;
      gg.cancelScheduledValues(t);
      gg.setValueAtTime(0.0001, t);
      gg.linearRampToValueAtTime(0.11 * vel, t + 0.025);
      gg.setTargetAtTime(0.0001, t + 0.03, 0.75);
      v.freeAt = t + 3.5;
    }
  };

  // ============================================================
  // AudioManager (Web Audio API, звуки синтезируются)
  // ============================================================
  const AudioManager = {
    // Граф: sfx (звуки, вкл/выкл) ─┐
    //       music (музыка, вкл/выкл) ┴→ master (плавная пауза) → выход
    ctx: null,
    master: null,
    sfx: null,
    musicBus: null,
    noise: null,
    muted: false,        // звуки выключены
    musicMuted: false,   // музыка выключена
    // Громкость музыки подобрана замером (взвешенный по слуху уровень): в среднем
    // на ~10–15 дБ тише звуков игры, самые громкие моменты не громче щелчка.
    MUSIC_VOLUME: 0.045,
    pauses: new Set(),   // причины паузы звука: ad, hidden, blur, platform, platformAudio
    _running: null,
    _suspendTimer: 0,
    _musicTimer: 0,

    // Вызывается из обработчиков касаний: первое касание создаёт контекст и запускает музыку
    unlock() {
      if (!this.ctx) {
        const AC = global.AudioContext || global.webkitAudioContext;
        if (!AC) return;
        try {
          this.ctx = new AC();
          this.master = this.ctx.createGain();
          this.master.gain.value = this.pauses.size ? 0 : 1;
          this.master.connect(this.ctx.destination);
          this.sfx = this.ctx.createGain();
          this.sfx.gain.value = this.muted ? 0 : 0.7;
          this.sfx.connect(this.master);
          this.musicBus = this.ctx.createGain();
          this.musicBus.gain.value = 0;
          this.musicBus.connect(this.master);
          Music.build(this.ctx, this.musicBus);
          // планировщик музыки: только планирует события вперёд, узлы не создаёт
          this._musicTimer = setInterval(() => Music.tick(), 250);
          if (!this.musicMuted) this._musicOn(2.5);   // плавное нарастание после первого касания
          // буфер белого шума для «свиста»
          const len = Math.floor(this.ctx.sampleRate * 0.5);
          this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
          const ch = this.noise.getChannelData(0);
          for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
        } catch (e) { this.ctx = null; return; }
      }
      this._sync();
    },
    // Пауза: плавно уводим общий уровень в 0 и затем останавливаем контекст;
    // снятие паузы: возобновляем контекст и плавно возвращаем уровень.
    _sync() {
      if (!this.ctx) return;
      const run = this.pauses.size === 0;
      // iOS Safari бывает в состоянии 'interrupted' — его тоже возобновляем
      if (run && this.ctx.state !== 'running' && this.ctx.state !== 'closed') this.ctx.resume().catch(() => {});
      if (run === this._running) return;
      this._running = run;
      clearTimeout(this._suspendTimer);
      this._ramp(this.master.gain, run ? 1 : 0, run ? 1.2 : 0.45);
      if (!run) {
        this._suspendTimer = setTimeout(() => {
          if (this.pauses.size && this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
        }, 550);
      }
    },
    _ramp(param, to, sec) {
      const t = this.ctx.currentTime;
      param.cancelScheduledValues(t);
      param.setValueAtTime(param.value, t);
      param.linearRampToValueAtTime(to, t + sec);
    },
    _musicOn(sec) {
      Music.start();
      Music.tick();
      this._ramp(this.musicBus.gain, this.MUSIC_VOLUME, sec);
    },
    setMuted(m) {
      this.muted = !!m;
      if (this.sfx) this._ramp(this.sfx.gain, this.muted ? 0 : 0.7, 0.05);
    },
    setMusicMuted(m) {
      this.musicMuted = !!m;
      if (!this.ctx) return;   // музыка стартует при первом касании (unlock)
      if (this.musicMuted) {
        this._ramp(this.musicBus.gain, 0, 0.6);
        Music.stop();
      } else this._musicOn(2);
    },
    setPaused(reason, on) {
      if (on) this.pauses.add(reason); else this.pauses.delete(reason);
      this._sync();
    },
    // Из обработчика нажатия кнопки: возобновить контекст (без await) — жест пользователя
    resumeContext() {
      if (this.ctx && this.ctx.state !== 'running' && this.ctx.state !== 'closed') this.ctx.resume().catch(() => {});
      this._sync();
    },
    pauseForAd() { this.setPaused('ad', true); },
    resumeAfterAd() { this.setPaused('ad', false); },
    setHidden(h) { this.setPaused('hidden', h); },

    _ready() { return this.ctx && !this.muted && this.ctx.state === 'running'; },

    tone(freq, dur, type, vol, slideTo, delay) {
      if (!this._ready()) return;
      const t = this.ctx.currentTime + (delay || 0);
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, t);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(this.sfx);
      o.start(t); o.stop(t + dur + 0.05);
    },

    click() { this.tone(720, 0.07, 'sine', 0.22, 980); },

    // Улёт стрелки подряд: мягкий ксилофон, каждая следующая — ступенью выше (step 0..7,
    // гамма до мажора C5…C6 — 8 ступеней = октава, в тон музыке)
    COMBO: [0, 2, 4, 5, 7, 9, 11, 12],
    combo(step) {
      const f = 523.25 * Math.pow(2, this.COMBO[clamp(step | 0, 0, 7)] / 12);
      this.tone(f, 0.55, 'sine', 0.2);
      this.tone(f * 2, 0.22, 'triangle', 0.045);
      this.tone(f * 3.93, 0.07, 'sine', 0.05);   // «деревянный» призвук удара
    },

    whoosh() {
      if (!this._ready()) return;
      const t = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noise;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 1.4;
      bp.frequency.setValueAtTime(500, t);
      bp.frequency.exponentialRampToValueAtTime(2600, t + 0.28);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.2, t + 0.06);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
      src.connect(bp); bp.connect(g); g.connect(this.sfx);
      src.start(t); src.stop(t + 0.4);
      this.tone(880, 0.05, 'sine', 0.08, 1200); // лёгкий «тик» в начале
    },

    error() {
      if (!this._ready()) return;
      const t = this.ctx.currentTime;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 900;
      lp.connect(this.sfx);
      [[200, 120, 0], [150, 95, 0.05]].forEach(([f1, f2, d]) => {
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.type = 'square';
        o.frequency.setValueAtTime(f1, t + d);
        o.frequency.exponentialRampToValueAtTime(f2, t + d + 0.22);
        g.gain.setValueAtTime(0.0001, t + d);
        g.gain.exponentialRampToValueAtTime(0.13, t + d + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.24);
        o.connect(g); g.connect(lp);
        o.start(t + d); o.stop(t + d + 0.3);
      });
    },

    // Бустеры: взрыв бомбы (шум + низкий удар), удар молота, «Отмена» (вверх)
    bomb() {
      if (!this._ready()) return;
      const t = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noise;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(2400, t);
      lp.frequency.exponentialRampToValueAtTime(180, t + 0.45);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.5, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.48);
      src.connect(lp); lp.connect(g); g.connect(this.sfx);
      src.start(t); src.stop(t + 0.5);
      this.tone(120, 0.4, 'sine', 0.35, 45);
    },
    hammer() {
      this.tone(170, 0.18, 'triangle', 0.3, 80, 0.2);
      this.tone(1400, 0.06, 'square', 0.04, 900, 0.2);
    },
    undo() {
      [659.25, 523.25, 783.99].forEach((f, k) => this.tone(f, 0.18, 'sine', 0.16, null, k * 0.07));
    },

    win() {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((f, i) => this.tone(f, 0.32, 'triangle', 0.2, null, i * 0.1));
      this.tone(1318.5, 0.5, 'sine', 0.1, null, 0.42);
    },

    // Новый рекорд: короткая фанфара (до мажор, восходящая + аккорд)
    fanfare() {
      [[392, 0], [523.25, 0.12], [659.25, 0.24], [783.99, 0.36]].forEach(([f, d]) => this.tone(f, 0.22, 'triangle', 0.2, null, d));
      [523.25, 659.25, 783.99, 1046.5].forEach(f => this.tone(f, 0.9, 'triangle', 0.12, null, 0.5));
      this.tone(1568, 0.6, 'sine', 0.06, null, 0.55);
    },

    lose() {
      [392, 330, 262].forEach((f, i) => this.tone(f, 0.28, 'triangle', 0.16, f * 0.97, i * 0.14));
    }
  };

  // ============================================================
  // AdsManager (заглушки)
  // ============================================================
  // Интерфейс (не зависит от площадки):
  //   showRewarded({ placement, onRewarded, onClose, onError })
  //   showInterstitial({ placement, onClose(wasShown), onError })
  //   showBanner() / hideBanner()
  // Реализации:
  //   'bridge' — Playgama Bridge: bridge.advertisement.showInterstitial/showRewarded/showBanner,
  //              итог узнаём по событиям INTERSTITIAL_STATE_CHANGED / REWARDED_STATE_CHANGED;
  //   'fake'   — заглушка, только для локального запуска без площадки;
  //   'none'   — Bridge не поднялся на площадке: рекламы нет.
  // Частоту интерстишлов контролирует Bridge/площадка: если показ не разрешён,
  // приходит FAILED → onClose(false). На время рекламы: звук выключен, ввод
  // заблокирован (busy); всё возвращается ДО колбэков игры — при любом исходе.
  // Состояния Bridge (адаптер Playgama): loading (сразу в show) → opened → [rewarded] →
  // closed; failed — не показана. Bridge шлёт состояние только при его смене и молча
  // игнорирует show, пока идёт ЛЮБАЯ реклама. Если closed не пришёл — показ закрывает
  // касание игрока в игре (Game.recover), а после rewarded — таймер AD_REWARDED_CLOSE_MS.
  const AdsManager = {
    busy: false,
    endedAt: -1e9,               // performance.now() окончания последнего показа
    cur: null,                   // текущий показ Bridge: { kind, placement, startedAt, opened, rewarded, finish }
    userClosed: false,           // игрок касался игры после показа: реклама точно не на экране, что бы ни думал Bridge
    mode: 'fake',
    fakeMode: 'ok',              // заглушка: 'ok' | 'error' — для проверки onError из консоли
    onPauseChange: null,         // Game подписывается: пауза/звук на время показа

    init() {
      this.mode = Platform.ready && !Platform.isLocal() ? 'bridge'
        : Platform.isLocal() ? 'fake' : 'none';
      console.log('[Ads] mode:', this.mode, 'platform:', Platform.id());
      Debug.log('ads mode: ' + this.mode + ' off: ' + (['interstitial', 'rewarded', 'banner'].filter(k => !this.enabled(k)).join(',') || '-'));
      // для отладки: все состояния рекламы Bridge, и интерстишл, и за награду
      if (this.mode === 'bridge') {
        try {
          const b = Platform.bridge;
          b.advertisement.on(b.EVENT_NAME.INTERSTITIAL_STATE_CHANGED, st => Debug.log('bridge interstitial: ' + st));
          b.advertisement.on(b.EVENT_NAME.REWARDED_STATE_CHANGED, st => Debug.log('bridge rewarded: ' + st));
          b.advertisement.on(b.EVENT_NAME.BANNER_STATE_CHANGED, st => Debug.log('bridge banner: ' + st));
        } catch (e) { /* ignore */ }
      }
    },

    // Состояния рекламы в Bridge: { interstitial, rewarded } или null (не Bridge)
    bridgeStates() {
      if (this.mode !== 'bridge') return null;
      try {
        const a = Platform.bridge.advertisement;
        return { interstitial: a.interstitialState, rewarded: a.rewardedState };
      } catch (e) { return null; }
    },
    // Bridge считает, что реклама на экране (его ключи паузы interstitial/rewarded)
    bridgeAdActive() {
      const s = this.bridgeStates();
      return !!s && (s.interstitial === 'opened' || s.rewarded === 'opened' || s.rewarded === 'rewarded');
    },
    // Bridge молча проигнорирует новый показ: идёт (или «залипла») любая реклама
    bridgeBusy() {
      const s = this.bridgeStates();
      return !!s && (s.interstitial === 'loading' || s.interstitial === 'opened' ||
        s.rewarded === 'loading' || s.rewarded === 'opened' || s.rewarded === 'rewarded');
    },
    // Показ у нас закончен (closed не пришёл — касание или AD_REWARDED_CLOSE_MS), а по Bridge
    // реклама ещё на экране, и игрок игру с тех пор не трогал — звук пока не возвращаем
    adStillOnScreen() { return this.mode === 'bridge' && !this.busy && !this.userClosed && this.bridgeAdActive(); },
    // Показ идёт дольше AD_STUCK_MS — касание в игре значит, что реклама уже не на экране
    isStuck() { return !!this.cur && performance.now() - this.cur.startedAt > CONFIG.AD_STUCK_MS; },
    // Касание игрока: реклама не на экране. Текущий показ (closed от площадки не пришёл) — закрыть.
    confirmClosedByUser(why) {
      this.userClosed = true;
      if (!this.cur) return;
      Debug.log('ads force close (' + why + ')');
      this.cur.finish(null);
    },

    // Вид рекламы выключен в конфиге сборки (arrows.ads.<вид> = false; напр. CrazyGames Basic Launch,
    // где реклама отключена площадкой): кнопок «за рекламу» нет, интерстишл и баннер не запрашиваются
    enabled(kind) {
      if (this.mode !== 'bridge') return true;
      const ads = Platform.gameOptions().ads;
      return !(ads && ads[kind] === false);
    },

    showRewarded(cb = {}) {
      if (this.busy) { if (cb.onError) cb.onError(new Error('ad busy')); return; }
      if (!this.enabled('rewarded')) { if (cb.onError) cb.onError(new Error('ad disabled')); return; }
      Debug.log('ads.showRewarded(' + (cb.placement || '') + ')');
      // награда — один раз: сразу по состоянию rewarded (не дожидаясь closed) или по итогу
      let given = false;
      const reward = () => {
        if (given) return;
        given = true;
        Debug.log('ads reward: ' + (cb.placement || ''));
        if (cb.onRewarded) cb.onRewarded();
      };
      const done = outcome => {
        console.log('[Ads] rewarded:', outcome);
        Debug.log('ads onClose rewarded: ' + outcome);
        if (outcome === 'error') { if (cb.onError) cb.onError(new Error('ad failed')); return; }
        if (outcome === 'complete') reward();
        if (cb.onClose) cb.onClose();
      };
      if (this.mode === 'bridge') this._bridgeShow('rewarded', cb.placement, done, reward);
      else if (this.mode === 'fake') this._fake(Lang.t('adRewarded'), true, done);
      else done('error');
    },

    showInterstitial(cb = {}) {
      if (this.busy) { if (cb.onError) cb.onError(new Error('ad busy')); return; }
      Debug.log('ads.showInterstitial(' + (cb.placement || '') + ')');
      if (!this.enabled('interstitial')) { if (cb.onClose) cb.onClose(false); return; }
      const done = outcome => {
        console.log('[Ads] interstitial:', outcome);
        Debug.log('ads onClose interstitial: ' + outcome);
        if (outcome === 'error') { if (cb.onError) cb.onError(new Error('ad failed')); return; }
        if (cb.onClose) cb.onClose(outcome === 'complete');
      };
      if (this.mode === 'bridge') this._bridgeShow('interstitial', cb.placement, done);
      else if (this.mode === 'fake') this._fake(Lang.t('adInterstitial'), false, done);
      else done('skipped');
    },

    // arrows.ads.banner = 'sticky' (Яндекс): стики-баннер площадки — вне поля игры (iframe ужимается),
    // поэтому показываем один раз после game_ready и не прячем: иначе поле прыгало бы на каждом уровне
    stickyBanner() {
      if (this.mode !== 'bridge') return false;
      const ads = Platform.gameOptions().ads;
      return !!ads && ads.banner === 'sticky';
    },
    stickyShown: false,
    // Стики-баннер: только если площадка поддерживает
    showBanner() {
      if (this.mode !== 'bridge' || !this.enabled('banner')) return;
      if (this.stickyBanner()) {
        if (this.stickyShown || !Platform.readySent) return;
        this.stickyShown = true;
      }
      try {
        const ads = Platform.bridge.advertisement;
        Debug.log('ads.showBanner (supported=' + ads.isBannerSupported + ')');
        if (ads.isBannerSupported) ads.showBanner('bottom');
      } catch (e) { /* ignore */ }
    },
    hideBanner() {
      if (this.mode !== 'bridge' || !this.enabled('banner') || this.stickyBanner()) return;
      try {
        const ads = Platform.bridge.advertisement;
        Debug.log('ads.hideBanner (supported=' + ads.isBannerSupported + ')');
        if (ads.isBannerSupported) ads.hideBanner();
      } catch (e) { /* ignore */ }
    },
    // Для отладки: { supported, state } баннера в Bridge или null
    bannerInfo() {
      if (this.mode !== 'bridge') return null;
      try {
        const a = Platform.bridge.advertisement;
        return { supported: a.isBannerSupported, state: a.bannerState };
      } catch (e) { return null; }
    },

    _setPaused(on) {
      if (!on) this.endedAt = performance.now();
      if (this.onPauseChange) this.onPauseChange(on);
      else if (on) AudioManager.pauseForAd(); else AudioManager.resumeAfterAd();
    },

    // outcome: 'complete' (досмотрели) | 'closed' (закрыли без награды) | 'skipped' (не показана) | 'error'
    // onReward — для rewarded: вызывается сразу при состоянии rewarded
    _bridgeShow(kind, placement, done, onReward) {
      const b = Platform.bridge, ads = b.advertisement;
      const isRewarded = kind === 'rewarded';
      const ST = isRewarded ? b.REWARDED_STATE : b.INTERSTITIAL_STATE;
      const event = isRewarded ? b.EVENT_NAME.REWARDED_STATE_CHANGED : b.EVENT_NAME.INTERSTITIAL_STATE_CHANGED;
      // Bridge молча игнорирует показ, пока идёт любая реклама (в т.ч. «залипшая» без closed)
      if (this.bridgeBusy()) {
        const st = this.bridgeStates();
        Debug.log('ads skip: bridge busy (int=' + st.interstitial + ' rew=' + st.rewarded + ')');
        done(isRewarded ? 'error' : 'skipped');
        return;
      }
      this.busy = true;
      this.userClosed = false;
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      let opened = false, rewarded = false, settled = false, paused = false, rewardTimer = 0;
      const cur = this.cur = { kind, placement, startedAt: performance.now(), opened: false, rewarded: false, finish: null };
      // outcome === null — показ закрыт принудительно (closed не пришёл): итог по тому, что успело прийти
      const finish = outcome => {
        if (settled) return;
        settled = true;
        if (outcome === null) outcome = isRewarded ? (rewarded ? 'complete' : 'closed') : (opened ? 'complete' : 'skipped');
        ads.off(event, onState);
        clearTimeout(guard);
        clearTimeout(rewardTimer);
        if (this.cur === cur) this.cur = null;
        Debug.log('ads finish ' + kind + ': ' + outcome);
        this.busy = false;
        this._setPaused(false);   // всегда: снимает и паузу, и «чужой» blur от рекламы
        done(outcome);
      };
      cur.finish = finish;
      const onState = state => {
        if (state === ST.OPENED) {
          opened = cur.opened = true;
          clearTimeout(guard);
          if (!paused) { paused = true; this._setPaused(true); }
        } else if (isRewarded && state === ST.REWARDED) {
          if (rewarded) return;
          rewarded = cur.rewarded = true;
          clearTimeout(guard);
          if (onReward) onReward();   // награда сразу, не дожидаясь closed
          // closed может не прийти — держим игру не дольше AD_REWARDED_CLOSE_MS
          rewardTimer = setTimeout(() => finish('complete'), CONFIG.AD_REWARDED_CLOSE_MS);
        } else if (state === ST.CLOSED) {
          finish(isRewarded ? (rewarded ? 'complete' : 'closed') : (opened ? 'complete' : 'skipped'));
        } else if (state === ST.FAILED) {
          finish(isRewarded ? (rewarded ? 'complete' : 'error') : 'skipped');
        }
      };
      // реклама так и не открылась (зависла загрузка) — возвращаем игру
      const guard = setTimeout(() => finish(isRewarded ? 'error' : 'skipped'), CONFIG.AD_OPEN_TIMEOUT_MS);
      ads.on(event, onState);
      try {
        if (isRewarded) ads.showRewarded(placement || null);
        else ads.showInterstitial(placement || null);
      } catch (e) { finish(isRewarded ? 'error' : 'skipped'); }
    },

    // Заглушка для локального запуска. outcome: 'complete' | 'closed' | 'error'
    _fake(text, closable, done) {
      this.busy = true;
      this._setPaused(true);
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      let settled = false;
      const finish = outcome => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        UI.hideAd();
        this.busy = false;
        this._setPaused(false);
        done(outcome);
      };
      const timer = setTimeout(() => finish(this.fakeMode === 'error' ? 'error' : 'complete'), CONFIG.FAKE_AD_MS);
      UI.showAd(text, closable ? () => finish('closed') : null);
    }
  };

  // ============================================================
  // Renderer (Canvas 2D)
  // ============================================================
  // «Конфетные» глянцевые плитки на сине-фиолетовом фоне (как на обложке):
  // tiles — основной цвет, shadows — торец снизу, lights — светлый верх градиента
  const COLORS = {
    tiles: ['#3E8BFF', '#FF8A2A', '#25C96A', '#A25BFF'],   // вверх, вправо, вниз, влево
    shadows: ['#1D57CF', '#D2600B', '#12964B', '#6E2FD4'],
    lights: ['#8EC3FF', '#FFC27E', '#86F0B0', '#D2A6FF'],
    plate: 'rgba(14, 6, 52, 0.38)',
    slot: 'rgba(255, 255, 255, 0.07)',
    error: '#FF4058',
    hint: '#FFD54A'
  };

  function roundRectPath(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    addRoundRect(ctx, x, y, w, h, r);
  }
  // контур скруглённого прямоугольника — в текущий путь (или Path2D)
  function addRoundRect(p, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    p.moveTo(x + r, y);
    p.lineTo(x + w - r, y);
    p.quadraticCurveTo(x + w, y, x + w, y + r);
    p.lineTo(x + w, y + h - r);
    p.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    p.lineTo(x + r, y + h);
    p.quadraticCurveTo(x, y + h, x, y + h - r);
    p.lineTo(x, y + r);
    p.quadraticCurveTo(x, y, x + r, y);
    p.closePath();
  }

  // Упрощённые анимации (prefers-reduced-motion): без тряски, полёта частиц и влёта плиток
  const Motion = {
    reduced: false,
    init() {
      try {
        const mq = global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)');
        if (!mq) return;
        this.reduced = !!mq.matches;
        const on = () => { this.reduced = !!mq.matches; };
        if (mq.addEventListener) mq.addEventListener('change', on); else if (mq.addListener) mq.addListener(on);
      } catch (e) { /* ignore */ }
    }
  };

  // Частицы (вспышки, осколки, конфетти поля): пул ограничен, время — игровое (на паузе стоят)
  const Particles = {
    list: [],
    MAX: 260,
    // o: { x, y, vx, vy, life, size, color, g (гравитация), drag, shape: 'dot' | 'sq' | 'spark', rot, vr }
    add(o) {
      if (this.list.length >= this.MAX) this.list.shift();
      o.max = o.life;
      this.list.push(o);
    },
    // разлёт из точки: n частиц цвета color со скоростью ~speed (px/с)
    burst(x, y, color, n, speed, size, opt) {
      opt = opt || {};
      if (Motion.reduced) n = Math.min(n, 4);
      for (let k = 0; k < n; k++) {
        const a = Math.random() * Math.PI * 2, v = speed * (0.35 + Math.random() * 0.75);
        this.add({
          x, y, vx: Math.cos(a) * v + (opt.vx || 0), vy: Math.sin(a) * v + (opt.vy || 0),
          life: (opt.life || 0.5) * (0.6 + Math.random() * 0.6), size: size * (0.6 + Math.random() * 0.7),
          color: Array.isArray(color) ? color[k % color.length] : color, g: opt.g || 0, drag: opt.drag || 3,
          shape: opt.shape || 'dot', rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 14
        });
      }
    },
    update(dt) {
      const l = this.list;
      let w = 0;
      for (let k = 0; k < l.length; k++) {
        const p = l[k];
        p.life -= dt;
        if (p.life <= 0) continue;
        const f = Math.max(0, 1 - p.drag * dt);
        p.vx *= f; p.vy = p.vy * f + p.g * dt;
        p.x += p.vx * dt; p.y += p.vy * dt;
        p.rot += p.vr * dt;
        l[w++] = p;
      }
      l.length = w;
    },
    draw(ctx) {
      for (const p of this.list) {
        const k = p.life / p.max;
        ctx.globalAlpha = k < 0.4 ? k / 0.4 : 1;
        ctx.fillStyle = p.color;
        const s = p.size * (0.5 + 0.5 * k);
        if (p.shape === 'sq') {
          ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
          ctx.fillRect(-s / 2, -s / 2, s, s * 0.7);
          ctx.restore();
        } else if (p.shape === 'spark') {
          ctx.fillRect(p.x - s, p.y - s * 0.18, s * 2, s * 0.36);
          ctx.fillRect(p.x - s * 0.18, p.y - s, s * 0.36, s * 2);
        } else {
          ctx.beginPath(); ctx.arc(p.x, p.y, s / 2, 0, Math.PI * 2); ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    },
    clear() { this.list.length = 0; }
  };

  const Renderer = {
    canvas: null,
    ctx: null,
    dpr: 1,
    w: 0,
    h: 0,
    board: null,
    layout: { cell: 40, ox: 0, oy: 0 },
    pieces: new Map(),   // idx -> piece
    flying: [],
    hintIdx: -1,
    levelStart: 0,
    readyAt: 0,        // момент (nowSec), когда все стрелки появились полностью
    APPEAR: 0.38,      // длительность влёта одной плитки
    sparkles: [],      // мерцающие искры фона
    sprites: new Map(),
    shakeAt: -1, shakeAmp: 0,   // тряска экрана при ошибке
    errorAt: -1,                // красная вспышка по краям
    overlays: [],               // эффекты поверх поля: { kind, t0, dur, x, y, ... } (бомба, молот)
    tutorial: null,             // обучение: { step, idx, blocker, text } (Game.tutorial)
    selectMode: null,           // выбор клетки для бустера: 'bomb' | 'hammer'

    init(canvas) {
      Motion.init();
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      const stage = canvas.parentElement;
      const onResize = () => {
        const r = stage.getBoundingClientRect();
        this.resize(r.width, r.height);
      };
      if (global.ResizeObserver) new ResizeObserver(onResize).observe(stage);
      global.addEventListener('resize', onResize);
      global.addEventListener('orientationchange', () => setTimeout(onResize, 120));
      onResize();
    },

    resize(w, h) {
      this.dpr = Math.min(global.devicePixelRatio || 1, 3);
      this.w = Math.max(1, w);
      this.h = Math.max(1, h);
      this.canvas.width = Math.round(this.w * this.dpr);
      this.canvas.height = Math.round(this.h * this.dpr);
      this.makeSparkles();
      this.computeLayout();
      this.draw(nowSec());   // смена размера очищает canvas: перерисовать сразу, даже на паузе
    },

    // Размер canvas по контейнеру. Если площадка прятала iframe (размер 0) или событие
    // resize потерялось, canvas мог остаться не того размера — подгоняем.
    fit() {
      if (!this.canvas) return;
      const r = this.canvas.parentElement.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return;   // iframe сейчас скрыт — подгоним, когда покажут
      const dpr = Math.min(global.devicePixelRatio || 1, 3);
      if (Math.abs(r.width - this.w) > 0.5 || Math.abs(r.height - this.h) > 0.5 || dpr !== this.dpr) {
        Debug.log('canvas fit ' + Math.round(this.w) + 'x' + Math.round(this.h) + ' → ' + Math.round(r.width) + 'x' + Math.round(r.height));
        this.resize(r.width, r.height);
      }
    },

    // Искры фона: число по площади (не больше 46), координаты — доли экрана
    makeSparkles() {
      const n = clamp(Math.round(this.w * this.h / 11000), 12, 46);
      if (this.sparkles.length === n) return;
      this.sparkles = [];
      for (let k = 0; k < n; k++) {
        this.sparkles.push({
          x: Math.random(), y: Math.random(), r: 0.8 + Math.random() * 1.8,
          ph: Math.random() * 6.28, sp: 0.6 + Math.random() * 1.4, vy: 0.004 + Math.random() * 0.01,
          big: Math.random() < 0.22
        });
      }
    },
    drawSparkles(ctx, t) {
      ctx.fillStyle = '#FFFFFF';
      const still = Motion.reduced;
      for (const s of this.sparkles) {
        const tw = still ? 0.5 : Math.max(0, Math.sin(t * s.sp + s.ph));
        const a = 0.12 + 0.55 * tw * tw * tw;
        let y = s.y - (still ? 0 : t * s.vy);
        y = (y - Math.floor(y)) * this.h;
        const x = s.x * this.w;
        ctx.globalAlpha = a;
        if (s.big) {
          const r = s.r * (1.6 + tw);
          ctx.fillRect(x - r, y - 0.6, r * 2, 1.2);
          ctx.fillRect(x - 0.6, y - r, 1.2, r * 2);
        }
        ctx.beginPath(); ctx.arc(x, y, s.r * 0.7, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
    },

    computeLayout() {
      if (!this.board) return;
      const { cols, rows } = this.board;
      const pad = Math.min(this.w, this.h) * 0.04 + 12;
      const cell = Math.floor(Math.min((this.w - pad * 2) / cols, (this.h - pad * 2) / rows, 92));
      this.layout.cell = Math.max(12, cell);
      this.layout.ox = Math.round((this.w - this.layout.cell * cols) / 2);
      this.layout.oy = Math.round((this.h - this.layout.cell * rows) / 2);
      this.buildPaths();
    },
    // Подложка поля (объединение клеток фигуры) и слоты — Path2D один раз на раскладку
    buildPaths() {
      this.platePath = this.slotPath = null;
      if (!this.board || typeof Path2D === 'undefined') return;
      const { cell, ox, oy } = this.layout;
      const { cols, mask } = this.board;
      const plate = new Path2D(), slots = new Path2D();
      const e = cell * 0.16, ss = cell * 0.86;
      const full = mask.every(m => m);
      if (full) addRoundRect(plate, ox - e, oy - e, cell * cols + e * 2, cell * this.board.rows + e * 2, cell * 0.42);
      for (let i = 0; i < mask.length; i++) {
        if (!mask[i]) continue;
        const c = i % cols, r = (i / cols) | 0;
        const x = ox + c * cell, y = oy + r * cell;
        if (!full) addRoundRect(plate, x - e, y - e, cell + e * 2, cell + e * 2, cell * 0.36);
        addRoundRect(slots, x + (cell - ss) / 2, y + (cell - ss) / 2, ss, ss, ss * 0.26);
      }
      this.platePath = plate;
      this.slotPath = slots;
      this.layerVer++;
    },

    setBoard(board, t) {
      this.board = board;
      this.pieces.clear();
      this.flying = [];
      this.overlays = [];
      this.hintIdx = -1;
      this.tutorial = null;
      this.selectMode = null;
      this.levelStart = t;
      Particles.clear();
      let lastAppear = 0;
      for (let i = 0; i < board.grid.length; i++) {
        const d = board.grid[i];
        if (d < 0) continue;
        const c = i % board.cols, r = (i / board.cols) | 0;
        // плитки влетают друг за другом (по диагонали, с лёгким разбросом)
        const appear = 0.08 + (c + r) * 0.032 + ((i * 7919) % 5) * 0.012;
        this.pieces.set(i, { idx: i, c, r, dir: d, appear, shake: -1, flash: -1, blockFlash: -1 });
        lastAppear = Math.max(lastAppear, appear);
      }
      this.readyAt = t + lastAppear + this.APPEAR;
      this.layerVer++;
      this.computeLayout();
    },

    // Появление стрелок — сразу до конца (пауза во время появления, уровень открыт на паузе):
    // замершее на паузе поле никогда не остаётся пустым. true — если что-то изменилось.
    finishAppear(t) {
      if (!this.board || t >= this.readyAt) return false;
      this.layerVer++;
      this.levelStart -= this.readyAt - t;
      this.readyAt = t;
      return true;
    },
    appeared(t) { return !!this.board && t >= this.readyAt; },

    clear() {
      this.board = null;
      this.pieces.clear();
      this.flying = [];
      this.overlays = [];
      this.hintIdx = -1;
      this.tutorial = null;
      this.selectMode = null;
      Particles.clear();
    },

    cellCenter(c, r) {
      const { cell, ox, oy } = this.layout;
      return [ox + (c + 0.5) * cell, oy + (r + 0.5) * cell];
    },
    idxCenter(i) { return this.cellCenter(i % this.board.cols, (i / this.board.cols) | 0); },

    hit(x, y) {
      if (!this.board) return -1;
      const { cell, ox, oy } = this.layout;
      const c = Math.floor((x - ox) / cell), r = Math.floor((y - oy) / cell);
      if (c < 0 || r < 0 || c >= this.board.cols || r >= this.board.rows) return -1;
      return r * this.board.cols + c;
    },

    fly(i, t) {
      const p = this.pieces.get(i);
      if (!p) return;
      this.pieces.delete(i);
      this.layerVer++;
      const [cx, cy] = this.cellCenter(p.c, p.r);
      const { dx, dy } = DIRS[p.dir];
      const cell = this.layout.cell;
      let dist;
      if (dx > 0) dist = this.w - cx + cell;
      else if (dx < 0) dist = cx + cell;
      else if (dy > 0) dist = this.h - cy + cell;
      else dist = cy + cell;
      p.fly = { t0: t, dur: clamp(0.34 + dist / 2200, 0.36, 0.62), dist };
      this.flying.push(p);
      // вспышка на старте: искры цвета плитки + белые
      Particles.burst(cx, cy, [COLORS.tiles[p.dir], COLORS.lights[p.dir], '#FFFFFF'], 12, cell * 4.2, cell * 0.16, { life: 0.42, drag: 5 });
    },

    // Плитка разлетается на месте (бомба, молот): осколки цвета плитки
    shatter(i, t, power) {
      const p = this.pieces.get(i);
      if (!p) return;
      this.pieces.delete(i);
      this.layerVer++;
      const [cx, cy] = this.cellCenter(p.c, p.r);
      const cell = this.layout.cell;
      Particles.burst(cx, cy, [COLORS.tiles[p.dir], COLORS.shadows[p.dir], COLORS.lights[p.dir]], 14, cell * 5 * (power || 1), cell * 0.24,
        { life: 0.7, g: cell * 14, drag: 2.2, shape: 'sq' });
      Particles.burst(cx, cy, '#FFFFFF', 4, cell * 3, cell * 0.12, { life: 0.3, shape: 'spark' });
    },

    shake(i, blocker, t) {
      const p = this.pieces.get(i);
      if (p) { p.shake = t; p.flash = t; }
      const b = this.pieces.get(blocker);
      if (b) b.blockFlash = t;
      this.errorAt = t;
      this.screenShake(t, this.layout.cell * 0.09);
    },
    screenShake(t, amp) {
      if (Motion.reduced) return;
      this.shakeAt = t;
      this.shakeAmp = amp;
    },
    // Молот: замах и удар; плитка разлетается в момент удара (doomAt)
    hammer(i, t) {
      const p = this.pieces.get(i);
      const dur = Motion.reduced ? 0.3 : 0.55;
      if (p) { p.doomAt = t + dur * 0.45; p.doomShake = true; }
      this.effect('hammer', i, t, dur);
    },
    // Бомба: вспышка, ударная волна, плитки зоны разлетаются (от центра — чуть позже)
    bomb(i, cells, t) {
      this.effect('bomb', i, t, 0.6);
      const [x0, y0] = this.idxCenter(i);
      const cell = this.layout.cell;
      cells.forEach(j => {
        const p = this.pieces.get(j);
        if (p) { const [x, y] = this.idxCenter(j); p.doomAt = t + Math.hypot(x - x0, y - y0) / cell * 0.05; }
      });
      Particles.burst(x0, y0, ['#FFE08A', '#FF9A3C', '#FF5A3C', '#FFFFFF'], 26, cell * 7, cell * 0.22, { life: 0.6, drag: 3.2 });
      this.screenShake(t, cell * 0.16);
    },
    // Эффект поверх поля (бомба: kind 'bomb', молот: 'hammer') — см. drawOverlays
    effect(kind, i, t, dur) {
      const [x, y] = this.idxCenter(i);
      this.overlays.push({ kind, t0: t, dur, x, y });
    },

    isAnimating() { return this.flying.length > 0; },

    draw(t) {
      const dt = this.lastDrawT != null ? clamp(t - this.lastDrawT, 0, 0.05) : 0;
      this.lastDrawT = t;
      const ctx = this.ctx;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, this.w, this.h);
      this.drawSparkles(ctx, t);
      Particles.update(dt);
      if (!this.board) { Particles.draw(ctx); return; }

      const { cell } = this.layout;
      const lt = t - this.levelStart;

      // тряска экрана при ошибке
      ctx.save();
      if (this.shakeAt >= 0) {
        const q = (t - this.shakeAt) / 0.32;
        if (q < 1 && q >= 0) {
          const k = (1 - q) * (1 - q) * this.shakeAmp;
          ctx.translate(Math.sin(q * Math.PI * 7) * k, Math.cos(q * Math.PI * 5) * k * 0.5);
        } else this.shakeAt = -1;
      }

      // Спокойная часть поля (подложка, слоты, неподвижные плитки) — из слоя-кэша, когда всё
      // появилось: перерисовывается только при изменениях; анимированные плитки — поверх
      const cached = this.appeared(t) && this.useLayer(t);
      if (!cached) {
        const slotA = Motion.reduced ? 1 : clamp(lt / 0.3, 0, 1);
        this.drawPlate(ctx, slotA);
      } else ctx.drawImage(this.layer, 0, 0, this.w, this.h);

      // режим выбора клетки (бомба/молот): поле мягко пульсирует
      if (this.selectMode) {
        const k = 0.5 + 0.5 * Math.sin(t * 6);
        ctx.save();
        ctx.globalAlpha = 0.25 + 0.25 * k;
        ctx.strokeStyle = this.selectMode === 'bomb' ? '#FF6B3D' : COLORS.hint;
        ctx.lineWidth = Math.max(2, cell * 0.06);
        const { ox, oy } = this.layout, e = cell * 0.22;
        roundRectPath(ctx, ox - e, oy - e, cell * this.board.cols + e * 2, cell * this.board.rows + e * 2, cell * 0.45);
        ctx.stroke();
        ctx.restore();
      }

      // Стоящие стрелки (снятые бустером — разлетаются в свой момент)
      for (const p of this.pieces.values()) {
        if (p.doomAt != null && t >= p.doomAt) { if (p.doomShake) this.screenShake(t, cell * 0.1); this.shatter(p.idx, t, 1.1); continue; }
        if (cached && !this.isActive(p, t)) continue;   // уже в слое
        this.drawStatic(ctx, p, t, lt);
      }

      // Улетающие — поверх
      for (let k = this.flying.length - 1; k >= 0; k--) {
        const p = this.flying[k];
        const q = (t - p.fly.t0) / p.fly.dur;
        if (q >= 1) { this.flying.splice(k, 1); continue; }
        this.drawFlying(ctx, p, q, dt);
      }
      Particles.draw(ctx);
      this.drawOverlays(ctx, t);
      this.drawTutorial(ctx, t);
      ctx.restore();

      // красная вспышка по краям при ошибке
      if (this.errorAt >= 0) {
        const q = (t - this.errorAt) / 0.38;
        if (q < 1 && q >= 0) {
          const g = ctx.createRadialGradient(this.w / 2, this.h / 2, Math.min(this.w, this.h) * 0.3, this.w / 2, this.h / 2, Math.max(this.w, this.h) * 0.75);
          g.addColorStop(0, 'rgba(255,40,70,0)');
          g.addColorStop(1, 'rgba(255,40,70,' + (0.42 * (1 - q)).toFixed(3) + ')');
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, this.w, this.h);
        } else this.errorAt = -1;
      }
    },

    drawPlate(ctx, alpha) {
      if (!this.platePath) return;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = COLORS.plate;
      ctx.fill(this.platePath);
      ctx.fillStyle = COLORS.slot;
      ctx.fill(this.slotPath);
      ctx.globalAlpha = 1;
    },
    // Плитка сейчас анимирована (рисуется каждый кадр поверх слоя)
    isActive(p, t) {
      return p.shake >= 0 || p.flash >= 0 || p.blockFlash >= 0 || p.idx === this.hintIdx || p.doomAt != null;
    },
    // Слой-кэш: перерисовать, если изменилось поле (версия) или набор анимированных плиток.
    // false — слой недоступен (нет canvas) — рисуем как обычно.
    layerVer: 0,
    useLayer(t) {
      if (!this.layer) {
        try { this.layer = document.createElement('canvas'); this.layerCtx = this.layer.getContext('2d'); } catch (e) { return false; }
        if (!this.layerCtx) return false;
      }
      const W = Math.round(this.w * this.dpr), H = Math.round(this.h * this.dpr);
      const L = this.layout;
      let key = this.layerVer + '|' + W + 'x' + H + '|' + this.hintIdx + '|' + L.cell + ',' + L.ox + ',' + L.oy;
      for (const p of this.pieces.values()) if (this.isActive(p, t)) key += ',' + p.idx;
      if (key === this.layerKey) return true;
      this.layerKey = key;
      if (this.layer.width !== W || this.layer.height !== H) { this.layer.width = W; this.layer.height = H; }
      const g = this.layerCtx;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, W, H);
      g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.drawPlate(g, 1);
      const lt = t - this.levelStart;
      for (const p of this.pieces.values()) if (!this.isActive(p, t)) this.drawStatic(g, p, t, lt);
      return true;
    },

    drawStatic(ctx, p, t, lt) {
      const cell = this.layout.cell;
      let [x, y] = this.cellCenter(p.c, p.r);
      const s = cell * 0.86;

      // влёт: плитка падает сверху с отскоком (упрощённо — только проявление)
      const a = clamp((lt - p.appear) / this.APPEAR, 0, 1);
      if (a <= 0) return;
      let scale = 1, alpha = Math.min(1, a * 2);
      if (a < 1 && !Motion.reduced) {
        y -= (1 - Ease.outCubic(a)) * cell * 0.9;
        scale = 0.55 + 0.45 * Math.max(0, Ease.outBack(a, 2.2));
      }

      // тряска при ошибке — дёргается в сторону препятствия
      let flashK = 0;
      if (p.shake >= 0) {
        const q = (t - p.shake) / 0.45;
        if (q < 1) {
          const off = Math.sin(q * Math.PI * 6) * (1 - q) * (1 - q) * cell * 0.16;
          x += DIRS[p.dir].dx * off;
          y += DIRS[p.dir].dy * off;
        } else p.shake = -1;
      }
      if (p.flash >= 0) {
        const q = (t - p.flash) / 0.6;
        if (q < 1) flashK = q < 0.15 ? q / 0.15 : 1 - (q - 0.15) / 0.85;
        else p.flash = -1;
      }

      // кольцо-подсказка
      if (p.idx === this.hintIdx && a >= 1) {
        const k = 0.5 + 0.5 * Math.sin(t * 5);
        ctx.save();
        ctx.globalAlpha = 0.5 + 0.45 * k;
        ctx.strokeStyle = COLORS.hint;
        ctx.lineWidth = Math.max(2, cell * 0.08);
        const hs = s * (1.1 + 0.07 * k);
        roundRectPath(ctx, x - hs / 2, y - hs / 2, hs, hs, hs * 0.3);
        ctx.stroke();
        ctx.restore();
        scale *= 1 + 0.05 * k;
      }

      this.drawTile(ctx, x, y, s, p.dir, scale, scale, alpha, flashK, true);

      // красная обводка у стрелки-препятствия
      if (p.blockFlash >= 0) {
        const q = (t - p.blockFlash) / 0.7;
        if (q < 1) {
          ctx.save();
          ctx.globalAlpha = (1 - q) * 0.95;
          ctx.strokeStyle = COLORS.error;
          ctx.lineWidth = Math.max(2, cell * 0.07);
          const bs = s * (1.06 + q * 0.14);
          roundRectPath(ctx, x - bs / 2, y - bs / 2, bs, bs, bs * 0.3);
          ctx.stroke();
          ctx.restore();
        } else p.blockFlash = -1;
      }
    },

    // Улёт: «поп» (сжатие → растяжение), полёт с ускорением и цветным шлейфом
    drawFlying(ctx, p, q, dt) {
      const cell = this.layout.cell;
      const [cx, cy] = this.cellCenter(p.c, p.r);
      const { dx, dy } = DIRS[p.dir];
      const s = cell * 0.86;
      const POP = 0.16;
      let along, perp, off;
      if (q < POP) {
        const k = Math.sin((q / POP) * Math.PI);
        along = 1 - 0.24 * k; perp = 1 + 0.18 * k; off = -k * cell * 0.07;
      } else {
        const u = (q - POP) / (1 - POP);
        off = Ease.inCubic(u) * p.fly.dist;
        along = 1 + Math.min(0.42, u * 1.1); perp = 1 - Math.min(0.16, u * 0.5);
      }
      const alpha = q > 0.8 ? 1 - (q - 0.8) / 0.2 : 1;
      const sx = dx !== 0 ? along : perp;
      const sy = dy !== 0 ? along : perp;
      const hx = cx + dx * off, hy = cy + dy * off;

      // шлейф: полоса цвета плитки, гаснет к хвосту
      if (off > cell * 0.15) {
        const len = Math.min(off, cell * 0.8 + off * 0.45);
        const tx = hx - dx * len, ty = hy - dy * len;
        const g = ctx.createLinearGradient(tx, ty, hx, hy);
        const [r, gg, b] = hexToRgb(COLORS.lights[p.dir]);
        g.addColorStop(0, 'rgba(' + r + ',' + gg + ',' + b + ',0)');
        g.addColorStop(1, 'rgba(' + r + ',' + gg + ',' + b + ',' + (0.7 * alpha).toFixed(3) + ')');
        ctx.save();
        ctx.strokeStyle = g;
        ctx.lineCap = 'round';
        ctx.lineWidth = s * 0.5;
        ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(hx, hy); ctx.stroke();
        ctx.restore();
        // искорки за плиткой
        if (dt > 0 && !Motion.reduced && Math.random() < 0.7) {
          Particles.add({
            x: hx - dx * s * 0.4 + (Math.random() - 0.5) * s * 0.4 * (dy !== 0 ? 1 : 0),
            y: hy - dy * s * 0.4 + (Math.random() - 0.5) * s * 0.4 * (dx !== 0 ? 1 : 0),
            vx: (Math.random() - 0.5) * cell, vy: (Math.random() - 0.5) * cell,
            life: 0.3, size: cell * 0.1, color: Math.random() < 0.5 ? '#FFFFFF' : COLORS.lights[p.dir],
            g: 0, drag: 2, shape: 'dot', rot: 0, vr: 0
          });
        }
      }
      this.drawTile(ctx, hx, hy, s, p.dir, sx, sy, alpha, 0, false);
    },

    // Эффекты бустеров: бомба — вспышка и ударная волна, молот — замах и удар
    drawOverlays(ctx, t) {
      const cell = this.layout.cell;
      for (let k = this.overlays.length - 1; k >= 0; k--) {
        const o = this.overlays[k];
        const q = (t - o.t0) / o.dur;
        if (q >= 1) { this.overlays.splice(k, 1); continue; }
        if (q < 0) continue;
        ctx.save();
        if (o.kind === 'bomb') {
          // вспышка
          const fr = cell * (0.6 + 2.2 * Ease.outCubic(q));
          const g = ctx.createRadialGradient(o.x, o.y, 0, o.x, o.y, fr);
          g.addColorStop(0, 'rgba(255,250,220,' + (0.9 * (1 - q)).toFixed(3) + ')');
          g.addColorStop(0.45, 'rgba(255,170,60,' + (0.6 * (1 - q)).toFixed(3) + ')');
          g.addColorStop(1, 'rgba(255,80,40,0)');
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(o.x, o.y, fr, 0, Math.PI * 2); ctx.fill();
          // ударная волна
          ctx.globalAlpha = 1 - q;
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = Math.max(2, cell * 0.12 * (1 - q));
          ctx.beginPath(); ctx.arc(o.x, o.y, cell * (0.4 + 2.6 * Ease.outCubic(q)), 0, Math.PI * 2); ctx.stroke();
        } else if (o.kind === 'hammer') {
          // замах (0–0.45) → удар (0.45) → отскок и исчезновение
          const hit = 0.45;
          const ang = q < hit ? lerp(-1.3, 0.05, Ease.inCubic(q / hit))
            : 0.05 + 0.14 * Math.sin(((q - hit) / (1 - hit)) * Math.PI * 2) * (1 - q);
          ctx.save();
          ctx.globalAlpha = q > 0.8 ? (1 - q) / 0.2 : 1;
          ctx.translate(o.x + cell * 0.55, o.y + cell * 0.55);
          ctx.rotate(ang);
          this.drawHammer(ctx, cell);
          ctx.restore();
          if (q >= hit) {   // кольцо удара
            const u = (q - hit) / (1 - hit);
            ctx.globalAlpha = 1 - u;
            ctx.strokeStyle = COLORS.hint;
            ctx.lineWidth = Math.max(2, cell * 0.09 * (1 - u));
            ctx.beginPath(); ctx.arc(o.x, o.y, cell * (0.3 + 0.9 * u), 0, Math.PI * 2); ctx.stroke();
          }
        }
        ctx.restore();
      }
    },
    // Молот: рукоять из точки вращения (0,0) вверх-влево, боёк на конце
    drawHammer(ctx, cell) {
      const L = cell * 1.05, w = cell * 0.14;
      ctx.fillStyle = '#B9733A';
      roundRectPath(ctx, -w / 2, -L, w, L, w / 2);
      ctx.fill();
      ctx.fillStyle = '#E8EDF7';
      roundRectPath(ctx, -cell * 0.42, -L - cell * 0.22, cell * 0.84, cell * 0.36, cell * 0.08);
      ctx.fill();
      ctx.fillStyle = '#9FA9BF';
      ctx.fillRect(-cell * 0.42, -L - cell * 0.02, cell * 0.84, cell * 0.12);
    },

    // Обучение: пальчик на свободной стрелке / подсветка занятой и подпись над полем
    drawTutorial(ctx, t) {
      const tu = this.tutorial;
      if (!tu || !this.appeared(t)) return;
      const cell = this.layout.cell;
      const s = cell * 0.86;
      const pulse = 0.5 + 0.5 * Math.sin(t * 5);
      if (tu.blocker >= 0 && this.pieces.has(tu.blocker)) {
        const [bx, by] = this.idxCenter(tu.blocker);
        ctx.save();
        ctx.globalAlpha = 0.55 + 0.4 * pulse;
        ctx.strokeStyle = COLORS.hint;
        ctx.setLineDash([cell * 0.12, cell * 0.09]);
        ctx.lineWidth = Math.max(2, cell * 0.06);
        const bs = s * 1.12;
        roundRectPath(ctx, bx - bs / 2, by - bs / 2, bs, bs, bs * 0.3);
        ctx.stroke();
        ctx.restore();
      }
      if (tu.idx >= 0 && this.pieces.has(tu.idx)) {
        const [x, y] = this.idxCenter(tu.idx);
        ctx.save();
        if (tu.step === 2) {   // занятая стрелка — красное кольцо
          ctx.globalAlpha = 0.6 + 0.4 * pulse;
          ctx.strokeStyle = COLORS.error;
          ctx.lineWidth = Math.max(2.5, cell * 0.08);
          const hs = s * (1.12 + 0.06 * pulse);
          roundRectPath(ctx, x - hs / 2, y - hs / 2, hs, hs, hs * 0.3);
          ctx.stroke();
        } else {               // пальчик: тянется к стрелке и «нажимает»
          const k = Motion.reduced ? 0 : Math.max(0, Math.sin(t * 4));
          // круги «нажатия» под пальцем
          if (!Motion.reduced) {
            const rq = (t * 1.3) % 1;
            ctx.globalAlpha = 0.7 * (1 - rq);
            ctx.strokeStyle = '#FFFFFF';
            ctx.lineWidth = Math.max(2, cell * 0.05);
            ctx.beginPath(); ctx.arc(x, y, s * (0.25 + 0.5 * rq), 0, Math.PI * 2); ctx.stroke();
            ctx.globalAlpha = 1;
          }
          ctx.translate(x + cell * 0.08, y + cell * 0.05 + cell * 0.22 * (1 - k));
          this.drawFinger(ctx, cell * 0.62);
        }
        ctx.restore();
      }
      if (tu.text) {
        // подпись — над полем, по центру
        const { ox, oy } = this.layout;
        const cx = ox + cell * this.board.cols / 2;
        const fs = clamp(Math.round(cell * 0.3), 15, 20);
        ctx.save();
        if (!this.font) this.font = getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif';
        ctx.font = '800 ' + fs + 'px ' + this.font;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const maxW = Math.min(this.w - 24, 360);
        const lines = this.wrap(ctx, tu.text, maxW - 28);
        const lh = fs * 1.25, bh = lines.length * lh + 16;
        const bw = Math.min(maxW, Math.max.apply(null, lines.map(l => ctx.measureText(l).width)) + 32);
        const by = Math.max(6, oy - cell * 0.3 - bh - 6);
        ctx.globalAlpha = 0.92;
        ctx.fillStyle = '#FFFDFA';
        roundRectPath(ctx, cx - bw / 2, by, bw, bh, 14);
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#3B2A86';
        lines.forEach((l, k) => ctx.fillText(l, cx, by + 8 + lh * (k + 0.5)));
        ctx.restore();
      }
    },
    // Пальчик: кончик указательного пальца в (0,0), кисть ниже (рисуется путями — эмодзи не везде есть)
    drawFinger(ctx, u) {
      ctx.shadowColor = 'rgba(10, 0, 40, 0.45)';
      ctx.shadowBlur = u * 0.18;
      ctx.shadowOffsetY = u * 0.06;
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = '#3B2A86';
      ctx.lineWidth = Math.max(1.5, u * 0.06);
      ctx.lineJoin = 'round';
      const fw = u * 0.26;
      ctx.beginPath();
      addRoundRect(ctx, -fw / 2, 0, fw, u * 0.75, fw / 2);                     // указательный
      addRoundRect(ctx, -fw / 2 - u * 0.02, u * 0.42, u * 0.68, u * 0.62, u * 0.18);   // кисть
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.stroke();
      ctx.beginPath();   // согнутые пальцы
      for (let k = 0; k < 3; k++) { const px = fw / 2 + u * 0.02 + k * u * 0.13; ctx.moveTo(px, u * 0.5); ctx.lineTo(px, u * 0.66); }
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(-fw / 2 + ctx.lineWidth / 2, u * 0.4, fw - ctx.lineWidth, u * 0.1);   // шов пальца и кисти
    },
    wrap(ctx, text, maxW) {
      const words = String(text).split(' ');
      const out = [];
      let line = '';
      for (const w of words) {
        const tryL = line ? line + ' ' + w : w;
        if (line && ctx.measureText(tryL).width > maxW) { out.push(line); line = w; } else line = tryL;
      }
      if (line) out.push(line);
      return out;
    },

    // Плитка — готовый спрайт (рисуется один раз на размер и цвет): объём, фаска, блик, тень.
    // Подпись сохранена (её использует и промо): flashK — красная вспышка ошибки,
    // withShadow — с мягкой тенью под плиткой.
    drawTile(ctx, x, y, s, dir, sx, sy, alpha, flashK, withShadow) {
      if (alpha <= 0 || sx <= 0 || sy <= 0) return;
      let k = this.dpr;
      if (ctx !== this.ctx && ctx.getTransform) { const m = ctx.getTransform(); k = Math.hypot(m.a, m.b) || 1; }
      const px = Math.max(8, Math.round(s * k));
      const spr = this.sprite(dir, px, !!withShadow);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(x, y);
      ctx.scale(sx, sy);
      const u = s / px;
      ctx.drawImage(spr.c, -spr.cx * u, -spr.cx * u, spr.size * u, spr.size * u);
      if (flashK > 0) {
        ctx.globalAlpha = alpha * flashK * 0.7;
        ctx.fillStyle = COLORS.error;
        roundRectPath(ctx, -s / 2, -s / 2, s, s, s * 0.24);
        ctx.fill();
      }
      ctx.restore();
    },

    sprite(dir, px, shadow) {
      const key = dir + '|' + px + '|' + (shadow ? 1 : 0);
      let spr = this.sprites.get(key);
      if (spr) return spr;
      if (this.sprites.size > 64) this.sprites.clear();   // смена размеров (resize) — старые не копим
      const pad = Math.ceil(px * 0.22);
      const size = px + pad * 2;
      const c = document.createElement('canvas');
      c.width = c.height = size;
      const g = c.getContext('2d');
      g.translate(size / 2, size / 2);
      const h = px / 2, r = px * 0.24;
      const base = COLORS.tiles[dir], shade = COLORS.shadows[dir], light = COLORS.lights[dir];
      if (shadow) {   // мягкая тень под плиткой
        g.save();
        g.shadowColor = 'rgba(8, 2, 40, 0.5)';
        g.shadowBlur = px * 0.12;
        g.shadowOffsetY = px * 0.1;
        g.fillStyle = shade;
        roundRectPath(g, -h, -h + px * 0.07, px, px, r);
        g.fill();
        g.restore();
      }
      // торец (объём снизу)
      g.fillStyle = shade;
      roundRectPath(g, -h, -h + px * 0.08, px, px, r);
      g.fill();
      // тело: светлый верх → основной → темнее книзу
      const body = g.createLinearGradient(0, -h, 0, h);
      body.addColorStop(0, light);
      body.addColorStop(0.45, base);
      body.addColorStop(1, mixColor(base, shade, 0.45));
      g.fillStyle = body;
      roundRectPath(g, -h, -h, px, px, r);
      g.fill();
      // фаска: светлый кант сверху
      const rim = g.createLinearGradient(0, -h, 0, 0);
      rim.addColorStop(0, 'rgba(255,255,255,0.7)');
      rim.addColorStop(1, 'rgba(255,255,255,0)');
      g.strokeStyle = rim;
      g.lineWidth = Math.max(1, px * 0.045);
      roundRectPath(g, -h + px * 0.03, -h + px * 0.03, px * 0.94, px * 0.94, r * 0.9);
      g.stroke();
      // блик сверху
      const gl = g.createLinearGradient(0, -h + px * 0.06, 0, -h + px * 0.44);
      gl.addColorStop(0, 'rgba(255,255,255,0.62)');
      gl.addColorStop(1, 'rgba(255,255,255,0.04)');
      g.fillStyle = gl;
      roundRectPath(g, -h + px * 0.11, -h + px * 0.07, px * 0.78, px * 0.36, r * 0.75);
      g.fill();
      // искорка в углу
      g.fillStyle = 'rgba(255,255,255,0.85)';
      g.beginPath(); g.arc(-h + px * 0.2, -h + px * 0.18, px * 0.04, 0, Math.PI * 2); g.fill();
      // стрелка с лёгкой тенью
      g.save();
      g.rotate(DIRS[dir].angle);
      g.shadowColor = 'rgba(0, 0, 0, 0.28)';
      g.shadowBlur = px * 0.04;
      g.shadowOffsetY = px * 0.025;
      g.strokeStyle = '#FFFFFF';
      g.lineWidth = Math.max(2, px * 0.12);
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.beginPath();
      g.moveTo(0, px * 0.24);
      g.lineTo(0, -px * 0.22);
      g.moveTo(-px * 0.17, -px * 0.05);
      g.lineTo(0, -px * 0.23);
      g.lineTo(px * 0.17, -px * 0.05);
      g.stroke();
      g.restore();
      spr = { c, size, cx: size / 2 };
      this.sprites.set(key, spr);
      return spr;
    }
  };

  // ============================================================
  // UI (DOM-оверлеи)
  // ============================================================
  const HEART_SVG = '<svg viewBox="0 0 24 24" class="heart"><path fill="currentColor" d="M12 21s-7.4-4.5-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.1 0 3.6 1.1 5.3 3.1 1.7-2 3.2-3.1 5.3-3.1 3.7 0 5.8 3.9 4.3 7.3C19.4 16.5 12 21 12 21z"/></svg>';

  const UI = {
    els: {},
    toastTimer: 0,
    countUp: null,

    init(game) {
      const $ = id => document.getElementById(id);
      this.els = {
        hud: $('hud'), home: $('homeBtn'), level: $('levelLabel'), lives: $('lives'),
        boosters: $('boosters'), selectBar: $('selectBar'), selectText: $('selectText'), selectCancel: $('selectCancel'),
        hintBtn: $('hintBtn'), muteBtn: $('muteBtn'), menuMuteBtn: $('menuMuteBtn'),
        musicBtn: $('musicBtn'), menuMusicBtn: $('menuMusicBtn'),
        tip: $('tip'), menu: $('menu'), menuBest: $('menuBest'),
        playBtn: $('playBtn'), playText: $('playText'), playSub: $('playSub'),
        win: $('win'), winTitle: $('winTitle'), winText: $('winText'), nextBtn: $('nextBtn'),
        lose: $('lose'), score: $('runScore'), bestLine: $('bestLine'),
        continueBtn: $('continueBtn'), resumeBtn: $('resumeBtn'), restartBtn: $('restartBtn'), menuLink: $('menuLink'),
        ad: $('ad'), adText: $('adText'), adClose: $('adClose'), toast: $('toast'),
        lbBtn: $('lbBtn'), loseLbBtn: $('loseLbBtn'), placeLine: $('placeLine'),
        leaders: $('leaders'), lbHead: $('lbHead'), lbList: $('lbList'), lbStatus: $('lbStatus'),
        lbFoot: $('lbFoot'), lbBackBtn: $('lbBackBtn'), winGoal: $('winGoal'),
        pause: $('pauseOverlay'), crown: $('crown'), was: $('wasLine'), confetti: $('confetti'),
        daily: $('daily'), dailyDays: $('dailyDays'), giftBox: $('giftBox'), dailyItems: $('dailyItems'), dailyBtn: $('dailyBtn')
      };
      // одно сердце + счётчик «×N»
      this.els.lives.innerHTML = '<span class="heart-wrap">' + HEART_SVG + '</span><span class="lives-count"></span>';
      this.els.heartWrap = this.els.lives.querySelector('.heart-wrap');
      this.els.heart = this.els.lives.querySelector('.heart');
      this.els.livesCount = this.els.lives.querySelector('.lives-count');
      this.lastLives = -1;
      this.els.ad.addEventListener('click', () => { if (this.adCloseFn) this.adCloseFn(); });

      const bind = (el, fn) => el.addEventListener('click', e => {
        e.preventDefault();
        el.blur();   // чтобы пробел/Enter не повторяли действие
        if (AdsManager.busy) return;   // во время рекламы ввод заблокирован
        AudioManager.unlock();
        AudioManager.click();
        fn();
      });
      bind(this.els.playBtn, () => game.play());
      bind(this.els.nextBtn, () => game.next());
      bind(this.els.continueBtn, () => game.continueForAd());
      bind(this.els.resumeBtn, () => game.resumeRun());
      bind(this.els.restartBtn, () => game.restart());
      bind(this.els.menuLink, () => game.toMenu());
      this.els.boost = {};
      BOOSTERS.forEach(t => {
        const b = this.els.boosters.querySelector('[data-type="' + t + '"]');
        this.els.boost[t] = b;
        bind(b, () => game.booster(t));
      });
      bind(this.els.selectCancel, () => game.cancelSelect());
      bind(this.els.dailyBtn, () => game.dailyButton());
      bind(this.els.home, () => game.goHome());
      bind(this.els.muteBtn, () => game.toggleMute());
      bind(this.els.menuMuteBtn, () => game.toggleMute());
      bind(this.els.musicBtn, () => game.toggleMusic());
      bind(this.els.menuMusicBtn, () => game.toggleMusic());
      bind(this.els.lbBtn, () => game.openLeaders());
      bind(this.els.loseLbBtn, () => game.openLeaders());
      bind(this.els.lbBackBtn, () => game.closeLeaders());
      // оверлей паузы — по pointerdown: оверлей исчезает сразу, тап не доходит до поля
      // (без preventDefault: он погасил бы mousedown, а с ним возврат фокуса в iframe)
      this.els.pause.addEventListener('pointerdown', () => {
        if (AdsManager.busy) return;
        AudioManager.unlock();
        game.resumeFromPause();
      });
    },

    hideScreens() {
      [this.els.menu, this.els.win, this.els.lose, this.els.leaders, this.els.daily].forEach(el => el.classList.add('hidden'));
      this.lbBack = null;
    },

    // Кнопки таблицы лидеров (меню, «Игра окончена») — только если она доступна
    setLeadersAvailable(on) {
      this.els.lbBtn.classList.toggle('hidden', !on);
      this.els.loseLbBtn.classList.toggle('hidden', !on);
    },

    // Экран таблицы поверх back (меню или «Игра окончена»); «Назад» возвращает тот же экран как был
    lbBack: null,
    showLeaders(back) {
      this.hideScreens();
      this.lbBack = back;
      this.setLeadersStatus('lbLoading');
      this.els.leaders.classList.remove('hidden');
    },
    leadersOpen() { return !this.els.leaders.classList.contains('hidden'); },
    hideLeaders() {
      const back = this.lbBack;
      this.els.leaders.classList.add('hidden');
      this.lbBack = null;
      if (back) back.classList.remove('hidden');
    },
    // Загрузка / ошибка / пусто: список и низ скрыты, строка состояния
    setLeadersStatus(key) {
      this.els.lbHead.classList.add('hidden');
      this.els.lbList.textContent = '';
      this.els.lbFoot.classList.add('hidden');
      this.els.lbStatus.textContent = Lang.t(key);
      this.els.lbStatus.className = 'lb-status' + (key === 'lbError' ? ' lb-error' : '');
      this.els.lbStatus.classList.remove('hidden');
    },
    // Топ-10; своя строка подсвечена и подписана «Ты». Игрок в ответе, но вне топа — его строка
    // отдельно внизу; нет в ответе — внизу «Твой рекорд: N».
    renderLeaders(data, best) {
      const top = data.rows.slice(0, Leaderboard.TOP);
      if (!top.length) { this.setLeadersStatus('lbEmpty'); this.showLeadersFoot(data, best, false); return; }
      this.els.lbStatus.classList.add('hidden');
      this.els.lbHead.classList.remove('hidden');
      const list = this.els.lbList;
      list.textContent = '';
      top.forEach(r => list.appendChild(this.leaderRow(r)));
      this.showLeadersFoot(data, best, top.indexOf(data.mine) >= 0);
    },
    showLeadersFoot(data, best, mineInTop) {
      const foot = this.els.lbFoot;
      foot.textContent = '';
      foot.classList.toggle('lb-foot-row', !!data.mine && !mineInTop);
      if (mineInTop) { foot.classList.add('hidden'); return; }
      if (data.mine) foot.appendChild(this.leaderRow(data.mine));
      else foot.textContent = Lang.t('yourBest', { n: best });
      foot.classList.remove('hidden');
    },
    leaderRow(r) {
      const row = document.createElement('div');
      row.className = 'lb-row' + (r.me ? ' lb-me' : '') + (r.rank <= 3 ? ' lb-top' + r.rank : '');
      const cell = (cls, text) => {
        const el = document.createElement('span');
        el.className = cls;
        el.textContent = text;
        row.appendChild(el);
        return el;
      };
      cell('lb-rank', r.rank <= 3 ? ['🥇', '🥈', '🥉'][r.rank - 1] : String(r.rank));
      const name = cell('lb-name', '');
      const txt = document.createElement('span');
      txt.className = 'lb-name-text';
      txt.textContent = Leaderboard.displayName(r);   // имя от сервера — только как текст
      name.appendChild(txt);
      if (r.me) {
        const you = document.createElement('span');
        you.className = 'lb-you';
        you.textContent = Lang.t('you');
        name.appendChild(you);
      }
      cell('lb-score', String(r.score));
      return row;
    },
    // «Игра окончена»: «Твоё место: N» — когда известно
    setPlace(rank) {
      const el = this.els.placeLine;
      el.textContent = rank ? Lang.t('yourPlace', { n: rank }) : '';
      el.classList.toggle('hidden', !rank);
    },

    showMenu() {
      this.hideScreens();
      this.els.hud.classList.add('hidden');
      this.els.boosters.classList.add('hidden');
      this.els.tip.classList.add('hidden');
      this.els.menuBest.textContent = Lang.t('best', { n: SaveManager.data.best });
      // идёт забег — «Продолжить забег» + «Уровень N», иначе «Играть»
      const run = Run.cur;
      this.els.playText.textContent = Lang.t(run ? 'continueRun' : 'play');
      this.els.playSub.textContent = run ? Lang.t('level', { n: run.level }) : '';
      this.els.playSub.classList.toggle('hidden', !run);
      this.els.playBtn.classList.toggle('btn-run', !!run);
      this.els.menu.classList.remove('hidden');
    },

    showGame(level) {
      this.hideScreens();
      this.els.hud.classList.remove('hidden');
      this.els.boosters.classList.remove('hidden');
      // текст-подсказка — на первых уровнях, пока игрок новичок (рекорд маленький)
      this.els.tip.classList.toggle('hidden', level > CONFIG.TIP_UNTIL_LEVEL || SaveManager.data.best > CONFIG.TIP_UNTIL_LEVEL);
      this.els.level.textContent = Lang.t('level', { n: level });
    },

    // lives — сколько сердец сейчас; animate — анимировать потерю/получение.
    // Одно сердце и «×N»: на последней жизни сердце бьётся, при потере — трескается и рассыпается.
    updateLives(lives, animate) {
      const heart = this.els.heart, cnt = this.els.livesCount;
      const prev = this.lastLives;
      this.lastLives = lives;
      cnt.textContent = '\u00d7' + lives;
      heart.classList.toggle('lost', lives <= 0);
      heart.classList.remove('crack', 'gain', 'beat');
      if (animate && prev >= 0 && lives !== prev) {
        void heart.getBoundingClientRect();
        cnt.classList.remove('bump'); void cnt.getBoundingClientRect(); cnt.classList.add('bump');
        if (lives < prev) { heart.classList.add('crack'); this.shatterHeart(); } else heart.classList.add('gain');
      }
      // на последней жизни — сердцебиение (после анимации потери)
      if (lives === 1) {
        if (heart.classList.contains('crack') || heart.classList.contains('gain')) {
          clearTimeout(this.beatTimer);
          this.beatTimer = setTimeout(() => { if (this.lastLives === 1) { heart.classList.remove('crack', 'gain'); heart.classList.add('beat'); } }, 650);
        } else heart.classList.add('beat');
      }
    },
    // половинки сердца и осколки разлетаются (DOM на 0,9 с)
    shatterHeart() {
      const wrap = this.els.heartWrap;
      const bits = [];
      ['l', 'r'].forEach(side => {
        const el = document.createElement('span');
        el.className = 'heart-shard ' + side;
        el.innerHTML = HEART_SVG;
        bits.push(el);
      });
      for (let k = 0; k < 5; k++) {
        const el = document.createElement('i');
        el.className = 'heart-chip';
        el.style.setProperty('--dx', Math.round((Math.random() - 0.5) * 44) + 'px');
        el.style.setProperty('--dy', Math.round(10 + Math.random() * 30) + 'px');
        bits.push(el);
      }
      bits.forEach(el => wrap.appendChild(el));
      setTimeout(() => bits.forEach(el => el.remove()), 900);
    },

    // Ежедневный подарок: полоса 7 дней (сегодня — day), коробка покачивается, «Открыть»
    boosterIcon(t) {
      const src = this.els.boost[t] && this.els.boost[t].querySelector('svg');
      return src ? src.outerHTML : '';
    },
    CHEST_SVG: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10a6 4 0 0 1 18 0v2H3z" fill="#C9874A"/><rect x="3" y="11" width="18" height="10" rx="2" fill="#A8652E"/>' +
      '<rect x="3" y="11" width="18" height="2.4" fill="#FFD54A"/><rect x="10.3" y="10" width="3.4" height="5" rx="1" fill="#FFD54A"/></svg>',
    showDaily(day) {
      const box = this.els.dailyDays;
      box.textContent = '';
      for (let d = 1; d <= 7; d++) {
        const r = Daily.REWARDS[d], keys = Object.keys(r);
        const el = document.createElement('div');
        el.className = 'dday' + (d < day ? ' done' : '') + (d === day ? ' today' : '');
        el.innerHTML = '<span class="dn"></span>' + (d === 7 ? this.CHEST_SVG : this.boosterIcon(keys[0])) +
          (d < 7 && r[keys[0]] > 1 ? '<span class="dx">\u00d7' + r[keys[0]] + '</span>' : '');
        el.querySelector('.dn').textContent = String(d);
        el.setAttribute('aria-label', Lang.t('dailyDay', { n: d }));
        box.appendChild(el);
      }
      this.els.giftBox.classList.remove('open');
      this.els.giftBox.parentNode.classList.remove('opened');
      this.els.dailyItems.textContent = '';
      this.els.dailyBtn.textContent = Lang.t('dailyOpen');
      this.els.daily.classList.remove('hidden');
    },
    // Открыли: крышка улетает, лучи, награды выскакивают по очереди; кнопка — «Забрать»
    dailyOpened(reward) {
      this.els.giftBox.classList.add('open');
      this.els.giftBox.parentNode.classList.add('opened');
      let k = 0;
      for (const t in reward) {
        const el = document.createElement('div');
        el.className = 'daily-item';
        el.style.animationDelay = (0.35 + k++ * 0.12).toFixed(2) + 's';
        el.innerHTML = this.boosterIcon(t) + '<span></span>';
        el.querySelector('span').textContent = '\u00d7' + reward[t];
        this.els.dailyItems.appendChild(el);
      }
      this.els.dailyBtn.textContent = Lang.t('dailyClaim');
    },
    dailyOpen() { return !this.els.daily.classList.contains('hidden'); },
    hideDaily() { this.els.daily.classList.add('hidden'); },

    // Пауза площадки (не реклама): затемнение поля «⏸ Пауза»
    setPauseOverlay(on) {
      const el = this.els.pause;
      if (!el || on === !el.classList.contains('hidden')) return;
      el.classList.toggle('hidden', !on);
      Debug.log('pause overlay ' + (on ? 'on' : 'off'));
    },

    // «Игра окончена»: счёт забега, рекорд (или «Новый рекорд!»),
    // «Продолжить (+1 ❤)» за рекламу — пока не исчерпан лимит на забег
    // Новый рекорд: корона, число набегает от старого рекорда (prevBest) к новому, конфетти,
    // плашка «Новый рекорд!» и «Было: N». Без рекорда — спокойный экран.
    showGameOver(score, best, newBest, canContinue, prevBest) {
      this.hideScreens();
      const b = this.els.bestLine;
      b.textContent = newBest ? Lang.t('newBest') : Lang.t('best', { n: best });
      b.classList.toggle('new-best', newBest);
      this.els.crown.classList.toggle('hidden', !newBest);
      this.els.was.classList.toggle('hidden', !newBest);
      this.els.was.textContent = newBest ? Lang.t('wasBest', { n: prevBest }) : '';
      this.els.confetti.textContent = '';
      this.countUp = null;
      if (newBest && !Motion.reduced) {
        this.els.score.textContent = String(prevBest);
        this.countUp = { from: prevBest, to: score, t0: -1 };
        this.confetti();
      } else this.els.score.textContent = String(score);
      this.els.continueBtn.classList.toggle('hidden', !canContinue);
      this.els.resumeBtn.classList.add('hidden');
      this.setPlace(0);
      this.setLoseBusy(false);
      this.els.toast.classList.remove('show');   // «Последняя жизнь…» здесь уже не к месту
      this.els.lose.classList.remove('hidden');
    },
    // Кадр (Game.frame, игровые часы): счёт набегает после падения короны
    tick(t) {
      const c = this.countUp;
      if (!c) return;
      if (c.t0 < 0) c.t0 = t + 0.45;
      const q = clamp((t - c.t0) / 1.1, 0, 1);
      const v = Math.round(lerp(c.from, c.to, Ease.outCubic(q)));
      if (this.els.score.textContent !== String(v)) this.els.score.textContent = String(v);
      if (q >= 1) this.countUp = null;
    },
    confetti() {
      const box = this.els.confetti;
      const colors = COLORS.tiles.concat(['#FFD54A', '#FF4D6D', '#FFFFFF']);
      for (let k = 0; k < 42; k++) {
        const el = document.createElement('i');
        el.style.left = (Math.random() * 100).toFixed(1) + '%';
        el.style.background = colors[k % colors.length];
        el.style.setProperty('--x', Math.round((Math.random() - 0.5) * 160) + 'px');
        el.style.setProperty('--r', Math.round((Math.random() - 0.5) * 1440) + 'deg');
        el.style.setProperty('--d', (1.8 + Math.random() * 1.6).toFixed(2) + 's');
        el.style.setProperty('--w', (0.35 + Math.random() * 0.9).toFixed(2) + 's');
        box.appendChild(el);
      }
    },

    // Панель бустеров: v[t] = { n: запас, on: активна, ad: за рекламу (запаса нет), free: без числа, active: выбор клетки }
    updateBoosters(v) {
      BOOSTERS.forEach(t => {
        const b = this.els.boost[t], x = v[t];
        b.disabled = !x.on;
        b.classList.toggle('active', !!x.active);
        const cnt = b.querySelector('.boost-count'), ad = b.querySelector('.ad-badge');
        const showN = !x.ad && !x.free;
        if (showN && cnt.textContent !== String(x.n) && cnt.textContent !== '') { b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); }
        cnt.textContent = showN ? String(x.n) : '';
        cnt.classList.toggle('hidden', !showN);
        ad.classList.toggle('hidden', !x.ad);
      });
    },
    setSelect(key) {
      this.els.selectBar.classList.toggle('hidden', !key);
      document.getElementById('app').classList.toggle('selecting', !!key);
      if (key) this.els.selectText.textContent = Lang.t(key);
    },

    // Пока идёт реклама за «Продолжить» — кнопки экрана «Игра окончена» неактивны (без двойного старта)
    setLoseBusy(on) {
      [this.els.continueBtn, this.els.resumeBtn, this.els.restartBtn, this.els.menuLink, this.els.loseLbBtn].forEach(b => { b.disabled = on; });
    },
    // Награда получена, реклама закрыта: вместо «Продолжить (+1 ❤) AD» — «Продолжить»
    showContinueReady() {
      this.els.continueBtn.classList.add('hidden');
      this.els.resumeBtn.classList.remove('hidden');
      this.setLoseBusy(false);
    },

    setMuted(m) {
      this.els.muteBtn.classList.toggle('muted', m);
      this.els.menuMuteBtn.classList.toggle('muted', m);
    },

    setMusicMuted(m) {
      this.els.musicBtn.classList.toggle('muted', m);
      this.els.menuMusicBtn.classList.toggle('muted', m);
    },

    // Быстрый экран победы: «Уровень N пройден» + короткая похвала
    showWin(level, praiseIdx, goal) {
      this.hideScreens();
      this.els.winTitle.textContent = Lang.t('levelDone', { n: level });
      this.els.winText.textContent = Lang.t('praise' + (1 + praiseIdx % 4));
      this.setWinGoal(goal);
      this.els.nextBtn.disabled = AdsManager.busy;   // экран — только после рекламы; на всякий случай
      this.els.win.classList.remove('hidden');
    },

    // «Обогнал» / «Следующий» / «Первое место» (Leaderboard.progressLine) — одна строка под
    // кнопкой «Дальше» (абсолютно, карточку не растит); имя — отдельным span с многоточием
    setWinGoal(goal) {
      const el = this.els.winGoal;
      el.textContent = '';
      el.classList.toggle('hidden', !goal);
      if (!goal) return;
      const parts = Lang.t(goal.key, { n: goal.n, k: goal.k }).split('{name}');
      parts.forEach((t, i) => {
        if (i > 0) {
          const name = document.createElement('span');
          name.className = 'goal-name';
          name.textContent = goal.name;   // имя от сервера — только как текст
          el.appendChild(name);
        }
        if (t) {
          const span = document.createElement('span');
          span.className = 'goal-text';
          span.textContent = t;
          el.appendChild(span);
        }
      });
    },

    // onClose — для заглушки rewarded: тап по оверлею = закрыть без награды
    showAd(text, onClose) {
      this.els.adText.textContent = text;
      this.adCloseFn = onClose || null;
      this.els.adClose.classList.toggle('hidden', !onClose);
      this.els.ad.classList.remove('hidden');
    },
    hideAd() { this.adCloseFn = null; this.els.ad.classList.add('hidden'); },
    isAdOverlay(el) { return !!this.els.ad && this.els.ad.contains(el); },

    toast(text) {
      const el = this.els.toast;
      el.textContent = text;
      el.classList.add('show');
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
    }
  };

  // ============================================================
  // Debug — скрытая отладочная панель для живой площадки (адрес игры в iframe не поменять).
  // Открывается CONFIG.DEBUG_TAPS быстрыми тапами по «Уровень N» в HUD. В реальном времени:
  // причины паузы, блокировка ввода, реклама, площадка, фокус, видимость, кадры отрисовки;
  // ниже — последние события, новые сверху. Подписи — обозначения из кода (не переводятся),
  // кнопки — через i18n. Касания по панели и по «Уровень N» не снимают «залипшую» паузу
  // (Game.recover) — чтобы её можно было снять на скриншот.
  // ============================================================
  const Debug = {
    events: [],        // { t: performance.now(), msg } — до 200 последних
    dirty: false,
    el: null, stateEl: null, logEl: null, noteEl: null, textEl: null, copyBtn: null,
    timer: 0, taps: [], fps: 0, fpsFrames: 0, fpsAt: 0,

    log(msg) {
      this.events.push({ t: performance.now(), msg: String(msg) });
      if (this.events.length > 200) this.events.shift();
      this.dirty = true;
    },

    init() {
      if (UI.els.level) UI.els.level.addEventListener('pointerdown', () => this.onLabelTap());
    },

    onLabelTap() {
      const now = performance.now();
      this.taps = this.taps.filter(x => now - x < 2000);
      this.taps.push(now);
      if (this.taps.length >= CONFIG.DEBUG_TAPS) { this.taps = []; this.toggle(); }
    },

    inPanel(el) { return !!el && !!this.el && this.el.contains(el); },
    owns(el) { return this.inPanel(el) || (!!el && !!UI.els.level && UI.els.level.contains(el)); },
    isOpen() { return !!this.el && !this.el.classList.contains('hidden'); },
    toggle() { if (this.isOpen()) this.close(); else this.open(); },

    open() {
      if (!this.el) this.build();
      this.el.classList.remove('hidden');
      this.log('debug open');
      this.dirty = true;
      this.render();
      clearInterval(this.timer);
      this.timer = setInterval(() => this.render(), 250);   // не rAF: панель должна жить, даже если встала отрисовка
    },

    close() {
      if (!this.el) return;
      this.el.classList.add('hidden');
      clearInterval(this.timer);
      if (this.textEl) { this.textEl.remove(); this.textEl = null; }
      this.noteEl.textContent = '';
    },

    build() {
      const el = document.createElement('div');
      el.className = 'debug-panel hidden';
      el.innerHTML = '<div class="debug-head"><b>DEBUG</b>' +
        '<button type="button" class="debug-btn" data-act="copy"></button>' +
        '<button type="button" class="debug-btn" data-act="close">\u00d7</button></div>' +
        '<div class="debug-note"></div><pre class="debug-state"></pre><pre class="debug-log"></pre>';
      const btns = el.querySelectorAll('.debug-btn');
      this.copyBtn = btns[0];
      this.copyBtn.textContent = Lang.t('debugCopy');
      btns[1].setAttribute('aria-label', Lang.t('debugClose'));
      this.copyBtn.addEventListener('click', () => this.copy());
      btns[1].addEventListener('click', () => this.close());
      this.noteEl = el.querySelector('.debug-note');
      this.stateEl = el.querySelector('.debug-state');
      this.logEl = el.querySelector('.debug-log');
      document.body.appendChild(el);
      this.el = el;
    },

    describe(el) {
      if (!el || !el.tagName) return el === global ? 'window' : '-';
      if (el.id) return '#' + el.id;
      const c = typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/)[0] : '';
      return el.tagName.toLowerCase() + c;
    },

    fmt(e) { return (e.t / 1000).toFixed(3).padStart(8) + '  ' + e.msg; },

    state() {
      const G = Game, A = AdsManager, now = performance.now(), t = nowSec();
      const yn = x => (x ? 'yes' : 'no');
      const sec = x => (x / 1000).toFixed(1) + 's';
      const st = A.bridgeStates(), cur = A.cur, bn = A.bannerInfo();
      let input = 'FREE';
      if (G.state !== 'playing') input = 'blocked: state=' + G.state;
      else if (A.busy) input = 'blocked: ad busy';
      else if (G.isPaused()) input = 'blocked: paused';
      else if (t < G.inputLockUntil) input = 'blocked: lock ' + (G.inputLockUntil - t).toFixed(2) + 's';
      let stage = '-';
      if (Renderer.canvas) {
        const r = Renderer.canvas.parentElement.getBoundingClientRect();
        stage = Math.round(r.width) + 'x' + Math.round(r.height);
      }
      return [
        'platform=' + Platform.id() + ' bridge=' + yn(Platform.ready) + ' ads=' + A.mode + ' lang=' + Lang.code,
        'state=' + G.state + ' gameplay=' + (Platform.gameplayOn ? 'on' : 'off') + ' level=' + G.level + ' lives=' + Lives.count() + ' continues=' + (Run.cur ? Run.cur.continues : '-'),
        'PAUSES=[' + [...G.pauses].join(',') + '] clock=' + (Clock.pausedAt !== null ? 'STOPPED' : 'running') +
          ' audio=[' + [...AudioManager.pauses].join(',') + '] ctx=' + (AudioManager.ctx ? AudioManager.ctx.state : '-'),
        'INPUT: ' + input,
        'AD: busy=' + yn(A.busy) +
          (cur ? ' ' + cur.kind + ':' + (cur.placement || '') + ' for ' + sec(now - cur.startedAt) +
            ' opened=' + yn(cur.opened) + ' rewarded=' + yn(cur.rewarded) : '') +
          ' | bridge int=' + (st ? st.interstitial : '-') + ' rew=' + (st ? st.rewarded : '-') +
          ' | last end ' + (A.endedAt > 0 ? sec(now - A.endedAt) + ' ago' : '-'),
        'BANNER: ' + (bn ? 'supported=' + bn.supported + ' state=' + bn.state : '-'),
        'LB: available=' + yn(Leaderboard.available()) + ' player=' + (Platform.playerId() || '-') +
          ' best=' + SaveManager.data.best + ' sent=' + SaveManager.lbSentFor(Platform.playerId()),
        'BRIDGE: paused=' + Platform.isPaused() + ' audio=' + Platform.isAudioEnabled() +
          ' | mirror vis=' + G.pageVis + ' stalePause=' + yn(G.platformStale) + ' adClosedByUser=' + yn(A.userClosed),
        'FOCUS=' + document.hasFocus() + ' visibility=' + document.visibilityState + ' active=' + this.describe(document.activeElement),
        'FRAMES raf=' + G.rafFrames + ' (' + this.fps + '/s) all=' + G.frames + ' last ' + Math.round(now - G.lastFrameAt) + 'ms ago',
        'canvas=' + Math.round(Renderer.w) + 'x' + Math.round(Renderer.h) + '@' + Renderer.dpr + ' stage=' + stage +
          ' arrows=' + (G.board ? G.board.remaining : '-') + ' appeared=' + yn(Renderer.appeared(t))
      ].join('\n');
    },

    render() {
      if (!this.isOpen()) return;
      const now = performance.now();
      if (now - this.fpsAt >= 1000) {
        this.fps = Math.round((Game.rafFrames - this.fpsFrames) * 1000 / Math.max(1, now - this.fpsAt));
        this.fpsFrames = Game.rafFrames;
        this.fpsAt = now;
      }
      this.stateEl.textContent = this.state();
      if (this.dirty) {
        this.dirty = false;
        this.logEl.textContent = this.events.slice(-CONFIG.DEBUG_SHOW_EVENTS).reverse().map(e => this.fmt(e)).join('\n');
      }
    },

    dump() {
      return 'Arrow Logic debug ' + new Date().toISOString() + ' t=' + (performance.now() / 1000).toFixed(3) + '\n' +
        navigator.userAgent + '\n' + location.host + location.pathname + '\n\n' +
        this.state() + '\n\n' + this.events.map(e => this.fmt(e)).join('\n');
    },

    // «Скопировать лог»: сначала execCommand — синхронно, пока действует нажатие (в iframe
    // без clipboard-write navigator.clipboard обычно запрещён), затем navigator.clipboard,
    // иначе — текст в поле, чтобы выделить и скопировать вручную.
    copy() {
      const text = this.dump();
      const ok = () => { this.noteEl.textContent = Lang.t('debugCopied'); };
      let done = false;
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.className = 'debug-copy';
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, text.length);
        done = !!(document.execCommand && document.execCommand('copy'));
        ta.remove();
      } catch (e) { done = false; }
      if (done) { ok(); return; }
      const manual = () => this.showText(text);
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, manual);
        else manual();
      } catch (e) { manual(); }
    },

    showText(text) {
      if (!this.textEl) {
        this.textEl = document.createElement('textarea');
        this.textEl.className = 'debug-text';
        this.textEl.readOnly = true;
        this.el.appendChild(this.textEl);
      }
      this.textEl.value = text;
      this.noteEl.textContent = Lang.t('debugCopyManual');
      try { this.textEl.focus(); this.textEl.select(); } catch (e) { /* ignore */ }
    }
  };

  // ============================================================
  // Game — оркестратор
  // ============================================================
  const Game = {
    state: 'menu',   // menu | playing | cleared (анимация победы + интерстишл) | won (экран «Дальше») | lost (анимация проигрыша) | failed (экран)
    level: 1,
    board: null,
    pending: null,     // игровая задержка { at, fn } по игровым часам — на паузе не идёт
    pauses: new Set(), // причины паузы: platform, hidden, blur, ad
    inputLockUntil: 0, // nowSec(): до этого момента тапы по полю игнорируются
    root: null,        // #app — касания внутри него считаются касаниями игры
    ready: false,      // первый кадр отрисован
    pageVis: 'visible',    // зеркало видимости страницы в Bridge (blur → hidden, focus → visible)
    platformStale: false,  // касание игрока показало, что «пауза площадки» залипла — не верим ей до нового события

    // Старт: сначала Bridge (если упал — играем без него), потом сохранения и язык
    async init() {
      this.root = document.getElementById('app');
      // фокус и видимость — ДО bridge.initialize(): наши обработчики срабатывают раньше
      // обработчиков Bridge, и зеркало его видимости (pageVis) всегда уже обновлено
      this.bindFocus();
      if (global.__boot) global.__boot.onError = msg => Debug.log('ERROR ' + msg);
      await Platform.init();
      Platform.onLateReady = () => this.onBridgeLate();
      AdsManager.init();
      AdsManager.onPauseChange = on => {
        // реклама забирает фокус (iframe рекламы), а событие focus окну игры потом не приходит,
        // пока игрок не нажмёт в игре — blur, случившийся из-за рекламы, снимаем вместе с ней
        if (!on) this.setPause('blur', false);
        // closed не пришёл (AD_REWARDED_CLOSE_MS), а по Bridge реклама ещё на экране — звук пока не возвращаем
        if (!on && AdsManager.adStillOnScreen()) {
          Debug.log('audio +platformAudio (ad still on screen)');
          AudioManager.setPaused('platformAudio', true);
        }
        this.setPause('ad', on);
        this.updateGameplay();
      };
      await SaveManager.load();
      Daily.init();
      Lang.detect();
      Lang.apply(document);
      AudioManager.setMuted(SaveManager.data.muted);
      AudioManager.setMusicMuted(SaveManager.data.musicMuted);

      Renderer.init(document.getElementById('board'));
      UI.init(this);
      Debug.init();
      UI.setMuted(SaveManager.data.muted);
      UI.setMusicMuted(SaveManager.data.musicMuted);
      UI.setLeadersAvailable(Leaderboard.available());
      this.bindInput();
      this.bindSystem();
      // Забег, проигранный до закрытия игры (0 сердец, без продолжения), окончен
      // (событие площадке — после game_ready)
      const lostRun = Run.active() && Run.cur.lives <= 0 ? { score: Run.score(), best: SaveManager.data.best } : null;
      if (lostRun) Run.end();
      UI.updateLives(Lives.count(), false);
      // Новый игрок (нет рекорда и забега) — сразу уровень 1, без меню; вернувшийся — меню
      if (!Run.active() && SaveManager.data.best === 0) {
        Debug.log('autostart: new player');
        this.play();
      } else {
        UI.showMenu();
        AdsManager.showBanner();
        Leaderboard.prefetch('menu');
        this.maybeDaily();
      }

      this.hideBoot();
      // сверка причин паузы с фактическим состоянием — на случай потерянных событий
      setInterval(() => this.reconcilePause(), 500);
      // game_ready — когда меню (или уровень 1 у нового игрока) отрисовано и готово к вводу
      // (на Яндексе = LoadingAPI.ready())
      requestAnimationFrame(() => {
        this.ready = true;
        this.frame();
        requestAnimationFrame(() => {
          Platform.send('game_ready');
          if (AdsManager.stickyBanner()) AdsManager.showBanner();
          if (lostRun) Platform.runFinished(lostRun.score, lostRun.best);
          Leaderboard.submit('startup');   // рекорд, не дошедший до таблицы раньше (в фоне)
        });
      });
    },

    // Игра на экране — экран загрузки убрать; ошибки дальше — только в лог отладочной панели
    hideBoot() {
      if (global.__boot) global.__boot.started = true;
      const el = document.getElementById('boot');
      if (el) el.remove();
    },

    // Bridge инициализировался позже таймаута: реклама, пауза/звук площадки, game_ready и
    // текущее состояние геймплея — площадке, сохранение — в её хранилище
    onBridgeLate() {
      AdsManager.init();
      this.updateBoosters();
      if (this.state === 'failed' && !AdsManager.enabled('rewarded')) UI.els.continueBtn.classList.add('hidden');
      this.bindPlatform();
      if (Platform.readySent) Platform._send('game_ready');
      if (this.state === 'playing') Platform._send('level_started', { level: this.level });
      if (Platform.gameplayOn) Platform._send('gameplay_started');
      SaveManager.save();
      if (this.state === 'menu' || AdsManager.stickyBanner()) AdsManager.showBanner();
      UI.setLeadersAvailable(Leaderboard.available());
      Leaderboard.submit('late bridge');
      Leaderboard.prefetch('late bridge');
    },

    // Цикл отрисовки. Следующий кадр заказывается первым: исключение в кадре цикл не убивает.
    rafId: 0,
    frames: 0,       // всего кадров (для отладки)
    rafFrames: 0,    // из них по requestAnimationFrame (остальные — сторож в reconcilePause)
    lastFrameAt: 0,  // performance.now() последнего кадра
    lastPlayT: 0,    // nowSec() прошлого кадра (для Run.cur.playSec)
    frame() {
      cancelAnimationFrame(this.rafId);
      this.rafId = requestAnimationFrame(() => { this.rafFrames++; this.frame(); });
      this.frames++;
      this.lastFrameAt = performance.now();
      const t = nowSec();
      // игровое время забега: только идущий уровень (часы на паузе и в рекламе стоят); сохраняется с забегом
      const run = Run.cur;
      if (run && this.state === 'playing' && !this.isPaused() && !AdsManager.busy && this.lastPlayT > 0) run.playSec += clamp(t - this.lastPlayT, 0, 0.25);
      this.lastPlayT = t;
      if (this.pending && t >= this.pending.at) { const fn = this.pending.fn; this.pending = null; fn(); }
      this.idleHint(t);
      UI.tick(t);
      this.updatePauseOverlay();
      Renderer.draw(t);
    },

    // Игровая задержка (останавливается на паузе вместе с анимациями)
    delay(fn, ms) { this.pending = { at: nowSec() + ms / 1000, fn }; },

    // Пауза: звук выключен, игровые часы (анимации, задержки) стоят, ввод по полю игнорируется.
    // Набор причин (platform, hidden, blur, ad): события приходят в любом порядке и дублями;
    // игра идёт, только когда снята последняя причина — тогда цикл перезапускается и
    // кадр перерисовывается сразу.
    setPause(reason, on) {
      on = !!on;
      if (this.pauses.has(reason) === on) return;   // дубль
      const was = this.pauses.size > 0;
      if (on) this.pauses.add(reason); else this.pauses.delete(reason);
      const now = this.pauses.size > 0;
      Debug.log('pause ' + (on ? '+' : '-') + reason + ' → [' + [...this.pauses].join(',') + ']');
      AudioManager.setPaused(reason, on);
      if (was === now) return;
      // пауза во время появления стрелок — поле сразу целиком: замершее поле не бывает пустым
      if (now && Renderer.finishAppear(nowSec())) this.inputLockUntil = Math.min(this.inputLockUntil, nowSec() + 0.3);
      Clock.setPaused(now);
      this.updateGameplay();
      if (!now && this.ready) { Renderer.fit(); this.frame(); }
      if (this.state === 'playing') Platform.send(now ? 'level_paused' : 'level_resumed', { level: this.level });
      this.updatePauseOverlay();
    },
    // Потерянные события: причина висит, а её уже нет — снимаем. Плюс сторож отрисовки.
    reconcilePause() {
      if (this.pauses.has('hidden') && !document.hidden) this.setPause('hidden', false);
      if (this.pauses.has('blur') && document.hasFocus && document.hasFocus()) this.setPause('blur', false);
      if (this.pauses.has('ad') && !AdsManager.busy) this.setPause('ad', false);
      this.syncPlatform();
      this.updateGameplay();
      if (!this.ready || document.hidden) return;
      Renderer.fit();
      // цикл отрисовки встал (вкладка видна, а кадров нет) — рисуем сами и перезаказываем кадр
      if (performance.now() - this.lastFrameAt > 1000) {
        if (!this.stalled) Debug.log('raf stalled ' + Math.round(performance.now() - this.lastFrameAt) + 'ms');
        this.stalled = true;
        this.frame();
      } else this.stalled = false;
    },

    // Пауза и звук «от площадки» (события Bridge). Bridge на Playgama (и других площадках, где
    // он сам следит за страницей) складывает в свою паузу рекламу, visibilitychange и
    // blur/focus окна — и снимает «blur» только по window.focus. В iframe после рекламы фокус
    // остаётся у страницы площадки, а тап по canvas его не возвращает — пауза Bridge висит
    // вечно (пустое/некликабельное поле). Поэтому то, что объясняется видимостью страницы
    // (зеркало pageVis) или рекламой, — не «пауза площадки»: это у нас свои причины
    // hidden/blur/ad (blur — с поправкой на рекламу). Остальное — настоящая пауза площадки.
    // Звук выключен площадкой (настройка CrazyGames/YouTube, пауза Яндекса) — уважаем всегда.
    // Если реклама по Bridge ещё на экране (closed не пришёл), а игра уже продолжена через
    // AD_REWARDED_CLOSE_MS, — без звука до касания игрока или closed.
    syncPlatform() {
      const explained = this.pageVis === 'hidden' || AdsManager.bridgeAdActive();
      this.setPause('platform', !explained && !this.platformStale && Platform.isPaused());
      const mute = (!explained && !Platform.isAudioEnabled()) || AdsManager.adStillOnScreen();
      if (AudioManager.pauses.has('platformAudio') !== mute) {
        Debug.log('audio ' + (mute ? '+' : '-') + 'platformAudio');
        AudioManager.setPaused('platformAudio', mute);
      }
    },

    // Фокус и видимость страницы (вызывается до bridge.initialize()).
    bindFocus() {
      const vis = () => (document.visibilityState === 'hidden' ? 'hidden' : 'visible');
      this.pageVis = vis();
      document.addEventListener('visibilitychange', () => {
        Debug.log('visibilitychange: ' + document.visibilityState);
        this.pageVis = vis();
        this.setPause('hidden', document.hidden);
      });
      global.addEventListener('blur', () => {
        Debug.log('blur (focus ' + document.hasFocus() + ')');
        this.pageVis = 'hidden';
        this.onBlur();
      });
      global.addEventListener('focus', () => {
        Debug.log('focus');
        this.pageVis = 'visible';
        this.setPause('blur', false);
      });
      // касание в игре — до обработчиков поля и кнопок
      global.addEventListener('pointerdown', e => this.onUserInput(e), true);
      global.addEventListener('keydown', () => this.setPause('blur', false), true);
      if (document.hidden) this.setPause('hidden', true);
    },

    // Касание (capture, раньше поля и кнопок): фокус у нас; «залипшее» состояние — снять.
    onUserInput(e) {
      const t = e.target;
      Debug.log('pointerdown ' + Debug.describe(t) + ' ' + Math.round(e.clientX) + ',' + Math.round(e.clientY) + ' ' + (e.pointerType || ''));
      // своё: панель отладки и «Уровень N» не трогают состояние (его нужно снять на скриншот);
      // заглушка рекламы (локально) — это сама реклама; элементы вне #app (попапы Bridge) — не наши
      if (!this.root || !t || !t.nodeType || !this.root.contains(t) || Debug.owns(t) || UI.isAdOverlay(t)) return;
      this.setPause('blur', false);
      this.recover('tap');
    },

    // Страховка, не зависящая от событий площадки. Реклама площадки показывается поверх
    // нашего iframe: раз касание дошло до игры, реклама экран уже не закрывает. «Залипшая»
    // реклама (дольше AD_STUCK_MS) считается закрытой, снимаются все причины паузы, кроме
    // реально скрытой вкладки, ввод разблокируется (если поле уже на экране), отрисовка
    // перезапускается — и этот же тап дальше обрабатывается как обычный.
    // Звук, выключенный самой площадкой (её настройка), касание не включает.
    recover(why) {
      if (AdsManager.busy && !AdsManager.isStuck()) return;   // реклама только началась — рано судить
      const stuckAd = AdsManager.busy;
      const adAudio = AdsManager.adStillOnScreen();
      const stale = [...this.pauses].filter(r => !(r === 'hidden' && document.hidden));
      if (!stuckAd && !adAudio && !stale.length) return;
      Debug.log('RECOVER (' + why + '): ' + [stuckAd ? 'stuck-ad' : '', adAudio ? 'ad-audio' : '', stale.join(',')].filter(Boolean).join(' '));
      this.releasePauses(why);
      if (this.state === 'playing' && Renderer.appeared(nowSec())) this.inputLockUntil = 0;
    },
    // Игрок здесь: залипший показ рекламы — закрыт (→ колбэк игры), все причины паузы, кроме
    // реально скрытой вкладки, сняты, звук «реклама ещё на экране» возвращён, отрисовка перезапущена
    releasePauses(why) {
      AdsManager.confirmClosedByUser(why);
      if (this.pauses.has('platform')) this.platformStale = true;
      ['ad', 'blur', 'platform'].forEach(r => this.setPause(r, false));
      if (!document.hidden) this.setPause('hidden', false);
      this.syncPlatform();
      if (this.ready) { Renderer.fit(); this.frame(); }
    },
    // Нажатие кнопки «Дальше» / «Продолжить» / «Начать заново» (обработчик click — настоящий жест
    // пользователя, первое действие после рекламы): ctx.resume() без await, все паузы сняты, отрисовка
    userGesture(why) {
      Debug.log('gesture: ' + why);
      AudioManager.resumeContext();
      this.releasePauses(why);
      AudioManager.resumeContext();
    },
    // blur окна, вызванный рекламой (фокус уходит в её iframe и обратно), — не пауза:
    // на время рекламы пауза и так есть, а focus после неё может не прийти
    onBlur() {
      if (AdsManager.busy || performance.now() - AdsManager.endedAt < CONFIG.AD_BLUR_GRACE_MS) return;
      this.setPause('blur', true);
    },
    isPaused() { return this.pauses.size > 0; },
    // Оверлей «⏸ Пауза»: уровень на экране и пауза НЕ от рекламы (площадка, вкладка, фокус окна).
    // Во время рекламы и пока она по Bridge ещё на экране — не показываем.
    updatePauseOverlay() {
      const real = this.pauses.has('platform') || this.pauses.has('blur') || this.pauses.has('hidden');
      UI.setPauseOverlay(this.state === 'playing' && real && !this.pauses.has('ad') && !AdsManager.busy && !AdsManager.adStillOnScreen());
    },
    // Тап по оверлею паузы: жест пользователя — паузы сняты, звук возобновлён (кроме скрытой вкладки)
    resumeFromPause() {
      if (this.state !== 'playing') return;
      this.userGesture('pause tap');
      this.inputLockUntil = Math.max(this.inputLockUntil, nowSec() + 0.15);
      this.updatePauseOverlay();
    },
    // Сигнал площадке: игрок реально играет — уровень на экране, без паузы и рекламы
    updateGameplay() {
      Platform.gameplay(this.state === 'playing' && !this.isPaused() && !AdsManager.busy);
    },

    bindInput() {
      const canvas = Renderer.canvas;
      canvas.addEventListener('pointerdown', e => {
        // только основная кнопка мыши / касание. preventDefault — только для остальных кнопок:
        // на основной он гасит mousedown, а с ним и возврат фокуса в iframe игры по тапу
        if (e.button !== 0) { e.preventDefault(); return; }
        const rect = canvas.getBoundingClientRect();
        this.onTap(e.clientX - rect.left, e.clientY - rect.top);
      });
    },

    bindSystem() {
      const prevent = e => e.preventDefault();
      // текст отладочной панели можно выделить и скопировать
      const preventExceptDebug = e => { if (!Debug.inPanel(e.target)) e.preventDefault(); };
      document.addEventListener('contextmenu', preventExceptDebug);
      document.addEventListener('selectstart', preventExceptDebug);
      document.addEventListener('dragstart', prevent);
      document.addEventListener('gesturestart', prevent);   // iOS pinch
      document.addEventListener('dblclick', prevent);
      document.addEventListener('touchmove', e => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
      document.addEventListener('pointerdown', () => AudioManager.unlock(), { once: true });
      this.bindPlatform();
    },
    // пауза/звук от площадки — через фильтр syncPlatform; новое событие Bridge снимает «залипание»
    bindPlatform() {
      Platform.onPause(() => { this.platformStale = false; this.syncPlatform(); });
      Platform.onAudio(() => this.syncPlatform());
    },

    // «Играть» — новый забег с 1-го уровня; «Продолжить забег» — тот же уровень и сердца
    play() {
      if (!Run.active()) { Run.start(); Leaderboard.prefetch('run start'); }
      this.startLevel(Run.cur.level);
    },

    // Уровень n текущего забега (сердца — из забега: сколько осталось, в т.ч. после перезагрузки)
    startLevel(n) {
      Debug.log('startLevel ' + n + ', lives ' + Lives.count());
      this.pending = null;
      AdsManager.hideBanner();
      const run = Run.cur;
      this.level = n;
      this.state = 'playing';
      this.board = new Board(LevelGenerator.generate(n, run.seed, { xmas: !!run.xmas }));
      UI.showGame(n);   // сначала показываем HUD/тип, чтобы размер stage был финальным
      const r = Renderer.canvas.parentElement.getBoundingClientRect();
      Renderer.resize(r.width, r.height);
      const t0 = nowSec();
      Renderer.setBoard(this.board, t0);
      // уровень открылся, пока игра на паузе: часы стоят — поле сразу целиком, без анимации появления
      if (this.isPaused()) Renderer.finishAppear(t0);
      // защита от случайных тапов: пока стрелки появляются и ~300 мс после смены экрана
      this.inputLockUntil = Math.max(Renderer.readyAt, t0 + 0.3);
      this.idleFrom = this.inputLockUntil;
      UI.updateLives(Lives.count(), false);
      this.tutorialStart(n);
      this.hintUsed = false;
      this.levelErrors = 0;
      this.cancelSelect();
      this.updateBoosters();
      Platform.send('level_started', { level: n });
      this.levelSec0 = run.playSec;   // время уровня — по игровому времени забега (без пауз и рекламы)
      Analytics.event('level_start', { level: n });
      this.updateGameplay();
      if (this.isPaused()) Platform.send('level_paused', { level: n });
      Renderer.draw(nowSec());
    },

    // Автоподсказка — только обучение: уровни 1–2 у нового игрока (до этого забега обучение не пройдено),
    // после CONFIG.IDLE_HINT_SEC игрового времени без касаний — кольцо на ОДНОЙ свободной стрелке.
    // С 3-го уровня автоматической подсветки нет — только кнопка «Подсказка».
    idleFrom: 0,
    idleHint(t) {
      if (this.state !== 'playing' || Renderer.hintIdx >= 0 || this.level > CONFIG.TUTORIAL_LEVELS || Renderer.tutorial) return;
      const run = Run.cur;
      if (!run || run.prevBest >= CONFIG.TUTORIAL_LEVELS || !this.board) return;
      if (t - this.idleFrom < CONFIG.IDLE_HINT_SEC) return;
      const list = this.board.removable();
      if (!list.length) return;
      Renderer.hintIdx = list[Math.floor(Math.random() * list.length)];
      Debug.log('hint: idle (level ' + this.level + ')');
    },

    // Обучение нового игрока на уровне 1 (до первого забега с рекордом): шаг 1 — пальчик на
    // свободной стрелке «Нажми!»; после первого улёта шаг 2 — подсветка занятой стрелки
    // «Путь занят — сначала освободи». Тап мимо стрелок (шаг 1) или любой тап кроме свободной
    // стрелки (шаг 2) — пропустить. Кольцо-автоподсказка через 8 с остаётся (после обучения).
    tutorialStart(n) {
      Renderer.tutorial = null;
      const run = Run.cur;
      if (n !== 1 || SaveManager.data.tutorialDone || !run || run.prevBest > 0) return;
      const free = this.board.removable();
      if (!free.length) return;
      Renderer.tutorial = { step: 1, idx: free[0], blocker: -1, text: Lang.t('tutTap') };
      Debug.log('tutorial: step 1');
    },
    // после первого улёта: занятая стрелка и то, что её держит
    tutorialStep2() {
      const g = this.board.grid;
      for (let i = 0; i < g.length; i++) {
        if (g[i] < 0) continue;
        const b = this.board.firstBlocker(i);
        if (b >= 0) {
          Renderer.tutorial = { step: 2, idx: i, blocker: b, text: Lang.t('tutBlocked') };
          Debug.log('tutorial: step 2');
          return;
        }
      }
      this.tutorialDone('no blocked arrow');
    },
    tutorialDone(why) {
      if (!Renderer.tutorial) return;
      Renderer.tutorial = null;
      Debug.log('tutorial: done (' + why + ')');
      if (SaveManager.data.tutorialDone) return;
      SaveManager.data.tutorialDone = true;
      SaveManager.save();
      Analytics.event('tutorial_complete', { how: why });
    },

    levelSec0: 0,   // run.playSec на старте уровня (для level_win/level_fail time)
    comboStep: 0,
    comboAt: -1e9,
    onTap(x, y) {
      if (this.state !== 'playing' || AdsManager.busy || this.isPaused()) return;
      if (nowSec() < this.inputLockUntil) return;
      AudioManager.unlock();
      const i = Renderer.hit(x, y);
      if (this.select) { this.selectTap(i); return; }
      const tu = Renderer.tutorial;
      if (tu) {
        const empty = i < 0 || this.board.grid[i] < 0;
        if (tu.step === 1 && empty) { this.tutorialDone('skip'); return; }
        // шаг 2: свободная стрелка — обычный ход и конец обучения; иначе тап только закрывает подсказку
        if (tu.step === 2) {
          if (empty || this.board.firstBlocker(i) >= 0) { this.idleFrom = nowSec(); this.tutorialDone('skip'); return; }
          this.tutorialDone('freed');
        }
      }
      if (i < 0 || this.board.grid[i] < 0) return;

      const t = nowSec();
      this.idleFrom = t;
      const blocker = this.board.firstBlocker(i);
      if (blocker < 0) {
        this.board.remove(i);
        Renderer.fly(i, t);
        // нарастающий звук: следующая стрелка подряд — ступенью выше (до 8 ступеней);
        // сброс — ошибкой или паузой между тапами дольше COMBO_RESET_SEC
        this.comboStep = t - this.comboAt > CONFIG.COMBO_RESET_SEC ? 0 : Math.min(this.comboStep + 1, 7);
        this.comboAt = t;
        AudioManager.whoosh();
        AudioManager.combo(this.comboStep);
        if (Renderer.hintIdx === i) Renderer.hintIdx = -1;
        if (Renderer.tutorial && Renderer.tutorial.step === 1) this.tutorialStep2();
        if (this.board.remaining === 0) { this.tutorialDone('level cleared'); this.win(); }
      } else {
        if (Renderer.tutorial) this.tutorialDone('error');
        this.comboAt = -1e9;
        this.levelErrors++;
        Lives.lose();
        Renderer.shake(i, blocker, t);
        AudioManager.error();
        if (navigator.vibrate) { try { navigator.vibrate(40); } catch (e) { /* ignore */ } }
        UI.updateLives(Lives.count(), true);
        this.updateBoosters();
        if (Lives.count() <= 0) this.lose();
      }
    },

    // Победа: счёт +1 (сохраняется сразу) → короткая анимация (последняя стрелка улетает) →
    // СРАЗУ интерстишл, без нажатия → после closed/failed/no-fill экран «Уровень N пройден» с
    // кнопкой «Дальше»; следующий уровень — только по нажатию «Дальше» (настоящий жест после рекламы)
    win() {
      this.state = 'cleared';
      this.updateGameplay();
      this.cancelSelect();
      this.updateBoosters();
      const adAllowed = Run.adAllowed(this.level);
      Debug.log('win L' + this.level + ', playSec ' + Math.round(Run.cur.playSec) + (adAllowed ? '' : ' — без интерстишла (начало забега)'));
      Run.completeLevel();
      Leaderboard.submit('new best');   // только если рекорд вырос; в фоне, игра не ждёт
      Platform.send('level_completed', { level: this.level });
      Analytics.event('level_win', { level: this.level, time: Math.round(Math.max(0, Run.cur.playSec - this.levelSec0)) });
      AudioManager.win();
      const level = this.level;
      this.delay(() => {
        if (this.state !== 'cleared') return;
        let shown = false;
        const showWin = () => {
          if (shown || this.state !== 'cleared') return;
          shown = true;
          this.state = 'won';
          UI.showWin(level, Math.floor(Math.random() * 4), Leaderboard.progressLine(Run.score()));
          AdsManager.showBanner();
        };
        if (!adAllowed) { showWin(); return; }
        AdsManager.showInterstitial({ placement: 'level_complete', onClose: showWin, onError: showWin });
      }, CONFIG.WIN_AD_DELAY_MS);
    },

    lose() {
      this.state = 'lost';
      this.updateGameplay();
      this.cancelSelect();
      this.updateBoosters();
      Platform.send('level_failed', { level: this.level });
      Analytics.event('level_fail', { level: this.level, time: Math.round(Math.max(0, Run.cur.playSec - this.levelSec0)) });
      this.delay(() => {
        if (Run.isNewBest()) AudioManager.fanfare(); else AudioManager.lose();
        this.showGameOver();
      }, 650);
    },

    showGameOver() {
      this.state = 'failed';
      this.continueReady = false;
      this.cancelSelect();
      this.updateBoosters();
      UI.showGameOver(Run.score(), SaveManager.data.best, Run.isNewBest(), Lives.canContinue() && AdsManager.enabled('rewarded'), Run.cur ? Run.cur.prevBest : 0);
      AdsManager.showBanner();
      // «Твоё место: N» — когда таблица ответит и игрок в ней есть (экран не ждёт)
      if (Leaderboard.available()) {
        const token = ++this.placeToken;
        Leaderboard.load().then(d => {
          if (token === this.placeToken && this.state === 'failed' && d.mine) UI.setPlace(d.mine.rank);
        }, () => {});
      }
    },

    // Таблица лидеров — из меню или с «Игра окончена»; состояние игры не меняется
    lbToken: 0,
    placeToken: 0,
    openLeaders() {
      if (!Leaderboard.available() || AdsManager.busy || UI.leadersOpen() || UI.dailyOpen()) return;
      if (this.state !== 'menu' && this.state !== 'failed') return;
      Debug.log('leaders: open from ' + this.state);
      UI.showLeaders(this.state === 'menu' ? UI.els.menu : UI.els.lose);
      const token = ++this.lbToken;
      const state = this.state;
      Leaderboard.load().then(d => {
        if (token === this.lbToken && this.state === state && UI.leadersOpen()) UI.renderLeaders(d, SaveManager.data.best);
      }, () => {
        if (token === this.lbToken && this.state === state && UI.leadersOpen()) UI.setLeadersStatus('lbError');
      });
    },
    closeLeaders() {
      if (!UI.leadersOpen()) return;
      this.lbToken++;
      UI.hideLeaders();
    },

    // Забег окончен (проигрыш без продолжения): счёт уходит площадке, забег стирается
    endRun() {
      if (!Run.active()) return;
      Platform.runFinished(Run.score(), SaveManager.data.best);
      Run.end();
    },

    // «Дальше» (интерстишл уже был — сразу после победы): следующий уровень, ровно один раз
    next() {
      if (this.state !== 'won' || AdsManager.busy) return;
      this.userGesture('next');
      this.startLevel(Run.cur.level);
    },

    // «Начать заново» — новый забег с 1-го уровня
    restart() {
      if (this.state !== 'failed' || AdsManager.busy) return;
      this.userGesture('restart');
      this.endRun();
      this.play();
    },

    // «В меню» с экрана «Игра окончена» — забег окончен
    toMenu() {
      if (this.state !== 'failed') return;
      this.endRun();
      this.openMenu();
    },

    // «Домой» в HUD: в меню посреди уровня. Забег уже сохранён (уровень, сердца, продолжения) —
    // в меню «Продолжить забег / Уровень N»; уровень начнётся заново с теми же сердцами
    goHome() {
      if (this.state !== 'playing' || AdsManager.busy) return;
      Debug.log('home, level ' + this.level + ', lives ' + Lives.count());
      Platform.send('level_paused', { level: this.level });   // геймплей остановлен
      this.cancelSelect();
      SaveManager.save();
      this.openMenu();
    },

    openMenu() {
      this.pending = null;
      this.state = 'menu';
      this.updateGameplay();
      this.board = null;
      Renderer.clear();
      UI.showMenu();
      AdsManager.showBanner();
      Leaderboard.prefetch('menu');
      this.maybeDaily();
    },

    // Ежедневный подарок — в меню, при первом заходе за день (со 2-го дня игры)
    dailyState: null,   // null | 'shown' | 'opened'
    maybeDaily() {
      if (this.state !== 'menu' || !Daily.available() || UI.dailyOpen()) return;
      const day = Daily.nextDay();
      Debug.log('daily: show day ' + day);
      this.dailyState = 'shown';
      UI.showDaily(day);
    },
    // «Открыть» — подарок сразу в запасе (не теряется), анимация; «Забрать» — закрыть окно
    dailyButton() {
      if (this.dailyState === 'shown') {
        const res = Daily.claim();
        if (!res) { this.dailyState = null; UI.hideDaily(); return; }
        this.dailyState = 'opened';
        UI.dailyOpened(res.reward);
        AudioManager.fanfare();
      } else {
        this.dailyState = null;
        UI.hideDaily();
      }
    },

    // «Продолжить (+1 ❤)»: награда только за досмотренную рекламу (restore_lives).
    // Сердце — сразу по состоянию rewarded (и сохраняется), игра продолжается, когда реклама
    // закрыта (closed, касание игрока или AD_REWARDED_CLOSE_MS после rewarded).
    // Закрыли раньше или реклама недоступна — остаёмся на экране с сообщением.
    continueForAd() {
      if (this.state !== 'failed' || AdsManager.busy || !Lives.canContinue() || this.continueReady) return;
      let granted = false;
      UI.setLoseBusy(true);   // пока реклама не закрыта — кнопки экрана неактивны
      AdsManager.showRewarded({
        placement: 'restore_lives',
        onRewarded: () => {
          if (granted || this.state !== 'failed') return;
          granted = true;
          Lives.addContinue();
        },
        onClose: () => {
          if (this.state !== 'failed') return;
          UI.setLoseBusy(false);
          if (!granted) { UI.toast(Lang.t('adNotWatched')); return; }
          // игра продолжается только по нажатию «Продолжить» — настоящий жест после рекламы
          this.continueReady = true;
          UI.showContinueReady();
        },
        onError: () => { UI.setLoseBusy(false); UI.toast(Lang.t('adUnavailable')); }
      });
    },

    // «Продолжить» после досмотренной рекламы: то же поле, сердце уже добавлено
    continueReady: false,
    resumeRun() {
      if (this.state !== 'failed' || !this.continueReady || AdsManager.busy) return;
      this.continueReady = false;
      this.userGesture('resume');
      this.resumeAfterContinue();
    },

    // То же поле, сердце уже добавлено (Lives.addContinue по награде)
    resumeAfterContinue() {
      Debug.log('resumeAfterContinue, lives ' + Lives.count());
      AdsManager.hideBanner();
      this.state = 'playing';
      UI.showGame(this.level);
      UI.updateLives(Lives.count(), true);
      this.updateBoosters();
      this.inputLockUntil = nowSec() + 0.3;
      this.idleFrom = this.inputLockUntil;
      Platform.send('level_resumed', { level: this.level });
      this.updateGameplay();
    },

    // ---------------- Бустеры: Подсказка, Бомба, Молот, Отмена ----------------
    // Запас — в сохранении (Boosters). Нет запаса — за рекламу (rewarded: hint — плейсмент «hint»,
    // остальные — «booster»; награда только при rewarded). Реклама за награду выключена в сборке
    // (arrows.ads.rewarded = false, CrazyGames) — только запас, «за рекламу» нет; подсказка без
    // запаса там бесплатная 1 раз на уровень (как раньше). Удаление стрелок решаемость не ломает:
    // оставшиеся снимаются в том же порядке, что и раньше (их пути только освобождаются).
    hintUsed: false,
    levelErrors: 0,     // ошибочные тапы этого уровня (для «Отмены»)
    select: null,       // выбор клетки: { type: 'bomb' | 'hammer', src: 'stock' | 'gift' | 'ad' }
    freeHint() { return !AdsManager.enabled('rewarded'); },
    rewardedOn() { return AdsManager.enabled('rewarded'); },

    updateBoosters() {
      const playing = this.state === 'playing' && !!this.board;
      const v = {};
      BOOSTERS.forEach(t => {
        const n = Boosters.count(t);
        const free = t === 'hint' && n === 0 && this.freeHint();
        const ad = n === 0 && !free && this.rewardedOn();
        let on = playing && (n > 0 || ad || (free && !this.hintUsed));
        if (t === 'undo' && this.levelErrors <= 0) on = false;
        if (this.select && this.select.type !== t) on = false;
        v[t] = { n, on, ad, free, active: !!this.select && this.select.type === t };
      });
      UI.updateBoosters(v);
    },

    // Нажатие кнопки бустера
    booster(t) {
      if (this.state !== 'playing' || AdsManager.busy || !this.board) return;
      if (this.select) { const same = this.select.type === t; this.cancelSelect(); if (same) return; }
      if (t === 'hint' && Renderer.hintIdx >= 0) { UI.toast(Lang.t('hintActive')); return; }
      if (t === 'undo' && this.levelErrors <= 0) { UI.toast(Lang.t('undoNothing')); return; }
      if (t === 'hint' && !this.board.removable().length) return;
      // запас
      if (Boosters.count(t) > 0) {
        if (t === 'bomb' || t === 'hammer') { this.startSelect(t, null); return; }
        const src = Boosters.take(t);
        this.applyBooster(t, src);
        return;
      }
      // подсказка без рекламы (CrazyGames): бесплатно 1 раз на уровень
      if (t === 'hint' && this.freeHint()) {
        if (this.hintUsed) return;
        this.applyBooster('hint', 'free');
        return;
      }
      if (!this.rewardedOn()) return;
      const level = this.level;
      AdsManager.showRewarded({
        placement: t === 'hint' ? 'hint' : 'booster',
        onError: () => UI.toast(Lang.t('adUnavailable')),
        onRewarded: () => {
          if (this.state !== 'playing' || this.level !== level) { Boosters.add(t, 1); return; }   // награду не теряем
          if (t === 'bomb' || t === 'hammer') this.startSelect(t, 'ad');
          else this.applyBooster(t, 'ad');
        }
      });
      this.updateGameplay();   // реклама идёт — gameplay_stopped (после — onPauseChange)
    },

    // Подсказка / Отмена — сразу; src — источник для аналитики
    applyBooster(t, src) {
      if (t === 'hint') {
        const list = this.board.removable();
        if (!list.length) return;
        this.hintUsed = true;
        Renderer.hintIdx = list[Math.floor(Math.random() * list.length)];
        Debug.log('hint: ' + src + ' (level ' + this.level + ')');
      } else if (t === 'undo') {
        if (this.levelErrors <= 0) { if (src !== 'free') Boosters.add(t, 1, src === 'gift'); return; }
        this.levelErrors--;
        Lives.restore();
        UI.updateLives(Lives.count(), true);
        AudioManager.undo();
        Debug.log('undo: heart back, lives ' + Lives.count());
      }
      if (src !== 'free') Analytics.event('booster_used', { type: t, source: src, level: this.level });
      this.updateBoosters();
    },

    // Бомба / Молот: режим выбора клетки (подсветка поля, подпись, ✕). Бустер списывается при применении.
    startSelect(t, src) {
      this.select = { type: t, src };
      Renderer.selectMode = t;
      UI.setSelect(t === 'bomb' ? 'pickBomb' : 'pickHammer');
      Debug.log('select ' + t + ' (' + (src || 'stock') + ')');
      this.updateBoosters();
    },
    cancelSelect() {
      const sel = this.select;
      if (!sel) return;
      this.select = null;
      Renderer.selectMode = null;
      UI.setSelect(null);
      if (sel.src === 'ad') Boosters.add(sel.type, 1);   // оплачен рекламой, но не применён — в запас
      Debug.log('select cancel ' + sel.type);
      this.updateBoosters();
    },
    // Тап по полю в режиме выбора. true — тап обработан.
    selectTap(i) {
      const sel = this.select;
      if (!sel || i < 0) return true;
      const b = this.board, t = nowSec();
      let cells;
      if (sel.type === 'hammer') {
        if (b.grid[i] < 0) return true;   // мимо стрелки — ждём выбора
        cells = [i];
      } else {
        const c0 = i % b.cols, r0 = (i / b.cols) | 0;
        cells = [];
        for (let r = r0 - 1; r <= r0 + 1; r++) for (let c = c0 - 1; c <= c0 + 1; c++) {
          if (c >= 0 && r >= 0 && c < b.cols && r < b.rows && b.grid[r * b.cols + c] >= 0) cells.push(r * b.cols + c);
        }
        if (!cells.length) return true;
      }
      const src = sel.src === 'ad' ? 'ad' : Boosters.take(sel.type);
      if (!src) { this.cancelSelect(); return true; }
      this.select = null;
      Renderer.selectMode = null;
      UI.setSelect(null);
      cells.forEach(j => b.remove(j));
      if (cells.indexOf(Renderer.hintIdx) >= 0) Renderer.hintIdx = -1;
      if (sel.type === 'hammer') { Renderer.hammer(i, t); AudioManager.hammer(); }
      else { Renderer.bomb(i, cells, t); AudioManager.bomb(); }
      if (navigator.vibrate) { try { navigator.vibrate(sel.type === 'bomb' ? 60 : 30); } catch (e) { /* ignore */ } }
      this.idleFrom = t;
      Analytics.event('booster_used', { type: sel.type, source: src, level: this.level });
      Debug.log(sel.type + ': removed ' + cells.length + ', left ' + b.remaining);
      if (b.remaining === 0) { this.tutorialDone('level cleared'); this.win(); }
      this.updateBoosters();
      return true;
    },

    toggleMute() {
      const m = !SaveManager.data.muted;
      SaveManager.setMuted(m);
      AudioManager.setMuted(m);
      UI.setMuted(m);
    },

    toggleMusic() {
      const m = !SaveManager.data.musicMuted;
      SaveManager.setMusicMuted(m);
      AudioManager.setMusicMuted(m);
      UI.setMusicMuted(m);
    }
  };

  // ============================================================
  // Старт / экспорт
  // ============================================================
  if (typeof module !== 'undefined' && module.exports) {
    // Node: для тестов генератора
    module.exports = { LevelGenerator, Board, CONFIG, mulberry32, seedFromLevel, levelSeed, THEME_SHAPES, XMAS_SHAPES };
  } else {
    global.ArrowsGame = { Game, Daily, Boosters, Analytics, Particles, Motion, Platform, Lang, LevelGenerator, Board, SaveManager, Run, Lives, Leaderboard, AdsManager, AudioManager, Music, Renderer, UI, Debug, CONFIG };
    // упал старт — текст ошибки на экране загрузки (для скриншота)
    const start = () => Game.init().catch(e => {
      console.error(e);
      if (global.__boot && global.__boot.fail) global.__boot.fail('init: ' + (e && e.stack ? e.stack.split('\n').slice(0, 2).join(' ') : e));
    });
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
  }

})(typeof window !== 'undefined' ? window : globalThis);
