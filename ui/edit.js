'use strict';
/* Монтаж: раскадровка, временная шкала, операции над клипами. Данные и логика — в Rust (project.timeline). */

const TRACKS = [
  { id: 'video', label: 'Видео' }, { id: 'trans', label: 'Переходы' }, { id: 'audio', label: 'Аудио / музыка' },
  { id: 'audio2', label: 'Доп. аудио' }, { id: 'titles', label: 'Титры' },
];
const LABEL_W = 112, MIN_EXTENT = 600, SNAP_PX = 8, MIN_CLIP = 0.1;
let selClips = new Set();
let clipboard = [];
let focusArea = 'media';

const allClips = () => project.timeline.clips;
const videoClips = () => allClips().filter((c) => c.track === 'video');
const clipById = (id) => allClips().find((c) => c.id === id);
const titleMedia = (c) => ({ id: 0, kind: 'title', name: titleLabel(c.title), duration: null, width: project.video.width, height: project.video.height });
const mediaOf = (c) => (c.title ? titleMedia(c) : project.media.find((m) => m.id === c.mediaId));
const cdur = (c) => c.outPoint - c.inPoint;
const cend = (c) => c.start + cdur(c);
const totalDuration = () => allClips().reduce((m, c) => Math.max(m, cend(c)), 0);
const pps = () => settings.timelineZoom;
const compat = (track, kind) => (track === 'video' ? kind === 'video' || kind === 'image' : track === 'titles' ? false : kind === 'audio');
const kindOf = (mediaId) => project.media.find((m) => m.id === mediaId)?.kind;

