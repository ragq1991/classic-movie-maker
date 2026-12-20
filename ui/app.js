'use strict';
/* Classic Movie Maker — этапы 1–2: каркас, импорт, коллекции. Проект хранится в Rust, здесь только отображение. */

const TAURI = window.__TAURI__ || null;
const call = (cmd, args) => (TAURI ? TAURI.core.invoke(cmd, args) : Promise.reject(new Error('no-tauri')));
const $ = (s, r = document) => r.querySelector(s);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

const DEFAULTS = { leftWidth: 230, rightWidth: 360, bottomHeight: 220, viewMode: 'storyboard', leftMode: 'tasks', showPreview: true, timelineZoom: 20 };
const PRESETS = [
  ['1920×1080 (1080p)', 1920, 1080], ['1280×720 (720p)', 1280, 720], ['854×480 (480p)', 854, 480],
  ['2560×1440 (1440p)', 2560, 1440], ['3840×2160 (2160p)', 3840, 2160],
  ['1080×1920 (9:16)', 1080, 1920], ['720×1280 (9:16)', 720, 1280],
];
const FPS = [24, 25, 30, 50, 60];

let settings = { ...DEFAULTS };
let project = null;
let curColl = 1;
let selected = new Set();
let lastClicked = null;
let query = '';
let sortKey = 'name';
let importing = false;
const thumbs = new Map();
let playhead = 0;
let fullscreen = false;

/* ---------- настройки ---------- */
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
function sanitize(s) {
  const o = { ...DEFAULTS, ...s };
  o.leftWidth = clamp(+o.leftWidth || DEFAULTS.leftWidth, 160, 600);
  o.rightWidth = clamp(+o.rightWidth || DEFAULTS.rightWidth, 240, 900);
  o.bottomHeight = clamp(+o.bottomHeight || DEFAULTS.bottomHeight, 150, 700);
  o.timelineZoom = clamp(+o.timelineZoom || DEFAULTS.timelineZoom, 4, 200);
  if (!['storyboard', 'timeline'].includes(o.viewMode)) o.viewMode = 'storyboard';
  if (!['tasks', 'collections'].includes(o.leftMode)) o.leftMode = 'tasks';
  o.showPreview = o.showPreview !== false;
  return o;
}
async function loadSettings() {
  try { settings = sanitize(await call('get_settings')); }
  catch { try { settings = sanitize(JSON.parse(localStorage.getItem('mm2-settings') || '{}')); } catch { settings = { ...DEFAULTS }; } }
}
let saveTimer = 0;
function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try { await call('save_settings', { settings }); }
    catch { try { localStorage.setItem('mm2-settings', JSON.stringify(settings)); } catch { /* недоступно */ } }
  }, 300);
}

/* ---------- проект ---------- */
const errText = (e) => (typeof e === 'string' ? e : (e && e.message) || String(e));
function setProject(p) {
  if (!p.file) p.file = { path: null, dirty: false };
  project = p;
  if (!project.collections.some((c) => c.id === curColl)) curColl = rootId();
  const ids = new Set(project.media.map((m) => m.id));
  selected = new Set([...selected].filter((id) => ids.has(id)));
  refreshProject();
  renderTree();
  renderCollection();
  renderEditor();
  const need = project.media.filter((m) => m.thumb && !thumbs.has(m.id)).map((m) => m.id);
  if (need.length) call('get_thumbs', { ids: need }).then((r) => { Object.entries(r).forEach(([id, d]) => { thumbs.set(+id, d); updateThumb(+id); }); }).catch(() => {});
}
const rootId = () => (project.collections.find((c) => c.parent == null) || { id: 1 }).id;
const collById = (id) => project.collections.find((c) => c.id === id);
/** Вызывает команду, меняющую проект; при ошибке показывает сообщение. */
async function api(cmd, args) {
  try { const p = await call(cmd, args); setProject(p); return p; }
  catch (e) { showError(errText(e)); return null; }
}
/** Сбрасывает состояние интерфейса, привязанное к прежнему проекту (идентификаторы в новом проекте другие). */
function resetView() {
  try { Player.stop(); } catch { /* плеер ещё не готов */ }
  playhead = 0; curColl = 1; selected.clear(); selClips.clear(); thumbs.clear(); query = ''; $('#search').value = '';
}
async function newProject() {
  if (!(await guardUnsaved('Создать проект'))) return;
  resetView();
  if (await api('new_project')) status('Создан новый проект.');
}

