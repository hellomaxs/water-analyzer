/* ============================================================
   Расчётное ядро: оценка параметров, баллы, взаимные проверки
   ============================================================ */

/* Коэффициент пересчёта EC → TDS. Бытовые приборы обычно используют 0.5
   (шкала NaCl). Отсюда же считается солёность и сопротивление. */
const TDS_FACTOR = 0.5;

const STATUS = {
  IDEAL: 'ideal',   // в оптимальном коридоре
  WARN:  'warn',    // в допустимом, но не оптимальном
  BAD:   'bad',     // за пределами допустимого
  INFO:  'info',    // норма для профиля не задана — справочно
  EMPTY: 'empty'    // не измерено
};

const STATUS_LABEL = {
  ideal: 'Норма',
  warn:  'Погранично',
  bad:   'Отклонение',
  info:  'Справочно',
  empty: '—'
};

/* ------------------------------------------------------------
   Оценка одного параметра
   ------------------------------------------------------------ */
function evaluateParam(paramId, value, profile) {
  const spec = PARAMS[paramId];
  const rule = profile.ranges[paramId] || {};

  if (value === null || value === undefined || Number.isNaN(value)) {
    return { paramId, value: null, status: STATUS.EMPTY, score: null, weight: 0, rule, spec };
  }

  const hasRule = Array.isArray(rule.ok) || Array.isArray(rule.ideal);
  if (!hasRule) {
    return { paramId, value, status: STATUS.INFO, score: null, weight: 0, rule, spec };
  }

  const ok = rule.ok || rule.ideal;
  const ideal = rule.ideal || rule.ok;
  const weight = rule.weight || 0;

  let status, score, side = null;

  if (value >= ideal[0] && value <= ideal[1]) {
    status = STATUS.IDEAL;
    score = 100;
  } else if (value >= ok[0] && value <= ok[1]) {
    status = STATUS.WARN;
    side = value < ideal[0] ? 'low' : 'high';
    // Линейный спад 100 → 62 от границы оптимума до границы допустимого
    const span = side === 'low' ? (ideal[0] - ok[0]) : (ok[1] - ideal[1]);
    const dist = side === 'low' ? (ideal[0] - value) : (value - ideal[1]);
    const t = span > 0 ? Math.min(1, dist / span) : 0;
    score = 100 - 38 * t;
  } else {
    status = STATUS.BAD;
    side = value < ok[0] ? 'low' : 'high';
    // Спад 55 → 0; ноль достигается на удалении в одну ширину коридора за границу.
    // Разрыв между 62 и 55 намеренный: пересечение норматива должно быть ступенькой
    const width = Math.max(ok[1] - ok[0], 1e-6);
    const over = side === 'low' ? (ok[0] - value) : (value - ok[1]);
    const t = Math.min(1, over / width);
    score = Math.max(0, 55 * (1 - t));
  }

  // crit может ограничивать итог с обеих сторон (true) или только с одной
  // ('high' / 'low'): слишком мягкая питьевая вода — это вопрос полноценности,
  // а не безопасности, и поднимать из-за неё тревогу не нужно
  const crit = rule.crit === true || (side !== null && rule.crit === side);

  return { paramId, value, status, score, weight, side, rule, spec, crit };
}

/* ------------------------------------------------------------
   Производные значения: из EC достраиваем TDS / SALT / MΩ
   Используется как подсказка, если пользователь ввёл не всё
   ------------------------------------------------------------ */
// Удельное сопротивление: MΩ·cm = 1 / EC(µS/cm).
// Проверка: ультрачистая вода 0,055 µS/cm → 18,2 MΩ·cm — сходится
function resFromEC(ec) { return +(1 / ec).toPrecision(3); }

function deriveFromEC(ec) {
  if (!isFinite(ec) || ec <= 0) return {};
  return {
    tds: Math.round(ec * TDS_FACTOR),
    salt: +(ec * TDS_FACTOR / 10000).toFixed(2),
    res: resFromEC(ec)
  };
}

function deriveFromTDS(tds) {
  if (!isFinite(tds) || tds <= 0) return {};
  const ec = tds / TDS_FACTOR;
  return {
    ec: Math.round(ec),
    salt: +(tds / 10000).toFixed(2),
    res: resFromEC(ec)
  };
}

