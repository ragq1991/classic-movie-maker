'use strict';
/* Интерфейс эффектов и переходов: диалоги, ячейки перехода на раскадровке и шкале. */

/** Миниатюра перехода: наведите курсор, чтобы увидеть анимацию. */
function transPreview(kind, w = 88, h = 60) {
  const box = el('div', 'tprev');
  box.style.width = w + 'px'; box.style.height = h + 'px';
  const a = el('div', 'lay tA', 'A'), b = el('div', 'lay tB', 'B'), ov = el('div', 'tov');
  [a, b].forEach((n) => { n.style.lineHeight = h + 'px'; n.style.fontSize = Math.round(h / 2.6) + 'px'; });
  box.append(a, b, ov);
  const set = (p) => {
    const st = transitionStyle(kind, p);
    paintBox(a, st.lower, st.top === 'lower' ? 2 : 1);
    paintBox(b, st.upper, st.top === 'lower' ? 1 : 2);
    paintOverlay(ov, st.overlay);
    paintUnder(box, st.under);
  };
  set(0.4);
  let raf = 0;
  box.addEventListener('mouseenter', () => {
    const t0 = performance.now();
    const f = (n) => { set(((n - t0) / 1500) % 1); raf = requestAnimationFrame(f); };
    raf = requestAnimationFrame(f);
  });
  box.addEventListener('mouseleave', () => { cancelAnimationFrame(raf); set(0.4); });
  return box;
}
function trCell(c) {
  const d = el('div', 'sb-tr');
  d.dataset.trclip = c.id;
  d.title = `${transitionName(c.transition.kind)}\nДлительность: ${c.transition.duration.toFixed(1)} с\nДвойной щелчок — изменить`;
  d.append(transPreview(c.transition.kind, 44, 32));
  return d;
}
function trBlock(c) {
  const b = el('div', 'ttr', transitionName(c.transition.kind));
  b.dataset.trclip = c.id;
  b.style.left = c.start * pps() + 'px';
  b.style.width = Math.max(4, c.transition.duration * pps()) + 'px';
  b.title = `${transitionName(c.transition.kind)}\nДлительность: ${c.transition.duration.toFixed(1)} с\nДвойной щелчок — изменить`;
  return b;
}
const fxBadge = (c) => ((c.effects || []).length ? el('span', 'fxb', 'fx') : null);

/* ---------- эффекты ---------- */
const selectedVideoIds = () => [...selClips].filter((id) => { const c = clipById(id); return c && c.track === 'video'; });

function showEffects() {
  const ids = selectedVideoIds();
  if (!ids.length) { status('Выберите видеоклипы или изображения на раскадровке или шкале.'); return; }
  const first = clipById(ids[0]);
  let draft = (first.effects || []).map((e) => ({ ...e }));
  Player.showProject();
  setPlayhead(first.start + Math.min(cdur(first) / 2, 1));

  const body = el('div', 'fxd');
  const lib = el('div', 'fx-lib'), list = el('div', 'fx-list');
  const col = (title, n) => { const c = el('div', 'fx-col'); c.append(el('div', 'fx-h', title), n); return c; };
  body.append(col('Эффекты', lib), col(ids.length > 1 ? `Применённые (клипов: ${ids.length})` : 'Применённые, по порядку', list));
  const preview = () => Player.previewFx(ids, draft.map((e) => ({ ...e })));
  const redraw = () => { render(); preview(); };

  function render() {
    lib.textContent = ''; list.textContent = '';
    EFFECTS.forEach((d) => {
      const b = el('button', 'fx-add', d.name);
      b.disabled = draft.some((e) => e.kind === d.id);
      b.onclick = () => { draft.push(newEffect(d.id)); redraw(); };
      lib.append(b);
    });
    if (!draft.length) list.append(el('p', 'empty', 'Эффектов нет. Выберите эффект слева.'));
    draft.forEach((e, i) => {
      const d = effectDef(e.kind), row = el('div', 'fx-row');
      const top = el('div', 'fx-top'); top.append(el('span', 'fx-n', d.name));
      const mv = (delta) => { const j = i + delta; if (j < 0 || j >= draft.length) return; [draft[i], draft[j]] = [draft[j], draft[i]]; redraw(); };
      [['\u25B2', 'Выше', () => mv(-1)], ['\u25BC', 'Ниже', () => mv(1)], ['\u2715', 'Убрать', () => { draft.splice(i, 1); redraw(); }]].forEach(([g, t, f]) => {
        const b = el('button', 'fx-b', g); b.title = t; b.onclick = f; top.append(b);
      });
      row.append(top);
      if (d.choices) {
        const s = el('select');
        d.choices.forEach((v) => { const o = el('option', null, `${v}°`); o.value = v; if (v === e.amount) o.selected = true; s.append(o); });
        s.onchange = () => { e.amount = +s.value; preview(); };
        row.append(s);
      } else if (!d.fixed) {
        const r = el('input'); r.type = 'range'; r.min = d.min; r.max = d.max; r.step = d.step || 1; r.value = e.amount;
        const v = el('span', 'fx-v', `${e.amount}${d.unit}`);
        r.oninput = () => { e.amount = +r.value; v.textContent = `${e.amount}${d.unit}`; preview(); };
        const line = el('div', 'fx-line'); line.append(r, v); row.append(line);
      }
      list.append(row);
    });
  }
  render(); preview();
  dialog(ids.length > 1 ? `Эффекты видео (клипов: ${ids.length})` : 'Эффекты видео', body, [
    { label: 'Убрать все', onClick: () => { draft = []; redraw(); return false; } },
    { label: 'OK', primary: true, onClick: () => { api('clips_effects', { ids, effects: draft }); } },
    { label: 'Отмена' },
  ], () => Player.clearFx());
}