/* ---------- файлы проекта (.mm2) ---------- */
let recentFiles = [];
let recoveryPending = false;
let exiting = false;
const fileBase = (p) => p.split(/[\\/]/).pop().replace(/\.mm2$/i, '');
async function refreshRecent() { try { recentFiles = await call('recent_list'); } catch { recentFiles = []; } }
/** Спрашивает, что делать с несохранёнными изменениями: 'save' | 'discard' | 'cancel'. */
function askSave(title) {
  return new Promise((res) => {
    dialog(title, el('div', null, `Сохранить изменения в проекте «${project.name}»?`), [
      { label: 'Сохранить', primary: true, onClick: () => res('save') },
      { label: 'Не сохранять', onClick: () => res('discard') },
      { label: 'Отмена', onClick: () => res('cancel') },
    ], () => res('cancel'));
  });
}
/** true — можно продолжать (изменений нет, сохранено или пользователь отказался от сохранения). */
async function guardUnsaved(title) {
  if (!project || !project.file.dirty) return true;
  const a = await askSave(title);
  if (a === 'cancel') return false;
  if (a === 'save') return saveProject(false);
  return true;
}
async function saveProject(as) {
  let path = null;
  if (as || !project.file.path) {
    try { path = await call('pick_project_path', { mode: 'save', name: project.name === 'Без имени' ? 'Мой проект' : project.name }); }
    catch (e) { showError(errText(e)); return false; }
    if (!path) return false;
  }
  try {
    setProject(await call('project_save', { path }));
    status(`Проект сохранён: ${project.file.path}`);
    refreshRecent();
    return true;
  } catch (e) { showError(errText(e)); return false; }
}
async function openProject(path) {
  if (!(await guardUnsaved('Открыть проект'))) return;
  if (!path) {
    try { path = await call('pick_project_path', { mode: 'open', name: '' }); }
    catch (e) { showError(errText(e)); return; }
    if (!path) return;
  }
  try {
    const r = await call('project_open', { path });
    afterLoad(r, `Открыт проект «${r.project.name}».`);
  } catch (e) { showError(errText(e)); refreshRecent(); }
}
function afterLoad(r, msg) {
  resetView();
  setProject(r.project);
  status(msg);
  refreshRecent();
  call('project_thumbs').catch(() => {});
  if (r.missing.length) showMissing();
}
/** Диалог потерянных файлов: указать вручную, найти в папке, убрать из проекта. */
async function showMissing() {
  let ids = [];
  try { ids = await call('project_missing'); } catch { /* нет связи с ядром */ }
  const items = project.media.filter((m) => ids.includes(m.id));
  if (!items.length) { dialog('Потерянные файлы', el('div', null, 'Все файлы проекта на месте.'), [{ label: 'OK', primary: true }]); return; }
  const body = el('div');
  body.append(el('div', null, `Не найдено файлов: ${items.length}. Укажите их новое расположение или найдите по имени в папке.`));
  const list = el('div', 'miss-list'); body.append(list);
  let d = null;
  const again = () => { d.close(); showMissing(); };
  items.forEach((m) => {
    const row = el('div', 'miss-row');
    const name = el('div', 'mi-n', m.name); name.title = m.path;
    const pick = el('button', 'btn', 'Указать…');
    pick.onclick = async () => {
      try {
        const [path] = await call('pick_media_files', { kind: m.kind });
        if (!path) return;
        setProject(await call('media_set_path', { id: m.id, path }));
        call('project_thumbs').catch(() => {});
        again();
      } catch (e) { showError(errText(e)); }
    };
    const del = el('button', 'btn', 'Убрать');
    del.title = 'Убрать материал из проекта вместе с его клипами';
    del.onclick = async () => {
      d.close();
      if (await confirmBox('Убрать из проекта', `Убрать «${m.name}» из проекта вместе с его клипами?`)) await api('media_remove', { ids: [m.id] });
      showMissing();
    };
    row.append(name, pick, del); list.append(row);
  });
  d = dialog('Потерянные файлы', body, [
    { label: 'Найти в папке…', onClick: () => { relinkFolder(); } },
    { label: 'Закрыть', primary: true },
  ]);
}
async function relinkFolder() {
  try {
    const dir = await call('pick_folder');
    if (!dir) { showMissing(); return; }
    status('Поиск файлов…');
    const r = await call('media_relink_folder', { dir });
    setProject(r.project);
    call('project_thumbs').catch(() => {});
    status(`Найдено файлов: ${r.found}.`);
    if (r.missing.length) showMissing();
    else dialog('Потерянные файлы', el('div', null, `Найдено файлов: ${r.found}. Все файлы проекта на месте.`), [{ label: 'OK', primary: true }]);
  } catch (e) { showError(errText(e)); }
}
/** Автосохранение раз в минуту, пока есть несохранённые изменения. */
function initAutosave() {
  setInterval(() => { if (project && project.file.dirty && !recoveryPending) call('project_autosave').catch(() => {}); }, 60000);
}
/** После сбоя предлагает вернуть последнее автосохранение. */
async function offerRecovery() {
  let info = null;
  try { info = await call('recovery_info'); } catch { return; }
  if (!info) return;
  recoveryPending = true;
  const what = info.path ? `проекта «${fileBase(info.path)}»` : 'нового проекта';
  return new Promise((done) => dialog('Восстановление', el('div', null, `Найдено автосохранение ${what} с несохранёнными изменениями. Восстановить?`), [
    { label: 'Восстановить', primary: true, onClick: async () => {
      try { afterLoad(await call('recovery_restore'), 'Проект восстановлен из автосохранения. Сохраните его.'); }
      catch (e) { showError(errText(e)); }
    } },
    { label: 'Не восстанавливать', onClick: () => { call('recovery_discard').catch(() => {}); } },
  ], () => { recoveryPending = false; done(); }));
}
function refreshProject() {
  const t = `${project.name}${project.file.dirty ? ' *' : ''} — Classic Movie Maker`;
  $('#title').textContent = t;
  document.title = t;
  $('#st-fmt').textContent = `${project.video.width}×${project.video.height}, ${project.video.fps} кадр/с`;
  fitScreen();
  updateTime();
}
const status = (m) => { $('#st-msg').textContent = m; };