/* ------------------------------------------------------------
   Взаимные проверки: расходятся ли показания между собой
   Ловит нерабочий или несоткалиброванный прибор
   ------------------------------------------------------------ */
function crossChecks(values) {
  const out = [];
  const { ec, tds, res, salt, temp, ph, orp, h2 } = values;
  const has = v => v !== null && v !== undefined && !Number.isNaN(v);

  // EC ↔ TDS должны быть связаны коэффициентом ~0.5
  if (has(ec) && has(tds) && ec > 0) {
    const k = tds / ec;
    if (k < 0.35 || k > 0.85) {
      out.push({
        level: 'warn',
        title: 'EC и TDS не согласуются между собой',
        text: `При EC ${fmtNum(ec)} µS/cm ожидается TDS около ${fmtNum(Math.round(ec * TDS_FACTOR))} ppm, а введено ${fmtNum(tds)} ppm. Эти величины прибор считает одна из другой — расхождение означает ошибку ввода или сбитую калибровку.`
      });
    }
  }

  // MΩ ↔ EC: сопротивление обратно проводимости.
  // Проверяем только когда ожидаемое значение прибор вообще способен показать:
  // ниже 0,01 MΩ·cm он упирается в собственный предел, и расхождение мнимое
  if (has(res) && has(ec) && ec > 0 && res > 0) {
    const expected = 1 / ec;
    if (expected >= PARAMS.res.min) {
      const ratio = res / expected;
      if (ratio < 0.5 || ratio > 2) {
        out.push({
          level: 'warn',
          title: 'Сопротивление не соответствует электропроводности',
          text: `При EC ${fmtNum(ec)} µS/cm сопротивление должно быть около ${expected.toPrecision(3)} MΩ·cm, а введено ${fmtNum(res)}. Эти величины обратны друг другу, так что одно из двух значений неверно.`
        });
      }
    }
  }

  // Солёность ↔ TDS
  if (has(salt) && has(tds) && tds > 0) {
    const expected = tds / 10000;
    if (salt > expected * 3 + 0.02) {
      out.push({
        level: 'warn',
        title: 'Солёность выше, чем допускает общая минерализация',
        text: 'Солёность не может превышать общее количество растворённых веществ — проверьте оба показания.'
      });
    }
  }

  // Температура вне рабочего диапазона электрода
  if (has(temp) && (temp < 5 || temp > 40)) {
    out.push({
      level: 'warn',
      title: 'Температура за пределами точного измерения',
      text: `При ${fmtNum(temp)} °C автокомпенсация работает хуже, а pH-электрод даёт увеличенную погрешность. Дайте пробе принять комнатную температуру и замерьте повторно.`
    });
  }

  // Заявленный водород без отрицательного ОВП — физически несогласованно
  if (has(h2) && h2 > 300 && has(orp) && orp > 0) {
    out.push({
      level: 'warn',
      title: 'Водород показан при положительном ОВП',
      text: `Растворённый водород всегда уводит ОВП в минус. H₂ ${fmtNum(h2)} ppb при ОВП ${fmtNum(orp)} мВ — сочетание невозможное. У приборов этого класса H₂ не измеряется отдельным сенсором, а пересчитывается из ОВП, поэтому такое расхождение обычно означает сбой или подмену режима.`
    });
  }

  // Пересыщение: при атмосферном давлении вода удерживает около 1600 ppb H₂
  if (has(h2) && h2 > 1700) {
    out.push({
      level: 'warn',
      title: 'Водорода больше, чем вода может удержать',
      text: `При атмосферном давлении предел растворимости H₂ — около 1600 ppb (1,6 мг/л при 20 °C). Значение ${fmtNum(h2)} ppb достижимо только под избыточным давлением и быстро спадает. На бытовом приборе это почти всегда артефакт пересчёта из ОВП.`
    });
  }

  // Крайние значения pH в бытовой воде
  if (has(ph) && (ph < 4 || ph > 10)) {
    out.push({
      level: 'warn',
      title: 'Нетипичное значение pH',
      text: 'Такой pH для бытовой воды почти не встречается. Промойте электрод, проверьте калибровку по буферным растворам и замерьте заново.'
    });
  }

  return out;
}

