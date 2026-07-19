/* ============================================================
   Отрисовка интерфейса
   Карточки строятся один раз и дальше обновляются точечно —
   иначе перерисовка на каждый символ выбивала бы фокус из поля
   ============================================================ */

const UI = (() => {

  const cardRefs = {};   // paramId → { root, pill, ok, ideal, mark, ... }
  const els = {};

  const STATUS_ICON = { ideal: '#i-check', warn: '#i-alert', bad: '#i-x', info: '#i-info', empty: '' };

  function svgIcon(id, cls = 'ic') {
    return `<svg viewBox="0 0 24 24" class="${cls}" aria-hidden="true"><use href="${id}"/></svg>`;
  }

  function cacheEls() {
    ['profiles','profileNote','cards','scoreBody','recsPanel','recs','checksPanel','checks',
     'sideActions','dock','dockScore','dockLabel','dockSub','dockBtn','toast','scorePanel']
      .forEach(id => els[id] = document.getElementById(id));
  }

  /* ---------- ПРОФИЛИ ---------- */
  function renderProfiles(activeId, onSelect) {
    els.profiles.innerHTML = '';
    PROFILE_ORDER.forEach(pid => {
      const p = PROFILES[pid];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'profile';
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', String(pid === activeId));
      // Roving tabindex: у группы переключателей одна точка входа с Tab,
      // а перемещение внутри — стрелками, как и ожидается от role="radio"
      btn.tabIndex = pid === activeId ? 0 : -1;
      btn.dataset.profile = pid;
      btn.innerHTML = `
        <span class="profile__ic">${svgIcon('#i-' + p.icon)}</span>
        <span class="profile__tx"><b>${p.name}</b><span>${p.desc}</span></span>`;
      btn.addEventListener('click', () => onSelect(pid));
      btn.addEventListener('keydown', e => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        const i = PROFILE_ORDER.indexOf(pid);
        const next = PROFILE_ORDER[(i + step + PROFILE_ORDER.length) % PROFILE_ORDER.length];
        onSelect(next);
        els.profiles.querySelector(`[data-profile="${next}"]`)?.focus();
      });
      els.profiles.appendChild(btn);
    });
  }

  function setActiveProfile(activeId) {
    els.profiles.querySelectorAll('.profile').forEach(b => {
      const on = b.dataset.profile === activeId;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    });
    els.profileNote.textContent = PROFILES[activeId].note;
  }

  /* ---------- КАРТОЧКИ ---------- */
  function buildCards(handlers) {
    els.cards.innerHTML = '';
    PARAM_ORDER.forEach(pid => {
      const spec = PARAMS[pid];
      const card = document.createElement('article');
      card.className = 'card';
      card.dataset.param = pid;
      card.dataset.status = 'empty';

      card.innerHTML = `
        <div class="card__top">
          <span class="card__ic">${svgIcon('#i-' + spec.icon)}</span>
          <span class="card__id">
            <span class="card__name">${spec.name}${spec.derived
              ? `<span class="tag${spec.unreliable ? ' tag--warn' : ''}" title="Прибор не измеряет эту величину, а вычисляет из другой">расчёт</span>`
              : ''}</span>
            <span class="card__title">${spec.title}</span>
          </span>
          <span class="pill pill--empty" data-pill>—</span>
        </div>

        <div class="card__input">
          <label class="field">
            <span class="sr-only">${spec.name} — ${spec.title}</span>
            <input type="text" inputmode="decimal" autocomplete="off" spellcheck="false"
                   placeholder="—" data-input aria-describedby="d-${pid}">
            ${spec.unit ? `<span class="field__unit">${spec.unit}</span>` : ''}
          </label>
          <button type="button" class="card__derive" data-derive hidden></button>
        </div>

        <div class="scale" data-scale hidden>
          <div class="track">
            <span class="track__ok" data-ok></span>
            <span class="track__ideal" data-ideal></span>
            <span class="track__mark" data-mark></span>
          </div>
          <div class="scale__legend">
            <span data-lo></span><b data-mid></b><span data-hi></span>
          </div>
        </div>

        <!-- Разбор отклонения виден всегда: прятать его за «Подробнее»
             значит прятать главное. Внутрь сворачивается только справка -->
        <div class="card__msgs" data-msgs></div>

        <div class="card__foot">
          <button type="button" class="card__toggle" data-toggle aria-expanded="false" aria-controls="d-${pid}">
            Подробнее ${svgIcon('#i-chevron')}
          </button>
          <div class="card__detail" id="d-${pid}" data-detail hidden>
            <p class="card__about">${spec.about}</p>
            ${spec.caveat ? `<div class="caveat${spec.unreliable ? ' caveat--hard' : ''}">
              ${svgIcon(spec.unreliable ? '#i-alert' : '#i-info')}<div>${spec.caveat}</div></div>` : ''}
            <div class="card__norm" data-norm></div>
          </div>
        </div>`;

      const q = sel => card.querySelector(sel);
      const refs = {
        root: card, pill: q('[data-pill]'), input: q('[data-input]'),
        derive: q('[data-derive]'), scale: q('[data-scale]'),
        ok: q('[data-ok]'), ideal: q('[data-ideal]'), mark: q('[data-mark]'),
        lo: q('[data-lo]'), mid: q('[data-mid]'), hi: q('[data-hi]'),
        toggle: q('[data-toggle]'), detail: q('[data-detail]'),
        norm: q('[data-norm]'), msgs: q('[data-msgs]'),
        userToggled: false
      };
      cardRefs[pid] = refs;

      refs.input.addEventListener('input', e => handlers.onInput(pid, e.target.value));
      refs.derive.addEventListener('click', () => handlers.onDerive(pid));
      refs.toggle.addEventListener('click', () => {
        const open = refs.toggle.getAttribute('aria-expanded') === 'true';
        refs.userToggled = true;
        setDetail(refs, !open);
      });

      els.cards.appendChild(card);
    });
  }

  function setDetail(refs, open) {
    refs.toggle.setAttribute('aria-expanded', String(open));
    refs.detail.hidden = !open;
    refs.toggle.childNodes[0].textContent = open ? 'Свернуть ' : 'Подробнее ';
  }

  /* ---------- ОБНОВЛЕНИЕ КАРТОЧКИ ---------- */
  function updateCard(pid, res, profile, values) {
    const r = cardRefs[pid];
    const spec = PARAMS[pid];
    const rule = res.rule || {};

    r.root.dataset.status = res.status;

    /* Значок статуса */
    const icon = STATUS_ICON[res.status];
    r.pill.className = 'pill pill--' + res.status;
    r.pill.innerHTML = (icon ? svgIcon(icon) : '') + STATUS_LABEL[res.status];

    /* Кнопка «подставить расчётное» */
    const sug = suggestFor(pid, values);
    const empty = res.value === null;
    if (empty && sug !== null) {
      r.derive.hidden = false;
      r.derive.innerHTML = svgIcon('#i-plus', 'ic ic--sm') +
        `≈ ${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: spec.decimals }).format(sug)}`;
      r.derive.title = 'Подставить значение, рассчитанное из уже введённых показаний';
    } else {
      r.derive.hidden = true;
    }

    /* Шкала */
    const domain = (rule.ok || rule.ideal) ? scaleDomain(rule, spec, res.value) : null;
    if (domain && res.value !== null) {
      r.scale.hidden = false;
      const ok = rule.ok || rule.ideal;
      const ideal = rule.ideal || rule.ok;
      const l = v => pctIn(domain, v);

      r.ok.style.left = l(ok[0]) + '%';
      r.ok.style.width = Math.max(0, l(ok[1]) - l(ok[0])) + '%';
      r.ideal.style.left = l(ideal[0]) + '%';
      r.ideal.style.width = Math.max(0, l(ideal[1]) - l(ideal[0])) + '%';
      r.mark.style.left = l(res.value) + '%';

      const f = v => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: spec.decimals }).format(v);
      r.lo.textContent = f(domain[0]);
      r.hi.textContent = f(domain[1]);
      r.mid.textContent = 'норма ' + fmtRange(ideal, { ...spec, unit: '' });
    } else {
      r.scale.hidden = true;
    }

    /* Норматив */
    if (rule.ok || rule.ideal) {
      const parts = [];
      if (rule.ideal) parts.push(`<span>Оптимум <b>${fmtRange(rule.ideal, spec)}</b></span>`);
      if (rule.ok) parts.push(`<span>Допустимо <b>${fmtRange(rule.ok, spec)}</b></span>`);
      if (rule.source) parts.push(`<span style="color:var(--ink-3)">${rule.source}</span>`);
      r.norm.innerHTML = parts.join('');
      r.norm.hidden = false;
    } else {
      r.norm.innerHTML = rule.source
        ? `<span style="color:var(--ink-3)">${rule.source}</span>`
        : '';
      r.norm.hidden = !rule.source;
    }

    /* Пояснения при отклонении */
    const msgs = [];
    if (res.side && (res.status === 'bad' || res.status === 'warn')) {
      const why = res.side === 'low' ? rule.low : rule.high;
      const tip = res.side === 'low' ? rule.tipLow : rule.tipHigh;
      if (why) {
        msgs.push(`<div class="msg msg--${res.status === 'bad' ? 'bad' : 'warn'}">
          ${svgIcon('#i-alert')}<div><strong>${res.side === 'low' ? 'Ниже нормы.' : 'Выше нормы.'}</strong> ${why}</div></div>`);
      }
      if (tip) {
        msgs.push(`<div class="msg msg--tip">${svgIcon('#i-info')}<div>${tip}</div></div>`);
      }
    }
    r.msgs.innerHTML = msgs.join('');
    r.msgs.hidden = !msgs.length;
  }

  /* Расчётная подсказка из связанных показаний */
  function suggestFor(pid, values) {
    const has = v => v !== null && v !== undefined && !Number.isNaN(v) && v > 0;
    const { ec, tds } = values;
    let base = null;
    if (has(ec)) base = deriveFromEC(ec);
    else if (has(tds)) base = deriveFromTDS(tds);
    if (!base) return null;
    const v = base[pid];
    if (v === undefined || !isFinite(v)) return null;
    // Не предлагаем то, что прибор всё равно не смог бы показать
    if (v < PARAMS[pid].min) return null;
    return v;
  }

  function setInputValue(pid, text) {
    const r = cardRefs[pid];
    if (r && r.input.value !== text) r.input.value = text;
  }

  /* ---------- ИТОГ ---------- */
  const GAUGE_R = 66;
  const GAUGE_C = 2 * Math.PI * GAUGE_R;

  function renderScore(ev, profile) {
    if (ev.total === null) {
      els.scoreBody.innerHTML = `
        <div class="score-empty">
          <div class="score-empty__ic">${svgIcon('#i-flask', 'ic ic--lg')}</div>
          <h3>Введите показания</h3>
          <p>Оценка появится сразу после первого значения. Заполнять все поля не обязательно.</p>
        </div>`;
      return;
    }

    const v = ev.verdict;
    const colorVar = (v.key === 'ideal' || v.key === 'good') ? 'var(--good)'
                   : v.key === 'warn' ? 'var(--warn)' : 'var(--bad)';
    const offset = GAUGE_C * (1 - ev.total / 100);

    const list = Object.values(ev.results);
    const nGood = list.filter(r => r.status === 'ideal').length;
    const nWarn = list.filter(r => r.status === 'warn').length;
    const nBad  = list.filter(r => r.status === 'bad').length;

    // Если показания противоречат друг другу, балл посчитан по недостоверным
    // данным — говорим об этом прямо, а не показываем уверенную цифру
    const doubtHtml = ev.checks.length
      ? `<div class="score__doubt">${svgIcon('#i-alert')}<div>Показания противоречат друг другу, поэтому оценке доверять нельзя. Разберитесь с расхождениями ниже и замерьте заново.</div></div>`
      : '';

    const cov = ev.coverage;
    const covHtml = cov.missing.length
      ? `<div class="coverage">Оценка построена по <b>${cov.filled} из ${cov.total}</b> значимых показателей.
         Не хватает: <b>${cov.missing.map(id => PARAMS[id].name).join(', ')}</b> — с ними вывод будет точнее.</div>`
      : `<div class="coverage">Заполнены <b>все ${cov.total}</b> значимых для этого сценария показателя.</div>`;

    els.scoreBody.innerHTML = `
      <div class="score">
        <div class="gauge">
          <svg viewBox="0 0 152 152" aria-hidden="true">
            <circle class="gauge__bg" cx="76" cy="76" r="${GAUGE_R}"/>
            <circle class="gauge__fg" cx="76" cy="76" r="${GAUGE_R}"
                    style="stroke:${colorVar};stroke-dasharray:${GAUGE_C.toFixed(1)};stroke-dashoffset:${offset.toFixed(1)}"/>
          </svg>
          <div class="gauge__val">
            <span class="gauge__num">${ev.total}</span>
            <span class="gauge__of">из 100</span>
          </div>
        </div>
        <div class="score__verdict v-${v.key}">${v.label}</div>
        <p class="score__text">${v.text}</p>

        ${doubtHtml}
        <div class="score__stats">
          <div class="stat stat--good"><b>${nGood}</b><span>в норме</span></div>
          <div class="stat stat--warn"><b>${nWarn}</b><span>погранично</span></div>
          <div class="stat stat--bad"><b>${nBad}</b><span>отклонений</span></div>
        </div>
        ${covHtml}
      </div>`;
  }

  /* ---------- РЕКОМЕНДАЦИИ ---------- */
  function renderRecs(recs) {
    if (!recs.length) { els.recsPanel.hidden = true; return; }
    els.recsPanel.hidden = false;
    els.recs.innerHTML = recs.map(r => `
      <li class="rec" data-p="${r.priority}">
        <div class="rec__t">${r.title}</div>
        ${r.also && r.also.length
          ? `<div class="rec__also">Вместе с ним отклонились ${r.also.join(', ')} — прибор считает их из того же измерения, причина общая.</div>`
          : ''}
        ${r.why ? `<div class="rec__w">${r.why}</div>` : ''}
        ${r.tip ? `<div class="rec__tip">${svgIcon('#i-info')}<div>${r.tip}</div></div>` : ''}
      </li>`).join('');
  }

  /* ---------- ПРОВЕРКИ ---------- */
  function renderChecks(checks) {
    if (!checks.length) { els.checksPanel.hidden = true; return; }
    els.checksPanel.hidden = false;
    els.checks.innerHTML = checks.map(c => `
      <li class="check">${svgIcon('#i-alert')}
        <div><b>${c.title}</b><p>${c.text}</p></div>
      </li>`).join('');
  }

  /* ---------- МОБИЛЬНАЯ ПЛАШКА ---------- */
  function renderDock(ev) {
    if (ev.total === null) {
      els.dock.hidden = true;
      return;
    }
    els.dock.hidden = false;
    els.dock.dataset.v = ev.verdict.key;
    els.dockScore.textContent = ev.total;
    els.dockLabel.textContent = ev.verdict.label;
    const bad = Object.values(ev.results).filter(r => r.status === 'bad').length;
    els.dockSub.textContent = bad
      ? `Отклонений: ${bad} — смотреть разбор`
      : 'Смотреть подробный разбор';
  }

  function setActionsVisible(on) { els.sideActions.hidden = !on; }

  /* ---------- ТОСТ ---------- */
  let toastTimer;
  function toast(text) {
    els.toast.textContent = text;
    els.toast.hidden = false;
    requestAnimationFrame(() => els.toast.classList.add('toast--on'));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.remove('toast--on');
      setTimeout(() => els.toast.hidden = true, 220);
    }, 2600);
  }

  function resetToggles() {
    Object.values(cardRefs).forEach(r => r.userToggled = false);
  }

  return {
    cacheEls, renderProfiles, setActiveProfile, buildCards, updateCard,
    setInputValue, renderScore, renderRecs, renderChecks, renderDock,
    setActionsVisible, toast, resetToggles, els
  };
})();
