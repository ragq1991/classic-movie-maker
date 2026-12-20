'use strict';
/* Предпросмотр (этап 4). Воспроизведение через <video>/<audio>/<img> (файлы по asset protocol).
   Главные часы: время активного видеоклипа (если он играет), иначе системные часы.
   Форматы, которые WebView2 не играет, предварительно копируются FFmpeg в прокси (команда media_proxy). */

const NATIVE = {
  videoExt: ['mp4', 'm4v', 'mov', 'webm', 'ogv'],
  videoCodecs: ['h264', 'vp8', 'vp9'],
  audioExt: ['mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'opus', 'weba'],
  audioCodecs: ['aac', 'mp3', 'opus', 'vorbis', 'flac'],
  imageExt: ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'svg'],
};
const PEPS = 1e-6;
const P = { mode: 'project', playing: false, preparing: false, anchorTime: 0, anchorWall: 0, raf: 0, token: 0, time: 0, srcTime: 0, src: null, vol: 1, muted: false, full: false, wasFull: false, seeking: false };
let plan = { v: [], a: [], t: [] };
let cur = null; // { layers: [{c, m, s}] (нижний, верхний), tr, wait } — что показывается в режиме монтажа
let lastT = 0;
const slots = []; // { box, el (video), img, kind, url, clipId, mediaId, err, gain, fxKey }
const fxOverride = new Map(); // id клипа -> эффекты, которые сейчас редактируются в диалоге
const audioEls = new Map(); // id клипа -> { el, url, mediaId }
const proxies = new Map(), proxyJobs = new Map(), proxyErr = new Map(), badNative = new Set();
let pmsg = null, pfx = null, ptitlesBox = null;
const ptitles = new Map(); // id клипа-надписи -> элемент

/* ---------- источники ---------- */
const extOf = (m) => (m.name.includes('.') ? m.name.split('.').pop().toLowerCase() : '');
const mkey = (m) => `${m.id}|${m.path}`;
const fileUrl = (p) => (TAURI && TAURI.core && TAURI.core.convertFileSrc ? TAURI.core.convertFileSrc(p) : p);
function nativeOk(m) {
  const e = extOf(m);
  if (m.kind === 'image') return NATIVE.imageExt.includes(e);
  if (m.kind === 'audio') return NATIVE.audioExt.includes(e);
  if (!NATIVE.videoExt.includes(e) || !NATIVE.videoCodecs.includes((m.videoCodec || '').toLowerCase())) return false;
  const a = m.audioTracks && m.audioTracks[0];
  return !a || NATIVE.audioCodecs.includes((a.codec || '').toLowerCase()) || (a.codec || '').toLowerCase().startsWith('pcm_');
}
/** Адрес для воспроизведения или null, если сначала нужен прокси. */
function urlOf(m) {
  if (m.kind === 'title') return 'title';
  const k = mkey(m);
  if (proxies.has(k)) return fileUrl(proxies.get(k));
  return badNative.has(k) || !nativeOk(m) ? null : fileUrl(m.path);
}
const failText = (m) => `Не удалось подготовить «${m.name}» для просмотра.${proxyErr.has(mkey(m)) ? ' ' + proxyErr.get(mkey(m)) : ''}`;

function ensureProxy(m) {
  const k = mkey(m);
  if (proxies.has(k)) return Promise.resolve(true);
  if (proxyErr.has(k)) return Promise.resolve(false);
  let job = proxyJobs.get(k);
  if (!job) {
    msg(`Подготовка просмотра: ${m.name}…`);
    job = call('media_proxy', { id: m.id })
      .then((p) => { proxies.set(k, p); return true; })
      .catch((e) => { proxyErr.set(k, errText(e)); return false; })
      .then((ok) => { proxyJobs.delete(k); if (ok) { msg(''); resume(); } else fail(m); return ok; });
    proxyJobs.set(k, job);
  }
  return job;
}
/** Перед воспроизведением готовит прокси для всех материалов монтажа, которым он нужен. */
async function prepareAll() {
  const seen = new Set(), todo = [];
  [...plan.v, ...plan.a].forEach((c) => {
    const m = mediaOf(c);
    if (m && !seen.has(mkey(m))) { seen.add(mkey(m)); if (!urlOf(m)) todo.push(m); }
  });
  for (let i = 0; i < todo.length; i++) {
    status(`Подготовка просмотра (${i + 1} из ${todo.length}): ${todo[i].name}`);
    if (!(await ensureProxy(todo[i]))) return false;
  }
  return true;
}
function fail(m) {
  pausePlay();
  msg(failText(m));
  status('Предпросмотр: ошибка воспроизведения.');
}
function resume() {
  if (P.mode === 'source') { if (P.src) loadSource(P.src); return; }
  if (P.playing) syncAll(P.time, true); else renderPaused(playhead);
}
/** Файл не открылся: если он играл напрямую, пробуем прокси. */
function recover(m) {
  const k = mkey(m);
  if (proxies.has(k) || proxyErr.has(k)) { proxyErr.has(k) || proxyErr.set(k, 'Формат не поддерживается.'); fail(m); return; }
  badNative.add(k);
  ensureProxy(m);
}

