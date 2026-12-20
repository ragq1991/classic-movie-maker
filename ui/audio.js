'use strict';
/* Звук клипов: громкость, выключение, плавное нарастание/затухание; форма волны на звуковых дорожках. */

/** Коэффициент громкости клипа в момент t от его начала. */
function clipGain(c, t) {
  if (c.muted) return 0;
  const d = cdur(c);
  let g = c.volume == null ? 1 : c.volume;
  if (c.fadeIn > 0) g *= clamp(t / c.fadeIn, 0, 1);
  if (c.fadeOut > 0) g *= clamp((d - t) / c.fadeOut, 0, 1);
  return g;
}
const hasAudioClip = (c) => !c.title && (c.track !== 'video' || (mediaOf(c) && mediaOf(c).kind === 'video'));
const audioBadge = (c) => {
  if (c.title) return null;
  if (c.muted) return el('span', 'fxb ab', 'M');
  return (c.volume != null && c.volume < 0.995) || c.fadeIn > 0 || c.fadeOut > 0 ? el('span', 'fxb ab', 'V') : null;
};

/* ---------- форма волны ---------- */
const WAVE_RATE = 20; // пиков в секунду (как в mm-media)
const waves = new Map(); // id материала -> Uint8Array | 'loading' | 'none'
let waveTimer = 0;
function ensureWave(m) {
  if (waves.has(m.id)) return waves.get(m.id);
  waves.set(m.id, 'loading');
  call('get_waveform', { id: m.id }).then((b64) => {
    const bin = atob(b64), a = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    waves.set(m.id, a);
  }).catch(() => waves.set(m.id, 'none')).then(() => {
    clearTimeout(waveTimer);
    waveTimer = setTimeout(() => { if (project) renderTimeline(); }, 80);
  });
  return 'loading';
}
/** Рисует форму волны клипа и огибающую громкости на canvas. */
function drawWave(canvas, c, m) {
  const w = canvas.width, h = canvas.height, ctx = canvas.getContext('2d'), d = cdur(c);
  ctx.clearRect(0, 0, w, h);
  const peaks = ensureWave(m);
  const pxSec = w / d;
  ctx.fillStyle = c.muted ? 'rgba(60,60,60,.45)' : 'rgba(20,70,20,.85)';
  if (peaks instanceof Uint8Array) {
    for (let x = 0; x < w; x++) {
      const i0 = Math.floor((c.inPoint + x / pxSec) * WAVE_RATE), i1 = Math.max(i0 + 1, Math.floor((c.inPoint + (x + 1) / pxSec) * WAVE_RATE));
      let p = 0;
      for (let i = i0; i < i1 && i < peaks.length; i++) p = Math.max(p, peaks[i]);
      const g = clipGain(c, x / pxSec), bh = Math.max(1, (p / 255) * h * Math.max(g, 0.05));
      ctx.fillRect(x, (h - bh) / 2, 1, bh);
    }
  } else { ctx.fillRect(0, h / 2, w, 1); }
  if (!c.muted && ((c.volume != null && c.volume < 0.995) || c.fadeIn > 0 || c.fadeOut > 0)) { // огибающая громкости
    ctx.strokeStyle = '#ffd24a'; ctx.lineWidth = 1.5; ctx.beginPath();
    for (let x = 0; x <= w; x += 2) { const y = h - 1 - clipGain(c, x / pxSec) * (h - 2); x ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    ctx.stroke();
  }
}
function waveCanvas(c, m) {
  const cv = document.createElement('canvas');
  cv.className = 'wave';
  cv.width = Math.min(8000, Math.max(8, Math.round(cdur(c) * pps())));
  cv.height = 36;
  drawWave(cv, c, m);
  return cv;
}

/* ---------- диалог «Звук клипа» ---------- */
function showSound() {
  const ids = [...selClips].filter((id) => { const c = clipById(id); return c && hasAudioClip(c); });
  if (!ids.length) { status('Выберите видео- или звуковые клипы.'); return; }
  const first = clipById(ids[0]);
  const body = el('div', 'snd');
  const row = (label, input, extra) => { const l = el('label'); l.append(el('span', null, label), input); if (extra) l.append(extra); body.append(l); return input; };
  const vol = el('input'); vol.type = 'range'; vol.min = 0; vol.max = 100; vol.value = Math.round((first.volume == null ? 1 : first.volume) * 100);
  const vv = el('span', 'fx-v', `${vol.value}%`);
  vol.oninput = () => { vv.textContent = `${vol.value}%`; };
  row('Громкость', vol, vv);
  const mute = el('input'); mute.type = 'checkbox'; mute.checked = !!first.muted;
  row('Выключить звук', mute);
  const num = (v) => { const i = el('input'); i.type = 'number'; i.min = 0; i.max = 30; i.step = 0.1; i.value = (v || 0).toFixed(1); i.style.cssText = 'width:70px;font:inherit'; return i; };
  const fin = row('Плавное нарастание, с', num(first.fadeIn)), fout = row('Плавное затухание, с', num(first.fadeOut));
  body.append(el('div', 'tr-note', ids.length > 1 ? `Настройки применятся к выбранным клипам: ${ids.length}.` : 'Звук видео и звуковые дорожки настраиваются отдельно: выберите нужный клип.'));
  dialog(ids.length > 1 ? `Звук клипов (${ids.length})` : 'Звук клипа', body, [
    { label: 'OK', primary: true, onClick: () => api('clips_audio', { ids, volume: vol.value / 100, muted: mute.checked, fadeIn: parseFloat(fin.value) || 0, fadeOut: parseFloat(fout.value) || 0 }) },
    { label: 'Отмена' },
  ]);
}