const fmtTime = (t) => {
  const cs = Math.floor(t * 100 + 1e-6);
  const h = Math.floor(cs / 360000), m = Math.floor(cs / 6000) % 60, s = Math.floor(cs / 100) % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
};
const fmtShort = (t) => `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
const fmtClip = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

function renderEditor() {
  const ids = new Set(allClips().map((c) => c.id));
  selClips = new Set([...selClips].filter((i) => ids.has(i)));
  renderStoryboard();
  renderTimeline();
  updateHistoryUI();
  Player.onProjectChanged();
}
function updateHistoryUI() {
  const h = project.history;
  const u = $('[data-act=undo]'), r = $('[data-act=redo]');
  u.disabled = !h.canUndo; r.disabled = !h.canRedo;
  u.title = h.canUndo ? `Отменить: ${h.undoLabel}` : 'Нечего отменять';
  r.title = h.canRedo ? `Повторить: ${h.redoLabel}` : 'Нечего повторять';
}
function paintClipSel() {
  document.querySelectorAll('[data-clip]').forEach((n) => n.classList.toggle('sel', selClips.has(+n.dataset.clip)));
}
function selectClip(id, e) {
  if (e.ctrlKey || e.metaKey) { selClips.has(id) ? selClips.delete(id) : selClips.add(id); }
  else if (!selClips.has(id)) selClips = new Set([id]);
  paintClipSel();
}

/* ---------- раскадровка ---------- */
function clipThumb(c) {
  const m = mediaOf(c), t = el('div', 'thumb'), u = c.title ? null : thumbs.get(m.id);
  if (c.title) { t.style.background = hexRgba(c.title.bgColor, 1); const a = el('span', 'tt-ico', 'Aa'); a.style.color = c.title.color; t.append(a); }
  else if (u) { const i = new Image(); i.src = u; i.draggable = false; t.append(i); }
  else t.innerHTML = `<svg><use href="#i-${KIND_ICON[m.kind]}"/></svg>`;
  return t;
}
function renderStoryboard() {
  const box = $('#storyboard');
  box.textContent = '';
  const vs = videoClips();
  if (!vs.length) { box.append(el('p', 'empty', 'Раскадровка пуста. Перетащите сюда видео или изображения из коллекции.')); return; }
  const row = el('div', 'sb-row');
  vs.forEach((c, i) => {
    const m = mediaOf(c);
    const cell = el('div', 'sb-cell' + (selClips.has(c.id) ? ' sel' : ''));
    cell.dataset.clip = c.id; cell.dataset.media = m.id;
    cell.title = `${c.title ? 'Титры: ' : ''}${m.name}\nДлительность: ${fmtClip(cdur(c))}`;
    const ab = audioBadge(c);
    if (c.transition) row.append(trCell(c));
    const t = clipThumb(c); t.append(el('span', 'sb-num', String(i + 1)));
    const fb = fxBadge(c); if (fb) t.append(fb);
    if (ab) { ab.style.top = 'auto'; ab.style.bottom = '2px'; t.append(ab); }
    cell.append(t, el('div', 'cname', m.name), el('div', 'sb-dur', fmtClip(cdur(c))));
    row.append(cell);
  });
  box.append(row);
}

/* ---------- временная шкала ---------- */
function clipBlock(c) {
  const m = mediaOf(c);
  const b = el('div', `tclip ${c.track === 'video' ? 'v' : 'a'}${m.kind === 'image' ? ' img' : ''}${selClips.has(c.id) ? ' sel' : ''}`);
  b.dataset.clip = c.id; b.dataset.media = m.id;
  if (c.title) b.classList.add('t');
  b.style.left = c.start * pps() + 'px';
  b.style.width = Math.max(4, cdur(c) * pps()) + 'px';
  b.title = `${m.name}\nНачало: ${fmtTime(c.start)}\nДлительность: ${fmtClip(cdur(c))}`;
  if (m.kind === 'audio') b.append(waveCanvas(c, m));
  b.append(el('i', 'h l'), el('span', 'tname', m.name), el('i', 'h r'));
  const fb = fxBadge(c); if (fb) b.append(fb);
  const ab = audioBadge(c); if (ab) { ab.style.right = fb ? '26px' : '8px'; b.append(ab); }
  return b;
}
function renderTimeline() {
  const inner = $('#tl-inner');
  const zoom = pps(), extent = Math.max(MIN_EXTENT, Math.ceil(totalDuration()) + 120), width = extent * zoom;
  inner.textContent = '';
  inner.style.width = LABEL_W + width + 'px';

  const ruler = el('div', 'row ruler');
  ruler.append(el('div', 'lab', 'Время'));
  const rl = el('div', 'lane');
  rl.style.width = width + 'px';
  const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300];
  const step = steps.find((s) => s * zoom >= 70) || 300;
  const minor = step >= 10 ? step / 5 : 0;
  for (let t = 0; t <= extent; t += minor || step) {
    const big = t % step === 0;
    const tick = el('i', 'tick' + (big ? ' big' : ''));
    tick.style.left = t * zoom + 'px';
    rl.append(tick);
    if (big) { const l = el('span', 'tick-l', fmtShort(t)); l.style.left = t * zoom + 'px'; rl.append(l); }
  }
  const seek = (e) => setPlayhead((e.clientX - rl.getBoundingClientRect().left) / zoom);
  rl.addEventListener('pointerdown', (e) => {
    rl.setPointerCapture(e.pointerId);
    seek(e);
    const up = () => { rl.removeEventListener('pointermove', seek); rl.removeEventListener('pointerup', up); };
    rl.addEventListener('pointermove', seek);
    rl.addEventListener('pointerup', up);
  });
  ruler.append(rl);
  inner.append(ruler);

  TRACKS.forEach((t) => {
    const r = el('div', 'row');
    r.append(el('div', 'lab', t.label));
    const l = el('div', 'lane');
    l.style.width = width + 'px';
    if (t.id === 'audio' || t.id === 'audio2') r.classList.add('tall');
    if (['video', 'audio', 'audio2', 'titles'].includes(t.id)) {
      l.dataset.track = t.id;
      allClips().filter((c) => c.track === t.id).forEach((c) => l.append(clipBlock(c)));
    }
    if (t.id === 'trans') allClips().filter((c) => c.track === 'video' && c.transition).forEach((c) => l.append(trBlock(c)));
    r.append(l);
    inner.append(r);
  });
  const ph = el('div'); ph.id = 'playhead';
  inner.append(ph);
  placePlayhead();
}
function placePlayhead() { const ph = $('#playhead'); if (ph) ph.style.left = LABEL_W + playhead * pps() + 'px'; }
/** internal=true: вызывает сам плеер (не перематывать повторно). */
function setPlayhead(t, internal) {
  playhead = Math.max(0, t); placePlayhead(); updateTime();
  if (!internal) Player.seek(playhead);
}

/* ---------- перетаскивание ---------- */
function dragSession(e, h, threshold = 5) {
  const sx = e.clientX, sy = e.clientY;
  let started = false;
  const move = (ev) => {
    if (!started) { if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < threshold) return; started = true; h.onStart?.(ev); }
    h.onMove(ev, ev.clientX - sx, ev.clientY - sy);
  };
  const up = (ev) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    h.onEnd(started, ev);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}
function makeGhost(text) { const g = el('div', 'ghost', text); document.body.append(g); return g; }
const moveGhost = (g, ev) => { g.style.left = ev.clientX + 12 + 'px'; g.style.top = ev.clientY + 12 + 'px'; };
function showHint(x, top, h) {
  let m = $('#drophint');
  if (!m) { m = el('div'); m.id = 'drophint'; document.body.append(m); }
  Object.assign(m.style, { left: x - 1 + 'px', top: top + 'px', height: h + 'px', display: 'block' });
}
function hideHint() { const m = $('#drophint'); if (m) m.style.display = 'none'; }

function snapPoint(t, excl) {
  const th = SNAP_PX / pps();
  let best = null, bd = th;
  const pts = [0, playhead];
  allClips().forEach((c) => { if (!excl.has(c.id)) pts.push(c.start, cend(c)); });
  for (const p of pts) { const d = Math.abs(p - t); if (d <= bd) { bd = d; best = p; } }
  return best;
}
function snapRange(s, len, excl) {
  const a = snapPoint(s, excl), b = snapPoint(s + len, excl);
  const da = a == null ? Infinity : Math.abs(a - s), db = b == null ? Infinity : Math.abs(b - (s + len));
  if (da === Infinity && db === Infinity) return s;
  return da <= db ? a : b - len;
}

function sbSlot(x, y) {
  const cells = [...document.querySelectorAll('#storyboard .sb-cell')];
  for (let i = 0; i < cells.length; i++) {
    const r = cells[i].getBoundingClientRect();
    if (y < r.top) return i;
    if (y <= r.bottom && x < r.left + r.width / 2) return i;
  }
  return cells.length;
}
function sbHint(slot) {
  const cells = [...document.querySelectorAll('#storyboard .sb-cell')];
  if (!cells.length) { const r = $('#storyboard').getBoundingClientRect(); showHint(r.left + 14, r.top + 8, 90); return; }
  if (slot < cells.length) { const r = cells[slot].getBoundingClientRect(); showHint(r.left - 4, r.top, r.height); }
  else { const r = cells[cells.length - 1].getBoundingClientRect(); showHint(r.right + 4, r.top, r.height); }
}
const tlSlot = (t) => videoClips().filter((c) => c.start + cdur(c) / 2 < t).length;
function laneHint(lane, t) {
  const r = lane.getBoundingClientRect();
  showHint(r.left + t * pps(), r.top, r.height);
}

/** Куда попадёт материал, перетаскиваемый из коллекции. */
function dropTargetAt(x, y, ids) {
  const kinds = ids.map(kindOf);
  if (settings.viewMode === 'storyboard') {
    const r = $('#storyboard').getBoundingClientRect();
    const inside = x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    return inside && kinds.some((k) => compat('video', k)) ? { kind: 'sb', slot: sbSlot(x, y) } : null;
  }
  const lane = document.elementFromPoint(x, y)?.closest('.lane[data-track]');
  if (!lane) return null;
  const track = lane.dataset.track;
  if (!kinds.some((k) => compat(track, k))) return null;
  const t = Math.max(0, (x - lane.getBoundingClientRect().left) / pps());
  return track === 'video' ? { kind: 'lane', track, lane, slot: tlSlot(t) } : { kind: 'lane', track, lane, time: snapPoint(t, new Set()) ?? t };
}
function showDropHint(t) {
  if (t.kind === 'sb') sbHint(t.slot);
  else if (t.track === 'video') {
    const vs = videoClips();
    laneHint(t.lane, t.slot < vs.length ? vs[t.slot].start : vs.length ? cend(vs[vs.length - 1]) : 0);
  } else laneHint(t.lane, t.time);
}
function commitDrop(t, ids) {
  if (t.kind === 'sb' || t.track === 'video') return commitAdd(ids, 'video', { index: t.slot });
  return commitAdd(ids, t.track, { start: t.time });
}
async function commitAdd(mediaIds, track, { index = null, start = null } = {}) {
  const ids = mediaIds.filter((id) => compat(track, kindOf(id)));
  if (!ids.length) { status('Этот тип файлов нельзя добавить на выбранную дорожку.'); return null; }
  const prev = new Set(allClips().map((c) => c.id));
  const r = await api('clips_add', { mediaIds: ids, track, index, start });
  if (r) {
    selClips = new Set(allClips().filter((c) => !prev.has(c.id)).map((c) => c.id));
    paintClipSel();
    status(`Добавлено клипов: ${ids.length}`);
  }
  return r;
}
async function addSelectedMedia() {
  if (!selected.size) { status('Выберите материалы в коллекции.'); return; }
  const order = visibleItems().map((m) => m.id).filter((id) => selected.has(id));
  const vid = order.filter((id) => compat('video', kindOf(id))), aud = order.filter((id) => kindOf(id) === 'audio');
  if (vid.length) await commitAdd(vid, 'video');
  if (aud.length) await commitAdd(aud, 'audio');
}

function startMove(e, c, block, collapse) {
  const done = (started) => { if (!started && collapse) { selClips = new Set([c.id]); paintClipSel(); } };
  if (c.track === 'video') {
    const ids = [...selClips].filter((id) => clipById(id)?.track === 'video');
    let ghost = null, slot = null;
    dragSession(e, {
      onStart() { ghost = makeGhost(ids.length > 1 ? `Клипов: ${ids.length}` : mediaOf(c).name); },
      onMove(ev) {
        moveGhost(ghost, ev);
        const lane = document.querySelector('.lane[data-track="video"]');
        const t = (ev.clientX - lane.getBoundingClientRect().left) / pps();
        slot = tlSlot(t);
        const vs = videoClips();
        laneHint(lane, slot < vs.length ? vs[slot].start : cend(vs[vs.length - 1]));
      },
      onEnd(started) {
        ghost?.remove(); hideHint(); done(started);
        if (started && slot != null) api('clips_move_video', { ids, slot });
      },
    });
    return;
  }
  const excl = new Set([c.id]), len = cdur(c);
  let lane = block.parentElement, start = c.start;
  dragSession(e, {
    onStart() { block.classList.add('dragging'); },
    onMove(ev, dx) {
      const l2 = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.lane[data-track]');
      if (l2 && l2.dataset.track !== 'video' && l2 !== lane && (l2.dataset.track === 'titles') === (c.track === 'titles')) { lane = l2; lane.append(block); }
      start = Math.max(0, snapRange(Math.max(0, c.start + dx / pps()), len, excl));
      block.style.left = start * pps() + 'px';
    },
    async onEnd(started) {
      block.classList.remove('dragging'); done(started);
      if (started && !(await api('clip_place_audio', { id: c.id, track: lane.dataset.track, start }))) renderTimeline();
    },
  });
}

function startTrim(e, c, side, block) {
  const m = mediaOf(c), image = m.kind === 'image' || m.kind === 'title', maxOut = image ? 3600 : m.duration;
  const audio = c.track !== 'video', excl = new Set([c.id]);
  let prevEnd = 0, nextStart = Infinity;
  if (audio) allClips().filter((o) => o.track === c.track && o.id !== c.id).forEach((o) => {
    if (cend(o) <= c.start + 1e-6) prevEnd = Math.max(prevEnd, cend(o));
    if (o.start >= cend(c) - 1e-6) nextStart = Math.min(nextStart, o.start);
  });
  let tin = c.inPoint, tout = c.outPoint;
  dragSession(e, {
    onMove(ev, dx) {
      const dt = dx / pps();
      if (side === 'r') {
        let edge = cend(c) + dt;
        const sn = audio ? snapPoint(edge, excl) : null;
        if (sn != null) edge = sn;
        tout = clamp(c.inPoint + (edge - c.start), c.inPoint + MIN_CLIP, maxOut);
        if (audio) tout = Math.min(tout, c.inPoint + (nextStart - c.start));
      } else {
        let edge = c.start + dt;
        const sn = audio ? snapPoint(edge, excl) : null;
        if (sn != null) edge = sn;
        const lo = Math.max(-c.inPoint, audio ? prevEnd - c.start : -Infinity);
        const d = clamp(edge - c.start, lo, cdur(c) - MIN_CLIP);
        tin = c.inPoint + d;
        if (audio) block.style.left = (c.start + d) * pps() + 'px';
      }
      block.style.width = Math.max(4, (tout - tin) * pps()) + 'px';
    },
    async onEnd(started) {
      if (!started) return;
      if (tin === c.inPoint && tout === c.outPoint) { renderTimeline(); return; }
      if (!(await api('clip_trim', { id: c.id, inPoint: tin, outPoint: tout }))) renderTimeline();
    },
  }, 3);
}

function startSbDrag(e, c, collapse) {
  const ids = [...selClips].filter((id) => clipById(id)?.track === 'video');
  let ghost = null, slot = null;
  dragSession(e, {
    onStart() { ghost = makeGhost(ids.length > 1 ? `Клипов: ${ids.length}` : mediaOf(c).name); },
    onMove(ev) { moveGhost(ghost, ev); slot = sbSlot(ev.clientX, ev.clientY); sbHint(slot); },
    onEnd(started) {
      ghost?.remove(); hideHint();
      if (!started) { if (collapse) { selClips = new Set([c.id]); paintClipSel(); } return; }
      api('clips_move_video', { ids, slot });
    },
  });
}

/* ---------- операции над клипами ---------- */
async function undo() {
  if (!project.history.canUndo) { status('Нечего отменять.'); return; }
  const l = project.history.undoLabel;
  if (await api('undo')) status(`Отменено: ${l}`);
}
async function redo() {
  if (!project.history.canRedo) { status('Нечего повторять.'); return; }
  const l = project.history.redoLabel;
  if (await api('redo')) status(`Повторено: ${l}`);
}
async function deleteClips() {
  if (!selClips.size) { status('Нет выбранных клипов.'); return; }
  const n = selClips.size;
  if (await api('clips_delete', { ids: [...selClips] })) { selClips.clear(); status(`Удалено клипов: ${n}`); }
}
function copyClips() {
  if (!selClips.size) { status('Нет выбранных клипов.'); return; }
  clipboard = [...selClips];
  status(`Скопировано клипов: ${clipboard.length}`);
}
async function pasteClips() {
  const ids = clipboard.filter((id) => clipById(id));
  if (!ids.length) { status('Буфер обмена пуст.'); return; }
  const vs = videoClips();
  const sel = vs.map((c, i) => (selClips.has(c.id) ? i : -1)).filter((i) => i >= 0);
  const under = vs.findIndex((c) => playhead >= c.start && playhead < cend(c));
  const index = sel.length ? Math.max(...sel) + 1 : under >= 0 ? under + 1 : null;
  const prev = new Set(allClips().map((c) => c.id));
  if (await api('clips_paste', { ids, index, start: playhead })) {
    selClips = new Set(allClips().filter((c) => !prev.has(c.id)).map((c) => c.id));
    paintClipSel();
    status(`Вставлено клипов: ${selClips.size}`);
  }
}
/** Клип для операции в позиции указателя: выбранный, содержащий указатель, иначе видеоклип под указателем. */
function targetClip() {
  const inside = (c) => playhead > c.start + MIN_CLIP && playhead < cend(c) - MIN_CLIP;
  return allClips().find((c) => selClips.has(c.id) && inside(c)) || (selClips.size ? null : videoClips().find(inside)) || null;
}
async function splitAtPlayhead() {
  const c = targetClip();
  if (!c) { status('Установите указатель внутри клипа (выберите клип, если их несколько).'); return; }
  if (await api('clip_split', { id: c.id, at: playhead })) status('Клип разделён.');
}
async function trimToPlayhead(side) {
  const c = targetClip();
  if (!c) { status('Установите указатель внутри клипа.'); return; }
  if (side === 'start' && ['image', 'title'].includes(mediaOf(c).kind)) { status('У изображения нет точки начала: измените его длительность.'); return; }
  const src = c.inPoint + (playhead - c.start);
  if (await api('clip_trim', { id: c.id, inPoint: side === 'start' ? src : c.inPoint, outPoint: side === 'start' ? c.outPoint : src })) status('Клип обрезан.');
}
function showClipProps(id) {
  const c = clipById(id ?? [...selClips][0]);
  if (!c) return;
  if (c.title) { showTitles(c.id); return; }
  const m = mediaOf(c), image = m.kind === 'image', body = el('div');
  const mk = (label, val) => {
    const l = el('label'); l.append(el('span', null, label));
    const i = el('input'); i.type = 'number'; i.step = '0.1'; i.min = '0'; i.value = val.toFixed(2); i.style.cssText = 'flex:1;font:inherit;min-width:0';
    l.append(i); body.append(l); return i;
  };
  body.append(el('div', null, m.name));
  const iin = image ? null : mk('Начало, с', c.inPoint);
  const iout = mk(image ? 'Длительность, с' : 'Конец, с', image ? cdur(c) : c.outPoint);
  if (m.duration) body.append(el('div', null, `Длина файла: ${fmtClip(m.duration)}`));
  dialog('Свойства клипа', body, [
    { label: 'OK', primary: true, onClick: () => {
      const a = image ? 0 : parseFloat(iin.value), b = parseFloat(iout.value);
      if (!(a >= 0) || !(b > 0)) { status('Введите корректные значения времени.'); return false; }
      api('clip_trim', { id: c.id, inPoint: a, outPoint: b });
    } },
    { label: 'Отмена' },
  ]);
}
const deleteSelection = () => (focusArea === 'clips' && selClips.size ? deleteClips() : removeSelected());
function selectAllContext() {
  if (focusArea === 'clips') { selClips = new Set(allClips().map((c) => c.id)); paintClipSel(); status(`Выбрано клипов: ${selClips.size}`); }
  else selectAll();
}
function clipMenu(c) {
  return [
    { label: 'Разделить в позиции указателя', key: 'Ctrl+L', run: splitAtPlayhead },
    { label: 'Обрезать начало до указателя', key: 'Ctrl+[', run: () => trimToPlayhead('start') },
    { label: 'Обрезать конец до указателя', key: 'Ctrl+]', run: () => trimToPlayhead('end') },
    '-',
    { label: 'Копировать', key: 'Ctrl+C', run: copyClips },
    { label: 'Вставить', key: 'Ctrl+V', run: clipboard.length ? pasteClips : undefined },
    '-',
    { label: c.title ? 'Изменить титры…' : 'Звук…', run: c.title ? () => showTitles(c.id) : hasAudioClip(c) ? showSound : undefined },
    { label: 'Эффекты…', run: c.track === 'video' ? showEffects : undefined },
    { label: 'Переход перед клипом…', run: c.track === 'video' ? () => showTransitions(c.id) : undefined },
    '-',
    { label: 'Свойства клипа…', run: () => showClipProps(c.id) },
    { label: 'Удалить', key: 'Del', run: deleteClips },
  ];
}

function initEditor() {
  $('#center').addEventListener('pointerdown', () => { focusArea = 'media'; }, true);
  $('#bottom').addEventListener('pointerdown', () => { focusArea = 'clips'; Player.showProject(); }, true);

  const press = (e, cls, start) => {
    if (e.button !== 0) return;
    const n = e.target.closest(cls);
    if (!n) { if (!e.ctrlKey && e.target.closest('.row:not(.ruler), #storyboard')) { selClips.clear(); paintClipSel(); } return; }
    const c = clipById(+n.dataset.clip);
    const collapse = selClips.has(c.id) && selClips.size > 1 && !e.ctrlKey && !e.metaKey;
    selectClip(c.id, e);
    if (!e.ctrlKey && !e.metaKey) start(e, c, n, collapse);
  };
  $('#tl-inner').addEventListener('pointerdown', (e) => press(e, '.tclip', (ev, c, n, collapse) => {
    if (ev.target.classList.contains('h')) startTrim(ev, c, ev.target.classList.contains('l') ? 'l' : 'r', n);
    else startMove(ev, c, n, collapse);
  }));
  $('#storyboard').addEventListener('pointerdown', (e) => press(e, '.sb-cell', (ev, c, n, collapse) => { setPlayhead(c.start); startSbDrag(ev, c, collapse); }));

  const dbl = (e) => { const n = e.target.closest('[data-clip]'); if (n) showClipProps(+n.dataset.clip); };
  $('#tl-inner').addEventListener('dblclick', dbl);
  $('#storyboard').addEventListener('dblclick', dbl);

  const ctx = (e) => {
    e.preventDefault();
    const n = e.target.closest('[data-clip]');
    if (!n) { popup(e.clientX, e.clientY, [{ label: 'Вставить', key: 'Ctrl+V', run: clipboard.length ? pasteClips : undefined }]); return; }
    const c = clipById(+n.dataset.clip);
    if (!selClips.has(c.id)) { selClips = new Set([c.id]); paintClipSel(); }
    popup(e.clientX, e.clientY, clipMenu(c));
  };
  $('#tl-inner').addEventListener('contextmenu', ctx);
  $('#storyboard').addEventListener('contextmenu', ctx);
}