/* ------------------------------------------------------------
   Итоговая оценка
   ------------------------------------------------------------ */
function evaluateAll(values, profile) {
  const results = {};
  PARAM_ORDER.forEach(id => {
    results[id] = evaluateParam(id, values[id], profile);
  });

  const scored = Object.values(results).filter(r => r.score !== null && r.weight > 0);
  const measured = Object.values(results).filter(r => r.status !== STATUS.EMPTY);

  let total = null, verdict = null;

  if (scored.length) {
    const sumW = scored.reduce((s, r) => s + r.weight, 0);
    total = Math.round(scored.reduce((s, r) => s + r.score * r.weight, 0) / sumW);

    // Ключевой параметр вне норматива не даёт поставить высокую оценку:
    // средний балл не должен «размывать» нарушение норматива хорошими соседями
    const critBad = scored.filter(r => r.crit && r.status === STATUS.BAD);
    const anyBad  = scored.filter(r => r.status === STATUS.BAD);
    const warns   = scored.filter(r => r.status === STATUS.WARN);
    if (critBad.length) total = Math.min(total, 50);
    else if (anyBad.length) total = Math.min(total, 70);

    verdict = verdictFor(total, critBad, anyBad, warns);
  }

  // Полнота: сколько значимых для профиля параметров заполнено
  const relevant = PARAM_ORDER.filter(id => (profile.ranges[id]?.weight || 0) > 0);
  const filled = relevant.filter(id => results[id].status !== STATUS.EMPTY);

  return {
    results,
    total,
    verdict,
    checks: crossChecks(values),
    coverage: { filled: filled.length, total: relevant.length, missing: relevant.filter(id => results[id].status === STATUS.EMPTY) },
    measuredCount: measured.length
  };
}

function verdictFor(score, critBad, anyBad, warns) {
  const names = rs => rs.map(r => r.spec.name).join(', ');

  if (critBad.length) {
    const many = critBad.length > 1;
    return {
      key: 'bad', label: 'Требует вмешательства',
      text: `${names(critBad)} — вне норматива. ${many ? 'Это ключевые показатели' : 'Это ключевой показатель'} для выбранного сценария, поэтому итог ограничен независимо от остальных.`
    };
  }
  if (anyBad.length) {
    return {
      key: 'bad', label: 'Есть нарушения',
      text: `Вне допустимого коридора: ${names(anyBad)}.`
    };
  }
  // «Отличное» — только когда пограничных значений нет вовсе: средний балл
  // легко перекрывает одно отклонение хорошими соседями, и вывод получался бы неверным
  if (warns.length) {
    const good = score >= 78;
    return {
      key: good ? 'good' : 'warn',
      label: good ? 'Хорошее состояние' : 'Есть замечания',
      text: `Норматив соблюдён. У границы оптимума: ${names(warns)}.`
    };
  }
  return { key: 'ideal', label: 'Отличное состояние', text: 'Все измеренные показатели в оптимальном коридоре.' };
}

/* ------------------------------------------------------------
   Рекомендации — собираются из отклонившихся параметров

   Часть показаний — это одно и то же измерение в разных единицах:
   TDS, SALT, MΩ, S.G. и Fertility прибор считает из EC, а H₂ — из ОВП.
   Пять отдельных советов по одному факту только мешают, поэтому каждая
   группа сворачивается в один пункт по самому весомому в профиле параметру.
   ------------------------------------------------------------ */
const REC_GROUPS = [
  ['tds', 'ec', 'salt', 'res', 'sg', 'fert'],   // всё, что считается из EC
  ['orp', 'h2']                                  // H₂ вычисляется из ОВП
];

