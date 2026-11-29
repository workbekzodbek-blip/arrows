/*
 * Окружение игры в iframe площадки (только для тестов, подключается до всех скриптов
 * страницы через page.addInitScript): document.hidden / visibilityState, document.hasFocus(),
 * window.focus() из iframe фокус не возвращает (env.focusWorks = false), а тап по игре
 * фокус окну не возвращает (браузер Playwright тут ни при чём — фокус эмулируется).
 * window.__shim.envStep(s): hidden | visible | blur | focus — меняет состояние и шлёт событие.
 */
(function () {
  'use strict';
  const env = { hidden: false, focused: true, focusWorks: false };
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => env.hidden });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (env.hidden ? 'hidden' : 'visible') });
  document.hasFocus = () => env.focused;
  window.focus = () => { if (env.focusWorks && !env.focused) envStep('focus'); };
  function envStep(s) {
    switch (s) {
      case 'hidden': env.hidden = true; document.dispatchEvent(new Event('visibilitychange')); return true;
      case 'visible': env.hidden = false; document.dispatchEvent(new Event('visibilitychange')); return true;
      case 'blur': env.focused = false; window.dispatchEvent(new Event('blur')); return true;
      case 'focus': env.focused = true; window.dispatchEvent(new Event('focus')); return true;
      default: return false;
    }
  }
  window.__shim = { env, envStep };
})();