/* ---------- экран ---------- */
const msg = (t) => { if (pmsg) { pmsg.textContent = t || ''; pmsg.hidden = !t; } };
const ready = (s) => (s.kind === 'title' ? true : s.kind === 'image' ? s.img.complete && s.img.naturalWidth > 0 : s.el.readyState >= 2 && !s.el.seeking);
function setTime(el, t) { try { el.currentTime = Math.max(0, t); } catch { /* элемент ещё не готов */ } }
const effectsOf = (c) => (fxOverride.has(c.id) ? fxOverride.get(c.id) : c.effects || []);
const boxSize = () => { const e = $('#screen'); return { w: e.clientWidth || 1, h: e.clientHeight || 1 }; };
function hideAll() { slots.forEach((s) => { s.box.style.display = 'none'; }); paintOverlay(pfx, null); }
function pauseSlots() { slots.forEach((s) => s.el.pause()); }
function showSlotMedia(s) { s.el.classList.toggle('on', s.kind === 'video'); s.img.classList.toggle('on', s.kind === 'image'); s.tit.classList.toggle('on', s.kind === 'title'); }
function setFx(s, st) {
  const key = st.filter + '|' + st.transform;
  if (s.fxKey === key) return;
  s.fxKey = key;
  [s.el, s.img, s.tit].forEach((n) => { n.style.filter = st.filter; n.style.transform = st.transform; });
}
/** Показывает только слот s без эффектов и переходов (просмотр отдельного файла). */
function showOnly(s) {
  slots.forEach((x) => { x.box.style.display = x === s ? 'block' : 'none'; });
  showSlotMedia(s); paintBox(s.box, {}, 1); setFx(s, { filter: '', transform: '' }); s.gain = 1; paintOverlay(pfx, null); applyVolume();
}
function loadSlot(s, m, url, clipId, t) {
  s.clipId = clipId; s.mediaId = m.id; s.err = false;
  if (m.kind === 'title') {
    s.kind = 'title'; s.el.pause(); s.url = url;
  } else if (m.kind === 'image') {
    s.kind = 'image'; s.el.pause();
    if (s.img.getAttribute('src') !== url) s.img.src = url;
    s.url = url;
  } else {
    s.kind = 'video';
    if (s.url !== url) { s.url = url; s.el.src = url; }
    setTime(s.el, t);
  }
}
function slotError(s) {
  if (!s.url) return;
  s.err = true;
  const m = project.media.find((x) => x.id === s.mediaId);
  if (m) recover(m);
}
function onSlotReady(s) {
  if (P.mode === 'source') { if (s === slots[0] && P.src && ready(s)) showOnly(s); }
  else if (cur && cur.layers && cur.layers.some((l) => l.s === s)) paintLayers(lastT);
}
const fpsNow = () => (P.mode === 'source' ? (P.src && P.src.fps) || 30 : project.video.fps || 30);
const frameEps = () => 0.25 / fpsNow();

