/*
 * promo/src/instagram.js — материалы для Instagram, собираются в странице игры.
 * Экран таблицы лидеров — НАСТОЯЩИЙ (UI.renderLeaders игры, её style.css: медали, подложки топ-3),
 * фон и иконка — PromoArt (art.js). Имена и результаты не выдумываются: в топ-3 — «???».
 * Кадр — CSS 540×960 при плотности 2 = 1080×1920. Верхние и нижние 125 CSS px (250 px) — без текста:
 * там интерфейс Instagram.
 */
(() => {
  const G = window.ArrowsGame;
  const FONT = '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
  const NB = ' ';

  const TEXT = {
    ru: {
      title: '🏆 Таблица лидеров!',
      sub: `Займи первое место<br>в${NB}Логике стрелок`,
      you: 'Это можешь быть ты',
      play: `Играть —${NB}ссылка в${NB}профиле`
    }
  };

  function storyLeaderboard(lang, W, H, safe) {
    const T = TEXT[lang];
    document.body.querySelectorAll('#app > *').forEach(el => { el.style.visibility = 'hidden'; });

    const root = document.createElement('div');
    root.id = 'story';
    root.style.cssText = `position:fixed;inset:0;width:${W}px;height:${H}px;z-index:100;overflow:hidden;
      font-family:${FONT};color:#3B3632;--font:${FONT};`;
    document.body.appendChild(root);

    // фон — светлый «прохладный» фон обложки A с редкими плитками
    const bg = document.createElement('canvas');
    const dpr = window.devicePixelRatio || 1;
    bg.width = W * dpr; bg.height = H * dpr;
    bg.style.cssText = `position:absolute;inset:0;width:${W}px;height:${H}px;`;
    PromoArt.bgGame(bg.getContext('2d'), bg.width, bg.height, 11);   // фон игры
    root.appendChild(bg);

    const col = document.createElement('div');
    col.style.cssText = `position:absolute;left:0;right:0;top:${safe + 30}px;bottom:${safe + 30}px;
      display:flex;flex-direction:column;align-items:center;justify-content:space-between;text-align:center;padding:0 28px;`;
    root.appendChild(col);

    const head = document.createElement('div');
    head.innerHTML = `<div style="font-weight:900;font-size:46px;line-height:1.1;letter-spacing:-0.5px;
        text-shadow:0 3px 10px rgba(10,0,50,0.5);color:#FFFFFF">${T.title}</div>
      <div style="margin-top:14px;font-weight:700;font-size:25px;line-height:1.25;color:rgba(255,255,255,0.85)">${T.sub}</div>`;
    col.appendChild(head);

    // настоящий экран таблицы лидеров игры: топ-3 без имён и результатов
    const UI = G.UI;
    const rows = [1, 2, 3].map(rank => ({ rank, name: '???', score: '?', id: '' }));
    UI.renderLeaders({ rows, mine: null }, 0);
    const card = document.querySelector('#leaders .lb-card');
    document.getElementById('lbFoot').classList.add('hidden');
    document.getElementById('lbBackBtn').style.display = 'none';
    const first = document.querySelector('#lbList .lb-row');
    const you = document.createElement('div');
    you.textContent = '↑ ' + T.you;
    you.style.cssText = 'color:var(--accent-dark);font-size:15px;font-weight:800;padding:2px 0 6px;';
    first.after(you);
    card.style.cssText += `;max-width:330px;zoom:1.3;--font:${FONT};font-family:${FONT};padding:20px 14px 14px;`;
    col.appendChild(card);
    card.querySelectorAll('*').forEach(el => { el.style.fontFamily = FONT; });

    // низ: иконка игры + призыв
    const foot = document.createElement('div');
    foot.style.cssText = 'display:flex;align-items:center;gap:16px;background:rgba(255,253,250,0.92);' +
      'padding:12px 24px 12px 12px;border-radius:26px;box-shadow:0 10px 30px rgba(10,0,50,0.4);';
    const ic = document.createElement('canvas');
    const S = 76;
    ic.width = ic.height = S * dpr;
    ic.style.cssText = `width:${S}px;height:${S}px;border-radius:18px;flex:0 0 auto;`;
    PromoArt.icon(ic.getContext('2d'), S * dpr);
    foot.appendChild(ic);
    const play = document.createElement('div');
    play.textContent = T.play;
    play.style.cssText = 'font-weight:800;font-size:24px;line-height:1.2;text-align:left;';
    foot.appendChild(play);
    col.appendChild(foot);

    // границы важного — для проверки безопасных зон
    const box = el => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; };
    return { head: box(head), card: box(card), foot: box(foot) };
  }

  window.PromoInsta = { storyLeaderboard, TEXT };
})();