/* ---------- макет ---------- */
function applyLayout() {
  const r = document.documentElement.style;
  r.setProperty('--left', settings.leftWidth + 'px');
  r.setProperty('--right', settings.rightWidth + 'px');
  r.setProperty('--bottom', settings.bottomHeight + 'px');
  $('#left').className = 'mode-' + settings.leftMode;
  $('#right').hidden = !settings.showPreview;
  $('#split-right').hidden = !settings.showPreview;
  $('#bottom').className = 'm-' + settings.viewMode;
  $('#seg-story').classList.toggle('on', settings.viewMode === 'storyboard');
  $('#seg-time').classList.toggle('on', settings.viewMode === 'timeline');
  $('[data-act=tasks]').classList.toggle('on', settings.leftMode === 'tasks');
  $('[data-act=collections]').classList.toggle('on', settings.leftMode === 'collections');
  $('#zoom').value = settings.timelineZoom;
  renderTimeline();
  fitScreen();
}
function change(patch) { Object.assign(settings, patch); applyLayout(); saveSettings(); }

function initSplitters() {
  document.querySelectorAll('.split').forEach((s) => {
    s.addEventListener('pointerdown', (e) => {
      const kind = s.dataset.split;
      const start = { x: e.clientX, y: e.clientY, l: settings.leftWidth, r: settings.rightWidth, b: settings.bottomHeight };
      s.setPointerCapture(e.pointerId);
      const move = (ev) => {
        const dx = ev.clientX - start.x, dy = ev.clientY - start.y;
        if (kind === 'left') settings.leftWidth = clamp(start.l + dx, 160, Math.max(160, innerWidth * 0.45));
        if (kind === 'right') settings.rightWidth = clamp(start.r - dx, 240, Math.max(240, innerWidth * 0.6));
        if (kind === 'bottom') settings.bottomHeight = clamp(start.b - dy, 150, Math.max(150, innerHeight - 330));
        applyLayout();
      };
      const up = () => { s.removeEventListener('pointermove', move); s.removeEventListener('pointerup', up); saveSettings(); };
      s.addEventListener('pointermove', move);
      s.addEventListener('pointerup', up);
    });
  });
}