/* ---------- синхронизация видео ---------- */
const activeClips = (t) => plan.v.filter((x) => t >= x.start - PEPS && t < cend(x) - PEPS).slice(-2);
function syncVideo(t, playing) {
  lastT = t;
  const act = activeClips(t);
  if (!act.length) { cur = null; hideAll(); pauseSlots(); msg(''); return; }
  const items = [];
  for (const c of act) {
    const m = mediaOf(c), url = urlOf(m);
    if (!url) {
      cur = { layers: [], wait: true, clipId: c.id };
      hideAll(); pauseSlots();
      if (proxyErr.has(mkey(m))) msg(failText(m)); else ensureProxy(m);
      return;
    }
    items.push({ c, m, url, s: null, fresh: false });
  }
  const used = new Set(), inCur = (x) => cur && cur.layers && cur.layers.some((l) => l.s === x);
  items.forEach((it) => {
    const s = slots.find((x) => !used.has(x) && x.clipId === it.c.id && x.url === it.url && !x.err);
    if (s) { used.add(s); it.s = s; }
  });
  items.forEach((it) => {
    if (it.s) return;
    const s = slots.find((x) => !used.has(x) && !inCur(x)) || slots.find((x) => !used.has(x));
    used.add(s); it.s = s; it.fresh = true;
    loadSlot(s, it.m, it.url, it.c.id, it.c.inPoint + (t - it.c.start) + (playing ? 0 : frameEps()));
  });
  slots.forEach((x) => { if (!used.has(x)) x.el.pause(); });
  items.forEach(({ c, m, s, fresh }) => {
    if (m.kind === 'image' || m.kind === 'title') return;
    const srcT = c.inPoint + (t - c.start);
    if (!playing) {
      s.el.pause();
      if (!fresh && Math.abs(s.el.currentTime - (srcT + frameEps())) > 0.0005) setTime(s.el, srcT + frameEps());
    } else if (s.el.paused && !s.el.ended) {
      if (!fresh && Math.abs(s.el.currentTime - srcT) > 0.1) setTime(s.el, srcT);
      s.el.play().catch(() => {});
    } else if (Math.abs(s.el.currentTime - srcT) > 0.35) setTime(s.el, srcT);
  });
  cur = { layers: items.map((it) => ({ c: it.c, m: it.m, s: it.s })), tr: items.length === 2 ? items[1].c.transition : null };
  paintLayers(t);
  if (playing) {
    const last = act[act.length - 1], nx = plan.v[plan.v.indexOf(last) + 1];
    if (nx && nx.start - t < 2.5) prepareNext(nx);
  }
}
/** Рисует активные слоты: эффекты клипов, переход, звук. Пока слой не загрузился, остаётся прежний кадр. */
function paintLayers(t) {
  if (!cur || !cur.layers || !cur.layers.length) return;
  const L = cur.layers;
  if (!L.every((l) => ready(l.s))) return;
  const box = boxSize();
  slots.forEach((x) => { if (!L.some((l) => l.s === x)) x.box.style.display = 'none'; });
  L.forEach((l) => {
    showSlotMedia(l.s);
    setFx(l.s, fxStyle(effectsOf(l.c), t - l.c.start, cdur(l.c), box, { w: l.m.width, h: l.m.height }));
    if (l.c.title) renderTitle(l.s.tit, l.c.title, t - l.c.start, cdur(l.c), box, true);
    l.s.gain = clipGain(l.c, t - l.c.start);
  });
  let tr = null;
  if (L.length === 2 && cur.tr) {
    const p = clamp((t - L[1].c.start) / cur.tr.duration, 0, 1);
    tr = transitionStyle(cur.tr.kind, p);
    paintBox(L[0].s.box, tr.lower, tr.top === 'lower' ? 2 : 1);
    paintBox(L[1].s.box, tr.upper, tr.top === 'lower' ? 1 : 2);
    L[0].s.gain *= tr.la; L[1].s.gain *= tr.ua;
  } else L.forEach((l, i) => paintBox(l.s.box, {}, i + 1));
  paintOverlay(pfx, tr && tr.overlay);
  paintUnder($('#screen'), tr && tr.under);
  applyVolume();
  msg('');
}
function prepareNext(nx) {
  const m = mediaOf(nx), url = urlOf(m);
  if (!url || !cur || !cur.layers || m.kind === 'title') return;
  if (slots.some((x) => x.clipId === nx.id && x.url === url && !x.err)) return;
  const o = slots.find((x) => !cur.layers.some((l) => l.s === x));
  if (!o) return;
  loadSlot(o, m, url, nx.id, nx.inPoint);
  o.el.pause();
}