/* ---------- переходы ---------- */
function showTransitions(clipId) {
  const vs = videoClips();
  const want = clipId != null ? [clipId] : selectedVideoIds();
  const ids = want.filter((id) => vs.findIndex((c) => c.id === id) > 0);
  if (!ids.length) { status('Переход ставится перед клипом: выберите клип, у которого есть предыдущий.'); return; }
  const first = clipById(ids[0]);
  let kind = first.transition ? first.transition.kind : 'fade';
  const body = el('div', 'trd');
  body.append(el('div', 'tr-info', `Переход перед клипом «${mediaOf(first).name}»${ids.length > 1 ? ` и ещё ${ids.length - 1}` : ''}. Клипы перекрываются на время перехода.`));
  const grid = el('div', 'tr-grid');
  const cards = TRANSITIONS.map((t) => {
    const c = el('div', 'tcard' + (t.id === kind ? ' sel' : '')); c.title = t.name;
    c.append(transPreview(t.id), el('div', 'tname', t.name));
    c.onclick = () => { kind = t.id; cards.forEach((x, i) => x.classList.toggle('sel', TRANSITIONS[i].id === kind)); };
    grid.append(c);
    return c;
  });
  const dur = el('input'); dur.type = 'number'; dur.min = '0.1'; dur.max = '10'; dur.step = '0.1';
  dur.value = String(first.transition ? first.transition.duration : DEFAULT_TRANSITION);
  dur.style.cssText = 'width:70px;font:inherit';
  const dl = el('label'); dl.style.cssText = 'display:flex;align-items:center;gap:8px;margin-top:8px';
  dl.append(el('span', null, 'Продолжительность, с:'), dur);
  body.append(grid, dl, el('div', 'tr-note', 'Не больше половины более короткого из двух клипов.'));
  dialog('Переходы', body, [
    { label: 'Применить', primary: true, onClick: () => {
      const d = parseFloat(dur.value);
      if (!(d > 0)) { status('Введите продолжительность перехода.'); return false; }
      api('transitions_set', { ids, kind, duration: d }).then((p) => {
        const c = p && clipById(ids[0]);
        if (c && c.transition && Math.abs(c.transition.duration - d) > 0.05) status(`Продолжительность ограничена до ${c.transition.duration.toFixed(1)} с.`);
      });
    } },
    { label: 'Удалить переход', onClick: () => { api('transitions_set', { ids, kind: null, duration: 1 }); } },
    { label: 'Отмена' },
  ]);
}

/* ---------- титры ---------- */
const PLACEMENTS = [['start', 'В начале фильма'], ['before', 'Перед выбранным клипом'], ['overlay', 'Поверх видео (с позиции указателя)'], ['after', 'После выбранного клипа'], ['end', 'В конце фильма']];