function fitScreen() {
  const wrap = $('#screen-wrap'), scr = $('#screen');
  if (!project || wrap.clientWidth === 0) return;
  const aw = wrap.clientWidth - 16, ah = wrap.clientHeight - 16;
  const ar = project.video.width / project.video.height;
  let w = aw, h = aw / ar;
  if (h > ah) { h = ah; w = ah * ar; }
  scr.style.width = Math.max(0, w) + 'px';
  scr.style.height = Math.max(0, h) + 'px';
}

/* ---------- диалоги ---------- */
function dialog(title, body, buttons, onClose) {
  const ov = $('#overlay');
  ov.textContent = '';
  const d = el('div', 'dlg');
  const b = el('div', 'dlg-b'); b.append(body);
  const f = el('div', 'dlg-f');
  const close = () => { ov.hidden = true; ov.textContent = ''; document.removeEventListener('keydown', esc, true); if (onClose) onClose(); };
  const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  const btns = buttons.map((bt) => {
    const x = el('button', 'btn' + (bt.primary ? ' pri' : ''), bt.label);
    x.onclick = () => { if (!bt.onClick || bt.onClick() !== false) close(); };
    f.append(x);
    return x;
  });
  d.append(el('div', 'dlg-t', title), b, f); ov.append(d); ov.hidden = false;
  document.addEventListener('keydown', esc, true);
  btns[btns.length - 1].focus();
  return { close, btns };
}
const para = (html) => { const d = el('div'); d.innerHTML = html; return d; };
const showError = (msg) => dialog('Classic Movie Maker', el('div', null, msg), [{ label: 'OK', primary: true }]);
function confirmBox(title, text) {
  return new Promise((res) => {
    dialog(title, el('div', null, text), [{ label: 'OK', primary: true, onClick: () => res(true) }, { label: 'Отмена' }], () => res(false));
  });
}
function askText(title, label, initial = '') {
  return new Promise((res) => {
    const body = el('div'); body.append(el('div', null, label));
    const inp = el('input'); inp.type = 'text'; inp.value = initial; body.append(inp);
    const d = dialog(title, body, [{ label: 'OK', primary: true, onClick: () => res(inp.value) }, { label: 'Отмена' }], () => res(null));
    inp.onkeydown = (e) => { if (e.key === 'Enter') d.btns[0].click(); };
    inp.focus(); inp.select();
  });
}