/* ---------- синхронизация звуковых дорожек ---------- */
function syncAudio(t, playing) {
  const keep = new Set();
  for (const c of plan.a) {
    if (!(t >= c.start - 3 && t < cend(c) + 0.5)) continue;
    const m = mediaOf(c), url = m && urlOf(m);
    if (!url) { if (m && playing) ensureProxy(m); continue; }
    keep.add(c.id);
    let a = audioEls.get(c.id);
    if (a && a.url !== url) { dropAudio(c.id); a = null; }
    if (!a) {
      const el = new Audio();
      el.preload = 'auto'; el.src = url; el.muted = P.muted;
      el.addEventListener('error', () => { if (a && a.url) { dropAudio(c.id); recover(m); } });
      a = { el, url, mediaId: m.id };
      audioEls.set(c.id, a);
    }
    const want = c.inPoint + (t - c.start);
    a.el.volume = clamp(P.vol * clipGain(c, t - c.start), 0, 1);
    if (playing && t >= c.start && t < cend(c)) {
      if (a.el.paused && !a.el.ended) { setTime(a.el, want); a.el.play().catch(() => {}); }
      else if (Math.abs(a.el.currentTime - want) > 0.3) setTime(a.el, want);
    } else if (!a.el.paused) a.el.pause();
  }
  for (const id of [...audioEls.keys()]) if (!keep.has(id)) dropAudio(id);
}
function dropAudio(id) {
  const a = audioEls.get(id);
  if (!a) return;
  audioEls.delete(id);
  a.url = null;
  a.el.pause(); a.el.removeAttribute('src'); a.el.load();
}
const stopAudio = () => audioEls.forEach((a) => a.el.pause());
const pauseMedia = () => { pauseSlots(); stopAudio(); };
function applyVolume() {
  slots.forEach((s) => { s.el.volume = clamp(P.vol * (s.gain == null ? 1 : s.gain), 0, 1); s.el.muted = P.muted; });
  audioEls.forEach((a) => { a.el.muted = P.muted; });
  const b = $('#p-mute');
  if (b) { b.querySelector('use').setAttribute('href', P.muted || P.vol === 0 ? '#i-mute' : '#i-vol'); b.title = P.muted ? 'Включить звук' : 'Выключить звук'; }
}

/** Надписи дорожки титров поверх видео. */
function syncTitles(t) {
  const act = plan.t.filter((c) => t >= c.start - PEPS && t < cend(c) - PEPS), keep = new Set(), box = boxSize();
  act.forEach((c) => {
    keep.add(c.id);
    let d = ptitles.get(c.id);
    if (!d) { d = el('div', 'tt on'); d.dataset.tid = c.id; ptitlesBox.append(d); ptitles.set(c.id, d); }
    renderTitle(d, c.title, t - c.start, cdur(c), box, false);
  });
  for (const [id, d] of [...ptitles]) if (!keep.has(id)) { d.remove(); ptitles.delete(id); }
}
function clearTitles() { ptitles.forEach((d) => d.remove()); ptitles.clear(); }
const syncAll = (t, playing) => { syncVideo(t, playing); syncAudio(t, playing); syncTitles(t); };
function renderPaused(t) {
  const total = totalDuration();
  const d = total > 0 && t >= total - PEPS ? Math.max(0, total - 1 / fpsNow()) : t;
  syncAll(d, false);
}

/* ---------- воспроизведение ---------- */
function stopLoop() { cancelAnimationFrame(P.raf); P.raf = 0; }
function syncButtons() {
  const b = $('#p-play');
  if (!b) return;
  const on = P.playing || P.preparing;
  b.innerHTML = on ? '&#10074;&#10074;' : '&#9654;';
  b.title = on ? 'Пауза (Пробел)' : 'Воспроизвести (Пробел)';
}
function followPlayhead() {
  if (settings.viewMode !== 'timeline') return;
  const tl = $('#timeline'), x = LABEL_W + playhead * pps();
  if (x > tl.scrollLeft + tl.clientWidth - 24) tl.scrollLeft = Math.max(0, x - LABEL_W - 40);
  else if (x < tl.scrollLeft + LABEL_W) tl.scrollLeft = Math.max(0, x - LABEL_W - 40);
}
let lastCell = null;
function markStoryboard() {
  const id = cur && cur.layers && cur.layers.length ? cur.layers[cur.layers.length - 1].c.id : null;
  if (id === lastCell) return;
  lastCell = id;
  document.querySelectorAll('#storyboard .sb-cell').forEach((n) => n.classList.toggle('now', P.playing && +n.dataset.clip === id));
}

