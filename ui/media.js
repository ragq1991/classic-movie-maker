'use strict';
/* Материалы и коллекции (интерфейс MediaManager). Данные хранит Rust, здесь отображение и действия. */

const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });
const KIND_ORDER = { video: 0, image: 1, audio: 2 };
const KIND_NAME = { video: 'Видео', image: 'Изображение', audio: 'Звук' };
const KIND_ICON = { video: 'film', image: 'img', audio: 'audio' };

const fmtDur = (s) => {
  const t = Math.round(s), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, c = t % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(c).padStart(2, '0')}` : `${m}:${String(c).padStart(2, '0')}`;
};
const fmtSize = (n) => (n >= 2 ** 30 ? (n / 2 ** 30).toFixed(2) + ' ГБ' : n >= 2 ** 20 ? (n / 2 ** 20).toFixed(1) + ' МБ' : Math.max(1, Math.round(n / 1024)) + ' КБ');
const fmtFps = (f) => String(Math.round(f * 100) / 100);

function infoRows(it) {
  const r = [['Имя', it.name], ['Тип', KIND_NAME[it.kind]]];
  if (it.width) r.push(['Разрешение', `${it.width}×${it.height}`]);
  if (it.fps) r.push(['Частота кадров', `${fmtFps(it.fps)} кадр/с`]);
  if (it.videoCodec) r.push(['Видеокодек', it.videoCodec]);
  if (it.duration) r.push(['Длительность', fmtDur(it.duration)]);
  it.audioTracks.forEach((a, i) => r.push([it.audioTracks.length > 1 ? `Аудиодорожка ${i + 1}` : 'Аудио',
    `${a.codec}, ${a.channels} кан., ${a.sampleRate} Гц${a.language ? ', ' + a.language : ''}`]));
  r.push(['Размер', fmtSize(it.size)], ['Путь', it.path]);
  return r;
}
const infoText = (it) => infoRows(it).map(([k, v]) => `${k}: ${v}`).join('\n');

/** Материалы текущей коллекции или, при поиске, всего проекта. */
function visibleItems() {
  const q = query.trim().toLowerCase();
  const list = project.media.filter((m) => (q ? m.name.toLowerCase().includes(q) : m.collectionId === curColl));
  return list.sort((x, y) => {
    if (sortKey === 'added') return x.id - y.id;
    const byName = collator.compare(x.name, y.name);
    if (sortKey === 'kind') return KIND_ORDER[x.kind] - KIND_ORDER[y.kind] || byName;
    if (sortKey === 'duration') return (x.duration || 0) - (y.duration || 0) || byName;
    return byName;
  });
}

function selectCollection(id) {
  curColl = id; selected.clear(); lastClicked = null; query = ''; $('#search').value = '';
  renderTree(); renderCollection();
}

function childrenMap() {
  const kids = new Map();
  project.collections.forEach((c) => { const k = c.parent ?? 0; if (!kids.has(k)) kids.set(k, []); kids.get(k).push(c); });
  kids.forEach((v) => v.sort((a, b) => collator.compare(a.name, b.name)));
  return kids;
}

function renderTree() {
  const box = $('#tree');
  box.textContent = '';
  const kids = childrenMap(), counts = new Map();
  project.media.forEach((m) => counts.set(m.collectionId, (counts.get(m.collectionId) || 0) + 1));
  const walk = (parent, depth) => (kids.get(parent) || []).forEach((c) => {
    const n = el('div', 'tn' + (c.id === curColl ? ' sel' : ''));
    n.dataset.id = c.id; n.style.marginLeft = depth * 16 + 'px';
    n.innerHTML = '<svg><use href="#i-open"/></svg>';
    n.append(el('span', null, counts.get(c.id) ? `${c.name} (${counts.get(c.id)})` : c.name));
    n.onclick = () => selectCollection(c.id);
    n.oncontextmenu = (e) => { e.preventDefault(); selectCollection(c.id); popup(e.clientX, e.clientY, collMenu(c)); };
    box.append(n);
    walk(c.id, depth + 1);
  });
  walk(0, 0);
}

function collMenu(c) {
  const isRoot = c.parent == null;
  return [
    { label: 'Создать коллекцию…', run: () => addCollection(c.id) },
    { label: 'Переименовать…', key: 'F2', run: isRoot ? undefined : () => renameCollection(c.id) },
    { label: 'Удалить', run: isRoot ? undefined : () => deleteCollection(c.id) },
    '-',
    { label: 'Импортировать файлы сюда…', run: () => pickAndImport() },
  ];
}
async function addCollection(parent) {
  const name = await askText('Новая коллекция', 'Имя коллекции:', 'Новая коллекция');
  if (name == null) return;
  const prev = new Set(project.collections.map((c) => c.id));
  if (await api('collection_add', { parent, name })) {
    const n = project.collections.find((c) => !prev.has(c.id));
    if (n) selectCollection(n.id);
  }
}
async function renameCollection(id) {
  const c = collById(id);
  if (!c || c.parent == null) { status('Корневую коллекцию нельзя переименовать.'); return; }
  const name = await askText('Переименовать коллекцию', 'Новое имя:', c.name);
  if (name != null) api('collection_rename', { id, name });
}
async function deleteCollection(id) {
  const c = collById(id);
  if (!c || c.parent == null) return;
  if (await confirmBox('Удалить коллекцию', `Удалить коллекцию «${c.name}»? Её материалы и вложенные коллекции будут перемещены в родительскую коллекцию.`)) api('collection_delete', { id });
}

function card(it) {
  const c = el('div', 'card');
  c.dataset.id = it.id; c.title = infoText(it);
  const t = el('div', 'thumb');
  const url = thumbs.get(it.id);
  if (url) { const i = new Image(); i.src = url; i.draggable = false; t.append(i); }
  else t.innerHTML = `<svg><use href="#i-${KIND_ICON[it.kind]}"/></svg>`;
  if (it.duration) t.append(el('span', 'badge', fmtDur(it.duration)));
  c.append(t, el('div', 'cname', it.name));
  return c;
}
function updateThumb(id) {
  const u = thumbs.get(id);
  if (!u) return;
  document.querySelectorAll(`.card[data-id="${id}"] .thumb, [data-media="${id}"] .thumb`).forEach((t) => {
    const i = new Image(); i.src = u; i.draggable = false;
    const old = t.querySelector('svg,img');
    if (old) old.replaceWith(i); else t.prepend(i);
  });
}
function renderCollection() {
  const c = collById(curColl);
  $('#center-h').textContent = query.trim() ? `Результаты поиска: «${query.trim()}»` : `Коллекция: ${c ? c.name : ''}`;
  const body = $('#center-body');
  const items = visibleItems();
  body.textContent = '';
  if (!items.length) {
    body.append(el('p', 'empty', query.trim() ? 'Ничего не найдено.' : 'В этой коллекции нет материалов. Перетащите файлы сюда или нажмите «Импорт».'));
    return;
  }
  const g = el('div', 'grid');
  items.forEach((it) => g.append(card(it)));
  body.append(g);
  paintSelection();
}
function paintSelection() {
  document.querySelectorAll('.card').forEach((c) => c.classList.toggle('sel', selected.has(+c.dataset.id)));
}
function selectAll() { selected = new Set(visibleItems().map((m) => m.id)); paintSelection(); status(`Выбрано: ${selected.size}`); }

async function removeSelected() {
  if (!selected.size) { status('Ничего не выбрано.'); return; }
  const n = selected.size;
  const used = project.timeline.clips.filter((c) => selected.has(c.mediaId)).length;
  if (used && !(await confirmBox('Удалить из проекта', `Выбранные файлы используются в монтаже (клипов: ${used}). Клипы будут удалены, история отмены очистится. Продолжить?`))) return;
  if (await api('media_remove', { ids: [...selected] })) status(`Удалено из проекта: ${n}. Файлы на диске не изменены.`);
}
async function moveMedia(ids, target) {
  const t = collById(target);
  if (await api('media_move', { ids, target })) status(`Перемещено в «${t.name}»: ${ids.length}`);
}
function moveDialog(ids) {
  const sel = el('select');
  const kids = childrenMap();
  const walk = (p, d) => (kids.get(p) || []).forEach((c) => {
    const o = el('option', null, '\u00a0\u00a0'.repeat(d) + c.name); o.value = c.id; if (c.id === curColl) o.selected = true; sel.append(o); walk(c.id, d + 1);
  });
  walk(0, 0);
  sel.style.cssText = 'width:100%;margin-top:6px;font:inherit';
  const body = el('div'); body.append(el('div', null, 'Переместить в коллекцию:'), sel);
  dialog('Переместить', body, [{ label: 'OK', primary: true, onClick: () => { moveMedia(ids, +sel.value); } }, { label: 'Отмена' }]);
}
function showProps(it) {
  const t = el('table');
  infoRows(it).forEach(([k, v]) => { const r = el('tr'); r.append(el('td', null, k), el('td', null, v)); t.append(r); });
  dialog('Свойства', t, [{ label: 'Закрыть', primary: true }]);
}
function itemMenu(it) {
  const ids = selected.size ? [...selected] : [it.id];
  return [
    { label: 'Просмотреть', run: () => Player.showSource(it.id, true) },
    { label: 'Добавить на монтажную линейку', run: addSelectedMedia },
    { label: 'Переместить в коллекцию…', run: () => moveDialog(ids) },
    { label: 'Удалить из проекта', key: 'Del', run: removeSelected },
    '-',
    { label: 'Свойства…', run: () => showProps(it) },
  ];
}

/* Перетаскивание материалов в коллекции. Своё, на pointer-событиях:
   HTML5 drag&drop в Tauri/Windows занят приёмом файлов из проводника. */
function startDrag(e, id, collapse) {
  const vis = visibleItems().map((m) => m.id);
  const ids = (selected.has(id) ? [...selected] : [id]).sort((a, b) => vis.indexOf(a) - vis.indexOf(b));
  const it = project.media.find((m) => m.id === id);
  const sx = e.clientX, sy = e.clientY;
  let ghost = null, over = null, drop = null;
  const move = (ev) => {
    if (!ghost) {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
      ghost = el('div', 'ghost', ids.length > 1 ? `Файлов: ${ids.length}` : it.name);
      document.body.append(ghost);
    }
    ghost.style.left = ev.clientX + 12 + 'px'; ghost.style.top = ev.clientY + 12 + 'px';
    const n = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.tn') || null;
    if (n !== over) { over?.classList.remove('drop'); over = n; over?.classList.add('drop'); }
    drop = n ? null : dropTargetAt(ev.clientX, ev.clientY, ids);
    if (drop) showDropHint(drop); else hideHint();
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    over?.classList.remove('drop');
    hideHint();
    if (ghost) {
      ghost.remove();
      if (drop) commitDrop(drop, ids);
      else if (over && +over.dataset.id !== curColl) moveMedia(ids, +over.dataset.id);
    } else if (collapse) { selected = new Set([id]); paintSelection(); }
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up, { once: true });
}

function initCollections() {
  const body = $('#center-body');
  body.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const c = e.target.closest('.card');
    if (!c) { if (!e.ctrlKey) { selected.clear(); paintSelection(); } return; }
    const id = +c.dataset.id;
    const mod = e.ctrlKey || e.metaKey || e.shiftKey;
    let collapse = false;
    if (e.ctrlKey || e.metaKey) { selected.has(id) ? selected.delete(id) : selected.add(id); lastClicked = id; }
    else if (e.shiftKey && lastClicked != null) {
      const v = visibleItems().map((m) => m.id), a = v.indexOf(lastClicked), b = v.indexOf(id);
      if (a >= 0 && b >= 0) selected = new Set(v.slice(Math.min(a, b), Math.max(a, b) + 1));
    } else { if (selected.has(id)) collapse = true; else selected = new Set([id]); lastClicked = id; }
    paintSelection();
    if (!mod && selected.size === 1) Player.showSource(id, false);
    if (!mod) startDrag(e, id, collapse);
  });
  body.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const c = e.target.closest('.card');
    if (c) {
      const id = +c.dataset.id;
      if (!selected.has(id)) { selected = new Set([id]); paintSelection(); }
      popup(e.clientX, e.clientY, itemMenu(project.media.find((m) => m.id === id)));
    } else popup(e.clientX, e.clientY, [{ label: 'Импортировать файлы…', run: () => pickAndImport() }, { label: 'Выделить всё', key: 'Ctrl+A', run: selectAll }]);
  });
  body.addEventListener('dblclick', (e) => { const c = e.target.closest('.card'); if (c) Player.showSource(+c.dataset.id, true); });
  $('#search').oninput = (e) => { query = e.target.value; selected.clear(); renderCollection(); };
  $('#sort').onchange = (e) => { sortKey = e.target.value; renderCollection(); };
}

/* Импорт: файлы читает Rust (ffprobe), миниатюры приходят позже событием thumb-ready. */
async function importPaths(paths) {
  if (!paths || !paths.length) return;
  if (importing) { status('Импорт уже выполняется.'); return; }
  importing = true;
  const before = project.media.length;
  try {
    const r = await call('media_import', { paths, collection: curColl });
    setProject(r.project);
    status(`Импортировано файлов: ${project.media.length - before}`);
    if (r.failed.length) {
      const ul = el('ul');
      r.failed.forEach((f) => ul.append(el('li', null, `${f.name} — ${f.error}`)));
      const body = el('div'); body.append(el('div', null, 'Не удалось импортировать:'), ul);
      dialog('Импорт', body, [{ label: 'OK', primary: true }]);
    }
  } catch (e) { status('Импорт не выполнен.'); showError(errText(e)); }
  finally { importing = false; }
}
async function pickAndImport(kind) {
  try { await importPaths(await call('pick_media_files', { kind: kind || null })); }
  catch (e) { showError(errText(e)); }
}
function initTauriEvents() {
  if (!TAURI) return;
  try {
    TAURI.event.listen('thumb-ready', (e) => { thumbs.set(e.payload.id, e.payload.data); updateThumb(e.payload.id); });
    TAURI.event.listen('import-progress', (e) => status(`Импорт ${e.payload.done} из ${e.payload.total}: ${e.payload.name}`));
    TAURI.webview.getCurrentWebview().onDragDropEvent((e) => {
      const t = e.payload.type, c = $('#center');
      if (t === 'enter' || t === 'over') c.classList.add('dropping');
      else { c.classList.remove('dropping'); if (t === 'drop') { const mm = e.payload.paths.find((p) => /\.mm2$/i.test(p)); if (mm) openProject(mm); else importPaths(e.payload.paths); } }
    });
  } catch (err) { status('Перетаскивание файлов недоступно: ' + errText(err)); }
}