function showAbout() {
  dialog('О программе', para('<h3>Classic Movie Maker</h3>Версия 1.0.0.<br>Видеоредактор в духе классических программ для монтажа. Бесплатно для некоммерческого использования (PolyForm Noncommercial 1.0.0). Не связан с Microsoft.'), [{ label: 'OK', primary: true }]);
}
function showManual() {
  dialog('Руководство', para('<h3>Как сделать фильм</h3><ol><li>Импортируйте видео, изображения и музыку.</li><li>Перетащите клипы на раскадровку.</li><li>Добавьте эффекты, переходы, титры и музыку.</li><li>Просмотрите результат.</li><li>Сохраните фильм.</li></ol>'), [{ label: 'Закрыть', primary: true }]);
}
function showProjectSettings() {
  const body = el('div');
  const mk = (label, opts, cur) => {
    const l = el('label'); l.append(el('span', null, label));
    const s = el('select');
    opts.forEach(([text, val]) => { const o = el('option', null, text); o.value = val; if (val === cur) o.selected = true; s.append(o); });
    l.append(s); body.append(l); return s;
  };
  const curRes = `${project.video.width}x${project.video.height}`;
  const res = mk('Разрешение:', PRESETS.map(([n, w, h]) => [n, `${w}x${h}`]), curRes);
  const fps = mk('Частота кадров:', FPS.map((f) => [`${f} кадр/с`, String(f)]), String(project.video.fps));
  dialog('Параметры проекта', body, [
    { label: 'OK', primary: true, onClick: () => {
      const [width, height] = res.value.split('x').map(Number);
      api('set_video_settings', { width, height, fps: Number(fps.value) });
    } },
    { label: 'Отмена' },
  ]);
}

/* ---------- действия и меню ---------- */
async function exitApp() {
  if (exiting) return;
  exiting = true;
  try {
    if (project && project.file.dirty) {
      const a = await askSave('Выход');
      if (a === 'cancel' || (a === 'save' && !(await saveProject(false)))) return;
    }
    try { await call('recovery_discard'); } catch { /* не критично */ }
    try { await call('exit_app'); } catch { window.close(); }
  } finally { exiting = false; }
}
async function toggleFullscreen() {
  fullscreen = !fullscreen;
  $('#app').classList.toggle('full', fullscreen);
  try { await call('set_fullscreen', { on: fullscreen }); }
  catch { try { fullscreen ? await document.documentElement.requestFullscreen() : await document.exitFullscreen(); } catch { /* нет поддержки */ } }
  fitScreen();
}