function tick(now) {
  if (!P.playing) return;
  P.raf = requestAnimationFrame(tick);
  if (P.mode === 'source') { tickSource(); return; }
  let t = P.anchorTime + (now - P.anchorWall) / 1000;
  const top = cur && cur.layers && cur.layers[cur.layers.length - 1];
  if (cur && (cur.wait || (cur.layers && !cur.layers.every((l) => l.s.err || ready(l.s))))) { // буферизация: время стоит
    P.anchorTime = P.time; P.anchorWall = now;
    stopAudio();
    return;
  }
  if (top && top.s.kind === 'video' && !top.s.err && !top.s.el.paused) {
    const vt = top.c.start + top.s.el.currentTime - top.c.inPoint;
    if (Math.abs(vt - t) <= 0.5) t = vt;
  }
  t = Math.max(t, P.time);
  if (t >= totalDuration() - PEPS) { finishPlay(); return; }
  P.time = t; P.anchorTime = t; P.anchorWall = now;
  syncAll(t, true);
  setPlayhead(t, true);
  followPlayhead();
  markStoryboard();
}
function finishPlay() {
  const total = totalDuration();
  stopLoop(); P.playing = false; pauseMedia();
  P.time = total;
  setPlayhead(total, true);
  renderPaused(total);
  markStoryboard(); syncButtons();
  status('Просмотр завершён.');
}
async function play() {
  if (P.mode === 'source') { playSource(); return; }
  if (P.playing || P.preparing) return;
  if (totalDuration() <= 0) { status('Нет клипов для просмотра: добавьте клипы на раскадровку.'); return; }
  const token = ++P.token;
  P.preparing = true; syncButtons();
  const ok = await prepareAll();
  if (token !== P.token) return;
  P.preparing = false;
  if (!ok) { syncButtons(); return; }
  const total = totalDuration();
  if (playhead >= total - 0.02) setPlayhead(0, true);
  P.time = playhead; P.anchorTime = playhead; P.anchorWall = performance.now();
  P.playing = true; applyVolume(); syncButtons();
  P.raf = requestAnimationFrame(tick);
}
function pausePlay() {
  P.token++;
  const wasPreparing = P.preparing;
  P.preparing = false;
  if (!P.playing) { if (wasPreparing) syncButtons(); return; }
  stopLoop(); P.playing = false;
  if (P.mode === 'source') { slots[0].el.pause(); P.srcTime = slots[0].el.currentTime; updateTime(); }
  else { pauseMedia(); renderPaused(playhead); markStoryboard(); }
  syncButtons();
}
const toggle = () => (P.playing || P.preparing ? pausePlay() : play());
function stop() {
  pausePlay();
  if (P.mode === 'source') { if (P.src) { setTime(slots[0].el, 0); P.srcTime = 0; updateTime(); } }
  else Player.seek(0);
}
function step(dir) {
  const fps = fpsNow();
  pausePlay();
  if (P.mode === 'source') {
    const el = slots[0].el, d = (P.src && P.src.duration) || el.duration || 0;
    const t = clamp((Math.round(el.currentTime * fps) + dir) / fps, 0, d);
    setTime(el, t + frameEps()); P.srcTime = t; updateTime();
    return;
  }
  Player.seek(Math.max(0, (Math.round(playhead * fps) + dir) / fps));
}
function navClip(dir) {
  if (P.mode === 'source') { if (P.src && P.src.kind !== 'image') { const d = P.src.duration || 0; setTime(slots[0].el, dir < 0 ? 0 : d); P.srcTime = dir < 0 ? 0 : d; updateTime(); } return; }
  const total = totalDuration(), pts = new Set([0, total]);
  plan.v.forEach((c) => { pts.add(c.start); pts.add(cend(c)); });
  const arr = [...pts].sort((a, b) => a - b);
  const target = dir < 0 ? [...arr].reverse().find((x) => x < playhead - 0.05) ?? 0 : arr.find((x) => x > playhead + 0.01) ?? total;
  Player.seek(target);
}