function showTitles(editId) {
  const editing = editId != null ? clipById(editId) : null;
  if (editId != null && (!editing || !editing.title)) return;
  const sel = videoClips().filter((c) => selClips.has(c.id));
  const p0 = TITLE_PRESETS[0];
  let spec = editing ? { ...editing.title } : { ...TITLE_BASE, ...p0.s, text: p0.sample };
  let dur = editing ? cdur(editing) : p0.dur;
  let place = editing ? (editing.track === 'titles' ? 'overlay' : 'start') : p0.place;
  const body = el('div', 'ttd'), form = el('div', 'tt-form'), side = el('div', 'tt-side');
  body.append(form, side);
  const prev = el('div', 'ttprev'), pv = el('div', 'tt'), pt = el('input');
  prev.append(el('div', 'ttbg'), pv);
  pt.type = 'range'; pt.min = 0; pt.step = 0.05; pt.style.width = '100%';
  side.append(el('div', 'fx-h', 'Предварительный просмотр'), prev, pt, el('div', 'tr-note', 'Ползунок — момент показа, чтобы проверить анимацию.'));
  const draw = () => {
    pt.max = String(dur);
    const t = clamp(+pt.value, 0, dur);
    renderTitle(pv, spec, t, dur, { w: prev.clientWidth || 320, h: prev.clientHeight || 180 }, place !== 'overlay');
    prev.classList.toggle('over', place === 'overlay');
  };
  pt.oninput = draw;
  const field = (label, input) => { const l = el('label'); l.append(el('span', null, label), input); form.append(l); return input; };
  const select = (opts, val, f) => { const s = el('select'); opts.forEach(([v, n]) => { const o = el('option', null, n); o.value = v; s.append(o); }); s.value = val; s.onchange = () => f(s.value); return s; };
  const num = (val, min, max, step, f) => { const i = el('input'); i.type = 'number'; i.min = min; i.max = max; i.step = step; i.value = val; i.style.cssText = 'width:80px;font:inherit'; i.oninput = () => { const v = parseFloat(i.value); if (v > 0) f(v); }; return i; };
  const check = (val, f) => { const c = el('input'); c.type = 'checkbox'; c.checked = val; c.onchange = () => f(c.checked); return c; };
  const color = (val, f) => { const c = el('input'); c.type = 'color'; c.value = val; c.oninput = () => f(c.value); return c; };

  const ctl = {};
  const presetSel = select([['', '— выберите стиль —'], ...TITLE_PRESETS.map((p) => [p.id, p.name])], '', (id) => {
    const p = TITLE_PRESETS.find((x) => x.id === id);
    if (!p) return;
    const text = spec.text.trim() && !TITLE_PRESETS.some((x) => x.sample === spec.text) ? spec.text : p.sample; // текст пользователя сохраняется, образец заменяется
    spec = { ...TITLE_BASE, ...p.s, text };
    dur = p.dur;
    if (!editing) place = p.place;
    sync();
  });
  field('Готовый стиль', presetSel);
  if (!editing) { ctl.place = field('Размещение', select(PLACEMENTS, place, (v) => { place = v; draw(); })); }
  const text = el('textarea'); text.rows = 4; text.value = spec.text; text.maxLength = 2000; text.style.cssText = 'width:100%;font:inherit;resize:vertical';
  text.oninput = () => { spec.text = text.value; draw(); };
  field('Текст', text);
  ctl.font = field('Шрифт', select(FONTS.map((f) => [f, f]), FONTS.includes(spec.font) ? spec.font : 'Arial', (v) => { spec.font = v; draw(); }));
  ctl.size = field('Размер, % высоты', num(spec.size, 2, 40, 0.5, (v) => { spec.size = clamp(v, 2, 40); draw(); }));
  ctl.color = field('Цвет текста', color(spec.color, (v) => { spec.color = v; draw(); }));
  const st = el('span'); ctl.bold = check(spec.bold, (v) => { spec.bold = v; draw(); }); ctl.italic = check(spec.italic, (v) => { spec.italic = v; draw(); });
  st.append(ctl.bold, ' жирный  ', ctl.italic, ' курсив'); field('Начертание', st);
  ctl.align = field('Выравнивание', select([['left', 'По левому краю'], ['center', 'По центру'], ['right', 'По правому краю']], spec.align, (v) => { spec.align = v; draw(); }));
  ctl.vPos = field('Положение', select([['top', 'Вверху'], ['middle', 'В центре'], ['bottom', 'Внизу']], spec.vPos, (v) => { spec.vPos = v; draw(); }));
  ctl.bg = field('Цвет фона', color(spec.bgColor, (v) => { spec.bgColor = v; draw(); }));
  const op = el('input'); op.type = 'range'; op.min = 0; op.max = 100; op.value = Math.round(spec.bgOpacity * 100); op.oninput = () => { spec.bgOpacity = op.value / 100; draw(); };
  ctl.op = field('Непрозрачность фона', op);
  ctl.dur = field('Продолжительность, с', num(dur, 0.1, 3600, 0.5, (v) => { dur = v; draw(); }));
  ctl.ain = field('Появление', select(ANIMS_IN, spec.animIn, (v) => { spec.animIn = v; draw(); }));
  ctl.aout = field('Исчезновение', select(ANIMS_OUT, spec.animOut, (v) => { spec.animOut = v; draw(); }));
  ctl.adur = field('Длительность анимации, с', num(spec.animDur, 0.1, 3, 0.1, (v) => { spec.animDur = clamp(v, 0.1, 3); draw(); }));
  ctl.scroll = field('Прокрутка (финальные титры)', check(spec.scroll, (v) => { spec.scroll = v; draw(); }));
  function sync() { // после выбора готового стиля
    text.value = spec.text; ctl.font.value = FONTS.includes(spec.font) ? spec.font : 'Arial'; ctl.size.value = spec.size; ctl.color.value = spec.color;
    ctl.bold.checked = spec.bold; ctl.italic.checked = spec.italic; ctl.align.value = spec.align; ctl.vPos.value = spec.vPos; ctl.bg.value = spec.bgColor;
    op.value = Math.round(spec.bgOpacity * 100); ctl.dur.value = dur; ctl.ain.value = spec.animIn; ctl.aout.value = spec.animOut; ctl.adur.value = spec.animDur;
    ctl.scroll.checked = spec.scroll; if (ctl.place) ctl.place.value = place;
    pt.value = String(dur / 2); draw();
  }
  pt.value = String(dur / 2);
  dialog(editing ? 'Изменить титры' : 'Создание титров', body, [
    { label: 'OK', primary: true, onClick: () => {
      if (!spec.text.trim()) { status('Введите текст титров.'); return false; }
      if (editing) { api('title_update', { id: editing.id, title: spec, duration: dur }); return; }
      let refId = null;
      if (place === 'before' || place === 'after') {
        if (!sel.length) { status('Выберите клип на раскадровке или шкале, рядом с которым нужны титры.'); return false; }
        refId = (place === 'before' ? sel[0] : sel[sel.length - 1]).id;
      }
      const before = new Set(allClips().map((c) => c.id));
      api('title_add', { placement: place, refId, at: playhead, duration: dur, title: spec }).then((r) => {
        const nc = r && allClips().find((c) => !before.has(c.id));
        if (nc) { selClips = new Set([nc.id]); paintClipSel(); setPlayhead(nc.start); }
      });
    } },
    { label: 'Отмена' },
  ]);
  requestAnimationFrame(draw);
}

function initFx() {
  const pick = (e) => { const n = e.target.closest('[data-trclip]'); if (n) { selClips = new Set([+n.dataset.trclip]); paintClipSel(); } };
  const open = (e) => { const n = e.target.closest('[data-trclip]'); if (n) showTransitions(+n.dataset.trclip); };
  const dblTitle = (e) => { const n = e.target.closest('[data-clip]'); const c = n && clipById(+n.dataset.clip); if (c && c.title) { e.stopImmediatePropagation(); showTitles(c.id); } };
  ['#tl-inner', '#storyboard'].forEach((s) => $(s).addEventListener('dblclick', dblTitle, true));
  ['#tl-inner', '#storyboard'].forEach((s) => { $(s).addEventListener('pointerdown', pick); $(s).addEventListener('dblclick', open); });
}