const ST = (n) => ({ stage: n });
const fileMenu = () => [
  { label: 'Создать проект', key: 'Ctrl+N', run: newProject },
  { label: 'Открыть проект…', key: 'Ctrl+O', run: () => openProject() },
  { label: 'Сохранить', key: 'Ctrl+S', run: () => saveProject(false) },
  { label: 'Сохранить как…', key: 'Ctrl+Shift+S', run: () => saveProject(true) },
  '-',
  { label: 'Импортировать медиафайлы…', key: 'Ctrl+I', run: () => pickAndImport() },
  { label: 'Сохранить фильм…', key: 'Ctrl+E', run: () => showExport() },
  { label: 'Потерянные файлы…', run: () => showMissing() },
  '-',
  ...recentFiles.slice(0, 5).map((p, i) => ({ label: `${i + 1}  ${fileBase(p)}`, tip: p, run: () => openProject(p) })),
  ...(recentFiles.length ? ['-'] : []),
  { label: 'Выход', key: 'Alt+F4', run: exitApp },
];
const MENUS = [
  ['Файл', fileMenu],
  ['Правка', [
    { label: () => (project.history.canUndo ? `Отменить: ${project.history.undoLabel}` : 'Отменить'), key: 'Ctrl+Z', run: undo, enabled: () => project.history.canUndo },
    { label: () => (project.history.canRedo ? `Повторить: ${project.history.redoLabel}` : 'Повторить'), key: 'Ctrl+Y', run: redo, enabled: () => project.history.canRedo },
    '-',
    { label: 'Копировать клипы', key: 'Ctrl+C', run: copyClips, enabled: () => selClips.size > 0 },
    { label: 'Вставить клипы', key: 'Ctrl+V', run: pasteClips, enabled: () => clipboard.length > 0 },
    { label: 'Удалить', key: 'Del', run: deleteSelection },
    { label: 'Выделить всё', key: 'Ctrl+A', run: selectAllContext },
  ]],
  ['Клип', [
    { label: 'Добавить на монтажную линейку', run: addSelectedMedia, enabled: () => selected.size > 0 },
    '-',
    { label: 'Разделить в позиции указателя', key: 'Ctrl+L', run: splitAtPlayhead },
    { label: 'Обрезать начало до указателя', key: 'Ctrl+[', run: () => trimToPlayhead('start') },
    { label: 'Обрезать конец до указателя', key: 'Ctrl+]', run: () => trimToPlayhead('end') },
    '-',
    { label: 'Звук…', run: () => showSound(), enabled: () => [...selClips].some((id) => clipById(id) && hasAudioClip(clipById(id))) },
    { label: 'Эффекты…', run: () => showEffects(), enabled: () => selectedVideoIds().length > 0 },
    { label: 'Переход перед клипом…', run: () => showTransitions(), enabled: () => selectedVideoIds().length > 0 },
    '-',
    { label: 'Свойства клипа…', run: () => showClipProps(), enabled: () => selClips.size === 1 },
    { label: 'Удалить клип', run: deleteClips, enabled: () => selClips.size > 0 },
  ]],
  ['Вид', [
    { label: 'Раскадровка', run: () => change({ viewMode: 'storyboard' }), check: () => settings.viewMode === 'storyboard' },
    { label: 'Временная шкала', run: () => change({ viewMode: 'timeline' }), check: () => settings.viewMode === 'timeline' },
    '-',
    { label: 'Задачи', run: () => change({ leftMode: 'tasks' }), check: () => settings.leftMode === 'tasks' },
    { label: 'Коллекции', run: () => change({ leftMode: 'collections' }), check: () => settings.leftMode === 'collections' },
    { label: 'Предварительный просмотр', run: () => change({ showPreview: !settings.showPreview }), check: () => settings.showPreview },
    '-',
    { label: 'Полноэкранный режим', key: 'F11', run: toggleFullscreen, check: () => fullscreen },
  ]],
  ['Просмотр', [
    { label: () => (Player.playing ? 'Пауза' : 'Воспроизвести'), key: 'Пробел', run: () => Player.toggle() },
    { label: 'Стоп', run: () => Player.stop() },
    { label: 'Кадр назад', key: ',', run: () => Player.step(-1) },
    { label: 'Кадр вперёд', key: '.', run: () => Player.step(1) },
    { label: 'К предыдущему клипу', run: () => Player.navClip(-1) },
    { label: 'К следующему клипу', run: () => Player.navClip(1) },
    '-',
    { label: 'Просмотр монтажа', run: () => Player.showProject(), check: () => Player.mode === 'project' },
    { label: 'Во весь экран', key: 'Alt+Enter', run: () => Player.toggleFull() },
  ]],
  ['Инструменты', [
    { label: 'Титры…', run: () => showTitles() },
    { label: 'Звук клипа…', run: () => showSound(), enabled: () => [...selClips].some((id) => clipById(id) && hasAudioClip(clipById(id))) },
    { label: 'Эффекты…', run: () => showEffects(), enabled: () => selectedVideoIds().length > 0 },
    { label: 'Переходы…', run: () => showTransitions(), enabled: () => selectedVideoIds().length > 0 },
    '-',
    { label: 'Параметры проекта…', run: showProjectSettings },
  ]],
  ['Справка', [
    { label: 'Руководство', key: 'F1', run: showManual },
    { label: 'О программе', run: showAbout },
  ]],
];