function buildRecommendations(evalResult) {
  const raw = [];

  PARAM_ORDER.forEach(id => {
    const r = evalResult.results[id];
    if (!r || (r.status !== STATUS.BAD && r.status !== STATUS.WARN)) return;
    if (!r.side) return;

    const tip = r.side === 'low' ? r.rule.tipLow : r.rule.tipHigh;
    const why = r.side === 'low' ? r.rule.low : r.rule.high;
    if (!why && !tip) return;

    raw.push({
      paramId: id,
      priority: r.status === STATUS.BAD ? (r.crit ? 0 : 1) : 2,
      status: r.status,
      weight: r.weight || 0,
      side: r.side,
      title: `${r.spec.name} ${r.side === 'low' ? 'ниже' : 'выше'} нормы — ${fmtValue(r.value, r.spec)}`,
      why: why || '',
      tip: tip || ''
    });
  });

  // Сворачиваем каждую группу до одного представителя
  let recs = raw;
  REC_GROUPS.forEach(ids => {
    const group = recs.filter(x => ids.includes(x.paramId));
    if (group.length < 2) return;
    const best = group.slice().sort((a, b) =>
      b.weight - a.weight ||
      ids.indexOf(a.paramId) - ids.indexOf(b.paramId)
    )[0];
    best.also = group.filter(x => x !== best).map(x => PARAMS[x.paramId].name);
    recs = recs.filter(x => !ids.includes(x.paramId) || x === best);
  });

  // Если явных нарушений нет, показываем пограничные — иначе не оставляем ничего
  const bad = recs.filter(x => x.status === STATUS.BAD);
  const list = bad.length ? bad : recs;

  return list.sort((a, b) => a.priority - b.priority);
}

/* ------------------------------------------------------------
   Форматирование
   ------------------------------------------------------------ */
function fmtNum(v) {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 }).format(v);
}

function fmtValue(v, spec) {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  const n = new Intl.NumberFormat('ru-RU', {
    minimumFractionDigits: spec.decimals,
    maximumFractionDigits: spec.decimals
  }).format(v);
  return spec.unit ? `${n} ${spec.unit}` : n;
}

function fmtRange(range, spec) {
  if (!range) return '—';
  const f = v => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: spec.decimals }).format(v);
  const u = spec.unit ? ' ' + spec.unit : '';
  // Односторонние коридоры читаются лучше как «до X» / «от X»
  if (range[0] <= spec.min) return `до ${f(range[1])}${u}`;
  if (range[1] >= spec.max) return `от ${f(range[0])}${u}`;
  // При отрицательной границе тире сливается с минусом: «-50–250» нечитаемо
  if (range[0] < 0) return `от ${f(range[0])} до ${f(range[1])}${u}`;
  return `${f(range[0])}–${f(range[1])}${u}`;
}

/* ------------------------------------------------------------
   Домен шкалы для визуализации: коридор + запас, значение всегда видно
   ------------------------------------------------------------ */
// Округление границ шкалы до «человеческих» чисел: 4,95 и 1333 на подписях
// выглядят как ошибка, хотя это просто арифметика от ширины коридора
function niceBound(v, step, dir) {
  if (!isFinite(v)) return v;
  const f = dir < 0 ? Math.floor : Math.ceil;
  return +(f(v / step) * step).toPrecision(12);
}

function niceStep(span) {
  // Делитель 10, а не 4: крупный шаг слишком сильно раздувал шкалу
  // и коридор нормы визуально сжимался в узкую полоску
  const raw = span / 10;
  const mag = Math.pow(10, Math.floor(Math.log10(Math.abs(raw) || 1)));
  const n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag;
}

function scaleDomain(rule, spec, value) {
  const ok = rule.ok || rule.ideal;
  if (!ok) return null;

  const width = ok[1] - ok[0];
  const pad = Math.max(width * 0.35, width === 0 ? 1 : 0);

  let lo = Math.max(spec.min, ok[0] - pad);
  let hi = Math.min(spec.max, ok[1] + pad);

  if (value !== null && value !== undefined && !Number.isNaN(value)) {
    const margin = (hi - lo) * 0.08;
    if (value < lo) lo = Math.max(spec.min, value - margin);
    if (value > hi) hi = Math.min(spec.max, value + margin);
  }
  if (hi <= lo) hi = lo + 1;

  const step = niceStep(hi - lo);
  const nlo = Math.max(spec.min, niceBound(lo, step, -1));
  const nhi = Math.min(spec.max, niceBound(hi, step, +1));

  // Округление не должно вытолкнуть значение или коридор за пределы шкалы
  const safeLo = Math.min(nlo, lo, value ?? lo);
  const safeHi = Math.max(nhi, hi, value ?? hi);
  return [safeLo, safeHi];
}

function pctIn(domain, v) {
  return Math.max(0, Math.min(100, ((v - domain[0]) / (domain[1] - domain[0])) * 100));
}