/* ---------- просмотр отдельного файла ---------- */
async function loadSource(m) {
  let url = urlOf(m);
  if (!url) {
    if (!(await ensureProxy(m))) return;
    url = urlOf(m);
    if (!url || P.mode !== 'source' || !P.src || P.src.id !== m.id) return;
  }
  const s = slots[0];
  cur = null;
  loadSlot(s, m, url, null, 0);
  applyVolume();
  if (m.kind === 'audio') msg('\u266A ' + m.name); else msg('');
  if (ready(s)) showOnly(s);
}
function showSource(id, autoplay) {
  const m = project.media.find((x) => x.id === id);
  if (!m) return;
  if (P.mode === 'source' && P.src && P.src.id === id) { if (autoplay) playSource(); return; }
  pausePlay();
  P.mode = 'source'; P.src = m; P.srcTime = 0; cur = null; clearTitles();
  hideAll(); pauseSlots(); msg('');
  header(); updateTime(); syncButtons(); markStoryboard();
  loadSource(m).then(() => { if (autoplay && P.mode === 'source' && P.src && P.src.id === id) playSource(); });
}
function playSource() {
  const m = P.src;
  if (!m || m.kind === 'image') { status('Для изображения воспроизведение недоступно.'); return; }
  if (P.playing) return;
  if (!urlOf(m)) { status('Файл ещё готовится к просмотру…'); return; }
  const el = slots[0].el;
  if (el.ended || (m.duration && el.currentTime >= m.duration - 0.05)) setTime(el, 0);
  applyVolume();
  el.play().catch(() => {});
  P.playing = true; syncButtons();
  P.raf = requestAnimationFrame(tick);
}
function tickSource() {
  const el = slots[0].el;
  P.srcTime = el.currentTime; updateTime();
  if (el.ended || (P.src.duration && el.currentTime >= P.src.duration - 0.02)) {
    stopLoop(); P.playing = false; el.pause(); syncButtons();
  }
}
function showProject() {
  if (P.mode === 'project') return;
  pausePlay();
  P.mode = 'project'; P.src = null; cur = null;
  hideAll(); pauseSlots(); msg('');
  header(); renderPaused(playhead); updateTime(); syncButtons();
}
function header() {
  const h = $('#prev-h');
  if (h) h.textContent = P.mode === 'source' && P.src ? `Просмотр: ${P.src.name}` : 'Просмотр: монтаж';
}

/* ---------- время и полноэкранный режим ---------- */
function updateTime() {
  if (!project) return;
  const src = P.mode === 'source';
  const t = src ? P.srcTime : playhead, d = src ? (P.src && P.src.duration) || 0 : totalDuration();
  $('#ptime').textContent = `${fmtTime(t)} / ${fmtTime(d)}`;
  const sk = $('#seek');
  sk.disabled = !(d > 0);
  if (!P.seeking) sk.value = d > 0 ? String(Math.round(clamp(t / d, 0, 1) * 1000)) : '0';
}
async function setFull(on) {
  if (on === P.full) return;
  P.full = on;
  $('#screen-wrap').classList.toggle('pfull', on);
  if (on) P.wasFull = fullscreen;
  if (!(on === false && P.wasFull)) { try { await call('set_fullscreen', { on }); } catch { /* вне Tauri */ } }
  fitScreen();
}

const Player = {
  seek(t) {
    if (P.mode === 'source') return;
    P.time = Math.max(0, t);
    setPlayhead(P.time, true);
    if (P.playing) {
      if (P.time >= totalDuration() - PEPS) { finishPlay(); return; }
      P.anchorTime = P.time; P.anchorWall = performance.now();
      syncAll(P.time, true);
    } else renderPaused(P.time);
  },
  onProjectChanged() {
    plan = { v: videoClips(), a: allClips().filter((c) => c.track === 'audio' || c.track === 'audio2'), t: allClips().filter((c) => c.track === 'titles') };
    lastCell = null;
    if (P.mode === 'source') {
      P.src = P.src && project.media.find((m) => m.id === P.src.id);
      if (!P.src) showProject();
    }
    if (P.mode === 'project') {
      if (P.playing || P.preparing) pausePlay(); else renderPaused(playhead);
    }
    updateTime();
  },
  previewFx(ids, list) { ids.forEach((id) => fxOverride.set(id, list)); if (P.mode === 'project' && !P.playing) renderPaused(playhead); },
  clearFx() { fxOverride.clear(); if (P.mode === 'project' && !P.playing) renderPaused(playhead); },
  showProject, showSource, play, toggle, stop, step, navClip, toggleFull: () => setFull(!P.full),
  get mode() { return P.mode; },
  get playing() { return P.playing; },
};