const stageTip = (n) => `Будет доступно на этапе ${n}`;
let openIdx = -1, menuEl = null;
function closeMenu() {
  if (menuEl) menuEl.remove();
  menuEl = null; openIdx = -1;
  document.querySelectorAll('.mb.open').forEach((b) => b.classList.remove('open'));
}
function buildMenu(items) {
  const m = el('div', 'menu'); m.setAttribute('role', 'menu');
  items.forEach((it) => {
    if (it === '-') { m.append(el('div', 'msep')); return; }
    const on = it.run && (!it.enabled || it.enabled());
    const row = el('div', 'mi' + (on ? '' : ' dis'));
    row.setAttribute('role', 'menuitem');
    if (it.check && it.check()) row.append(el('span', 'chk', '\u2713'));
    row.append(el('span', null, typeof it.label === 'function' ? it.label() : it.label));
    if (it.key) row.append(el('span', 'k', it.key));
    if (it.tip) row.title = it.tip;
    if (!on) { if (it.stage) row.title = stageTip(it.stage); }
    else row.onclick = () => { closeMenu(); it.run(); };
    m.append(row);
  });
  return m;
}
function openMenu(i) {
  closeMenu();
  const btn = document.querySelectorAll('.mb')[i];
  btn.classList.add('open'); openIdx = i;
  const m = buildMenu(typeof MENUS[i][1] === 'function' ? MENUS[i][1]() : MENUS[i][1]);
  const r = btn.getBoundingClientRect();
  m.style.left = r.left + 'px'; m.style.top = r.bottom + 'px';
  document.body.append(m); menuEl = m;
}
function popup(x, y, items) {
  closeMenu();
  const m = buildMenu(items);
  m.style.left = x + 'px'; m.style.top = y + 'px';
  document.body.append(m); menuEl = m;
  const r = m.getBoundingClientRect();
  if (r.right > innerWidth) m.style.left = Math.max(0, innerWidth - r.width - 2) + 'px';
  if (r.bottom > innerHeight) m.style.top = Math.max(0, innerHeight - r.height - 2) + 'px';
}
function initMenus() {
  const bar = $('#menubar');
  MENUS.forEach(([name], i) => {
    const b = el('button', 'mb', name);
    b.onclick = (e) => { e.stopPropagation(); openIdx === i ? closeMenu() : openMenu(i); };
    b.onmouseenter = () => { if (openIdx >= 0 && openIdx !== i) openMenu(i); };
    bar.append(b);
  });
  document.addEventListener('click', closeMenu);
  window.addEventListener('blur', closeMenu);
}

/* ---------- панель задач ---------- */
const TASKS = [
  ['1. Импорт', [['Импорт видео', () => pickAndImport('video')], ['Импорт изображений', () => pickAndImport('image')], ['Импорт звука или музыки', () => pickAndImport('audio')]]],
  ['2. Монтаж фильма', [['Показать коллекции', () => change({ leftMode: 'collections' })], ['Эффекты видео', () => showEffects()], ['Переходы', () => showTransitions()], ['Создание титров', () => showTitles()]]],
  ['3. Завершение', [['Сохранить фильм на компьютер', () => showExport()], ['Сохранить проект', () => saveProject(false)]]],
];
function initTasks() {
  const box = $('#tasks');
  TASKS.forEach(([title, items]) => {
    const g = el('div', 'tg');
    const h = el('div', 'tg-h', title); h.onclick = () => g.classList.toggle('shut');
    const b = el('div', 'tg-b');
    items.forEach(([label, act]) => {
      const a = el('button', 'tl', label);
      if (typeof act === 'function') a.onclick = act; else { a.disabled = true; a.title = stageTip(act); }
      b.append(a);
    });
    g.append(h, b); box.append(g);
  });
}

/* ---------- запуск ---------- */
function initToolbar() {
  document.querySelectorAll('.tb').forEach((b) => {
    if (b.dataset.stage) { b.title = stageTip(b.dataset.stage); return; }
    const a = b.dataset.act;
    b.onclick = () => ({ new: newProject, open: () => openProject(), save: () => saveProject(false), import: () => pickAndImport(), undo, redo, split: splitAtPlayhead, tasks: () => change({ leftMode: 'tasks' }), collections: () => change({ leftMode: 'collections' }) })[a]();
  });
}

