/* ============================================================
   Состояние, ввод, сохранение, ссылки
   ============================================================ */

(() => {
  const LS_VALUES = 'wa.values';
  const LS_PROFILE = 'wa.profile';
  const LS_THEME = 'wa.theme';

  const state = {
    profile: 'drinking',
    raw: {},     // paramId → строка, как ввёл пользователь
    values: {}   // paramId → число или null
  };

  /* ---------- Разбор ввода ---------- */
  // Принимаем и запятую, и точку: на кириллической раскладке запятая привычнее
  function parseNum(str) {
    if (typeof str !== 'string') return null;
    const s = str.trim().replace(/\s+/g, '').replace(',', '.').replace(/[−–—]/g, '-');
    if (s === '' || s === '-' || s === '.') return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }

  // Число → строка для поля ввода, с запятой как разделителем
  function numToText(n) {
    return String(n).replace('.', ',');
  }

  /* ---------- Пересчёт ---------- */
  // Через setTimeout, а не requestAnimationFrame: rAF не срабатывает
  // в фоновой вкладке, и результат «зависал» бы до возврата на вкладку
  let recalcTimer = null;
  function scheduleRecalc() {
    if (recalcTimer) clearTimeout(recalcTimer);
    recalcTimer = setTimeout(recalc, 0);
  }

  function recalc() {
    recalcTimer = null;
    const profile = PROFILES[state.profile];
    const ev = evaluateAll(state.values, profile);

    PARAM_ORDER.forEach(pid => UI.updateCard(pid, ev.results[pid], profile, state.values));

    UI.renderScore(ev, profile);
    UI.renderRecs(buildRecommendations(ev));
    UI.renderChecks(ev.checks);
    UI.renderDock(ev);
    UI.setActionsVisible(ev.total !== null);

    persist();
  }

  /* ---------- Сохранение ---------- */
  function persist() {
    try {
      localStorage.setItem(LS_VALUES, JSON.stringify(state.raw));
      localStorage.setItem(LS_PROFILE, state.profile);
    } catch (_) { /* приватный режим — просто не сохраняем */ }
  }

  function restore() {
    // Ссылка имеет приоритет над сохранённым состоянием
    if (readFromHash()) return;
    try {
      const p = localStorage.getItem(LS_PROFILE);
      if (p && PROFILES[p]) state.profile = p;
      const v = JSON.parse(localStorage.getItem(LS_VALUES) || '{}');
      Object.keys(v).forEach(pid => {
        if (PARAMS[pid] && typeof v[pid] === 'string') setValue(pid, v[pid], true);
      });
    } catch (_) {}
  }

  // Значения вне шкалы прибора не режем молча — о них сообщают взаимные проверки
  function setValue(pid, text, silent) {
    state.raw[pid] = text;
    state.values[pid] = parseNum(text);
    if (silent) UI.setInputValue(pid, text);
  }

  /* ---------- Ссылка на результат ---------- */
  function buildHash() {
    const parts = ['p=' + state.profile];
    PARAM_ORDER.forEach(pid => {
      const v = state.values[pid];
      if (v !== null && v !== undefined && !Number.isNaN(v)) parts.push(`${pid}=${v}`);
    });
    return '#' + parts.join('&');
  }

  function readFromHash() {
    const h = location.hash.slice(1);
    if (!h) return false;

    // Сначала разбираем целиком, и только потом применяем: ссылка должна
    // задавать состояние полностью, а не подмешиваться к уже введённому —
    // иначе к чужому результату прилипнут наши старые значения
    let profile = null;
    const parsed = {};
    let found = false;

    h.split('&').forEach(pair => {
      const [k, val] = pair.split('=');
      if (k === 'p' && PROFILES[val]) { profile = val; found = true; }
      else if (PARAMS[k] && val !== undefined) {
        const n = parseNum(decodeURIComponent(val));
        if (n !== null) { parsed[k] = n; found = true; }
      }
    });
    if (!found) return false;

    PARAM_ORDER.forEach(pid => setValue(pid, parsed[pid] !== undefined ? numToText(parsed[pid]) : '', true));
    if (profile) state.profile = profile;
    return true;
  }

  /* ---------- Демо ---------- */
  // Примеры подобраны так, чтобы показать работу разбора: в каждом
  // есть отклонение, а связанные показания согласованы между собой
  // Примеры подобраны так, чтобы показать работу разбора: в каждом есть
  // отклонение, а связанные показания согласованы между собой
  // (TDS = EC × 0,5; MΩ·cm = 1 / EC; SALT = TDS / 10000)
  const DEMO = {
    drinking: { ph: '8,7', tds: '1180', ec: '2360', orp: '385', temp: '14,2', salt: '0,12', sg: '1,001' },
    hydrogen: { ph: '8,1', tds: '180', ec: '360', orp: '-310', h2: '620', temp: '18,5' },
    aquarium: { ph: '7,9', tds: '420', ec: '840', orp: '210', temp: '29,6' },
    pool:     { ph: '7,9', orp: '540', temp: '29,1', tds: '1850', salt: '0,08' },
    hydro:    { ph: '6,9', ec: '2650', tds: '1325', temp: '24,8', fert: '1320' },
    // MΩ намеренно пуст: при EC 156 это 0,006 MΩ·cm — ниже шкалы прибора
    ro:       { tds: '78', ec: '156', ph: '6,2', temp: '19,0' }
  };

  function loadDemo() {
    clearAll(true);
    const d = DEMO[state.profile] || DEMO.drinking;
    Object.keys(d).forEach(pid => setValue(pid, d[pid], true));
    UI.resetToggles();
    scheduleRecalc();
    UI.toast('Загружен пример с типичными отклонениями');
  }

  function clearAll(silent) {
    PARAM_ORDER.forEach(pid => { state.raw[pid] = ''; state.values[pid] = null; UI.setInputValue(pid, ''); });
    UI.resetToggles();
    if (!silent) {
      history.replaceState(null, '', location.pathname + location.search);
      scheduleRecalc();
      UI.toast('Поля очищены');
    }
  }

  /* ---------- Тема ---------- */
  function initTheme() {
    let t = null;
    try { t = localStorage.getItem(LS_THEME); } catch (_) {}
    if (!t) t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    document.documentElement.dataset.theme = t;
    document.querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', t === 'dark' ? '#0F2028' : '#0E7C86');
  }

  function toggleTheme() {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    document.querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', next === 'dark' ? '#0F2028' : '#0E7C86');
    try { localStorage.setItem(LS_THEME, next); } catch (_) {}
  }

  /* ---------- Старт ---------- */
  function init() {
    initTheme();
    UI.cacheEls();

    UI.buildCards({
      onInput: (pid, text) => { setValue(pid, text); scheduleRecalc(); },
      onDerive: (pid) => {
        const base = state.values.ec ? deriveFromEC(state.values.ec)
                   : state.values.tds ? deriveFromTDS(state.values.tds) : {};
        const v = base[pid];
        if (v === undefined) return;
        setValue(pid, numToText(v), true);
        scheduleRecalc();
        UI.toast(`${PARAMS[pid].name} рассчитан из электропроводности`);
      }
    });

    UI.renderProfiles(state.profile, pid => {
      state.profile = pid;
      UI.setActiveProfile(pid);
      UI.resetToggles();
      scheduleRecalc();
    });

    restore();
    UI.setActiveProfile(state.profile);
    recalc();

    /* Кнопки */
    document.getElementById('themeToggle').addEventListener('click', toggleTheme);
    document.getElementById('btnDemo').addEventListener('click', loadDemo);
    document.getElementById('btnClear').addEventListener('click', () => clearAll(false));
    document.getElementById('btnPrint').addEventListener('click', () => window.print());

    document.getElementById('btnShare').addEventListener('click', async () => {
      const url = location.origin + location.pathname + location.search + buildHash();
      history.replaceState(null, '', buildHash());
      try {
        await navigator.clipboard.writeText(url);
        UI.toast('Ссылка на результат скопирована');
      } catch (_) {
        UI.toast('Ссылка в адресной строке — скопируйте её');
      }
    });

    document.getElementById('dockBtn').addEventListener('click', () => {
      UI.els.scorePanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    window.addEventListener('hashchange', () => {
      if (readFromHash()) { UI.setActiveProfile(state.profile); UI.resetToggles(); scheduleRecalc(); }
    });
  }

  document.readyState === 'loading'
    ? document.addEventListener('DOMContentLoaded', init)
    : init();
})();