function initPlayer() {
  const scr = $('#screen');
  [0, 1].forEach(() => {
    const box = el('div', 'lay'), v = document.createElement('video'), im = document.createElement('img'), tit = el('div', 'tt');
    v.className = 'pv'; v.preload = 'auto'; v.playsInline = true; v.disablePictureInPicture = true;
    im.className = 'pv'; im.draggable = false;
    box.append(v, im, tit); scr.append(box);
    const s = { box, el: v, img: im, tit, kind: null, url: null, clipId: null, mediaId: null, err: false, gain: 1, fxKey: '' };
    v.addEventListener('error', () => slotError(s));
    v.addEventListener('loadeddata', () => onSlotReady(s));
    v.addEventListener('seeked', () => onSlotReady(s));
    im.addEventListener('load', () => onSlotReady(s));
    im.addEventListener('error', () => slotError(s));
    slots.push(s);
  });
  pfx = el('div'); pfx.id = 'pfx'; pfx.style.display = 'none';
  pmsg = el('div'); pmsg.id = 'pmsg'; pmsg.hidden = true;
  ptitlesBox = el('div'); ptitlesBox.id = 'ptitles';
  scr.append(pfx, ptitlesBox, pmsg);

  $('#p-play').onclick = toggle;
  $('#p-stop').onclick = stop;
  $('#p-fprev').onclick = () => step(-1);
  $('#p-fnext').onclick = () => step(1);
  $('#p-cprev').onclick = () => navClip(-1);
  $('#p-cnext').onclick = () => navClip(1);
  $('#p-full').onclick = () => setFull(true);
  $('#p-mute').onclick = () => { P.muted = !P.muted; applyVolume(); };
  const vol = $('#vol');
  vol.oninput = () => { P.vol = vol.value / 100; P.muted = false; applyVolume(); };
  document.querySelectorAll('.pb').forEach((b) => { b.tabIndex = -1; });

  const sk = $('#seek');
  sk.addEventListener('pointerdown', () => { P.seeking = true; });
  sk.addEventListener('change', () => { P.seeking = false; });
  window.addEventListener('pointerup', () => { P.seeking = false; });
  sk.addEventListener('input', () => {
    if (P.mode === 'source') {
      const d = (P.src && P.src.duration) || 0, t = (sk.value / 1000) * d;
      setTime(slots[0].el, t); P.srcTime = t;
      $('#ptime').textContent = `${fmtTime(t)} / ${fmtTime(d)}`;
    } else Player.seek((sk.value / 1000) * totalDuration());
  });
  scr.addEventListener('click', () => { if (P.mode === 'project' ? totalDuration() > 0 : P.src) toggle(); });
  scr.addEventListener('dblclick', () => setFull(!P.full));

  document.addEventListener('keydown', (e) => {
    if (P.full) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setFull(false); }
      else if (e.key === ' ') { e.preventDefault(); e.stopPropagation(); toggle(); }
      return;
    }
    if (e.target.closest && e.target.closest('input,select,textarea')) return;
    if (!$('#overlay').hidden) return;
    if (e.altKey && e.key === 'Enter') { e.preventDefault(); setFull(true); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === ' ') { e.preventDefault(); toggle(); }
    else if (e.key === ',') step(-1);
    else if (e.key === '.') step(1);
    else if (e.key === 'End') Player.seek(totalDuration());
  }, true);
  document.addEventListener('keyup', (e) => { if (e.key === ' ' && !(e.target.closest && e.target.closest('input,select,textarea'))) e.preventDefault(); }, true);
  applyVolume(); syncButtons(); header(); updateTime();
}