document.addEventListener('keydown', (e) => {
  const typing = e.target.closest && e.target.closest('input,select,textarea');
  const modal = !$('#overlay').hidden;
  const k = e.key.toLowerCase();
  if (e.ctrlKey && k === 'n') { e.preventDefault(); if (!modal) newProject(); }
  else if (e.ctrlKey && k === 'e') { e.preventDefault(); if (!modal) showExport(); }
  else if (e.ctrlKey && k === 's') { e.preventDefault(); if (!modal) saveProject(e.shiftKey); }
  else if (e.ctrlKey && k === 'o') { e.preventDefault(); if (!modal) openProject(); }
  else if (e.key === 'F11') { e.preventDefault(); toggleFullscreen(); }
  else if (e.key === 'F1') { e.preventDefault(); if (!modal) showManual(); }
  else if (e.key === 'Escape') { if (menuEl) closeMenu(); else if (fullscreen && !modal) toggleFullscreen(); }
  else if (!typing && !modal) {
    const ctrl = e.ctrlKey || e.metaKey;
    if (e.key === 'Delete') deleteSelection();
    else if (ctrl && k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
    else if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); redo(); }
    else if (ctrl && k === 'a') { e.preventDefault(); selectAllContext(); }
    else if (ctrl && k === 'c' && focusArea === 'clips') { e.preventDefault(); copyClips(); }
    else if (ctrl && k === 'v' && focusArea === 'clips') { e.preventDefault(); pasteClips(); }
    else if (ctrl && k === 'l') { e.preventDefault(); splitAtPlayhead(); }
    else if (ctrl && e.key === '[') { e.preventDefault(); trimToPlayhead('start'); }
    else if (ctrl && e.key === ']') { e.preventDefault(); trimToPlayhead('end'); }
    else if (ctrl && k === 'i') { e.preventDefault(); pickAndImport(); }
    else if (e.key === 'F2') renameCollection(curColl);
    else if (e.key === 'ArrowLeft') setPlayhead(playhead - (e.shiftKey ? 1 : 0.1));
    else if (e.key === 'ArrowRight') setPlayhead(playhead + (e.shiftKey ? 1 : 0.1));
    else if (e.key === 'Home') setPlayhead(0);
  }
});

async function main() {
  await loadSettings();
  initMenus(); initToolbar(); initTasks(); initSplitters(); initCollections(); initEditor(); initFx(); initPlayer();
  $('#seg-story').onclick = () => change({ viewMode: 'storyboard' });
  $('#seg-time').onclick = () => change({ viewMode: 'timeline' });
  const setZoom = (v) => { settings.timelineZoom = clamp(v, 4, 200); $('#zoom').value = settings.timelineZoom; renderTimeline(); saveSettings(); };
  $('#zoom').oninput = (e) => setZoom(+e.target.value);
  $('#zin').onclick = () => setZoom(Math.round(settings.timelineZoom * 1.5));
  $('#zout').onclick = () => setZoom(Math.round(settings.timelineZoom / 1.5));
  $('#wmin').onclick = () => call('window_minimize').catch(() => {});
  $('#wmax').onclick = () => call('window_toggle_maximize').catch(() => {});
  $('#titlebar').ondblclick = (e) => { if (!e.target.closest('.wbtns')) call('window_toggle_maximize').catch(() => {}); };
  $('#wclose').onclick = exitApp;
  new ResizeObserver(fitScreen).observe($('#screen-wrap'));
  try { setProject(await call('get_project')); } catch (e) { showError(errText(e)); return; }
  applyLayout();
  initTauriEvents();
  try { TAURI.event.listen('close-requested', () => exitApp()); } catch { /* вне Tauri */ }
  await refreshRecent();
  initAutosave();
  await offerRecovery();
  // Проект, с которым запустили программу (двойной щелчок по .mm2 или «Открыть с помощью»).
  try { const sf = await call('startup_file'); if (sf) openProject(sf); } catch { /* вне Tauri */ }
  status('Готово');
  call('tool_status').then((t) => { if (!t.ffmpeg || !t.ffprobe) status('FFmpeg не найден: импорт недоступен (см. README).'); }).catch(() => {});
}
main();
