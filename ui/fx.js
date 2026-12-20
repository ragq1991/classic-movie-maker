'use strict';
/* Эффекты и переходы: каталог и преобразование в CSS (для предпросмотра).
   Те же id и диапазоны проверяет Rust (crates/mm-core/src/effects.rs). Экспорт (этап 7) строит по ним фильтры FFmpeg. */

const EFFECTS = [
  { id: 'grayscale', name: 'Чёрно-белое', min: 0, max: 100, def: 100, unit: '%' },
  { id: 'sepia', name: 'Сепия', min: 0, max: 100, def: 100, unit: '%' },
  { id: 'blur', name: 'Размытие', min: 0, max: 100, def: 30, unit: '%' },
  { id: 'sharpen', name: 'Резкость', min: 0, max: 100, def: 50, unit: '%' },
  { id: 'brightness', name: 'Яркость', min: -100, max: 100, def: 30, unit: '' },
  { id: 'contrast', name: 'Контрастность', min: -100, max: 100, def: 30, unit: '' },
  { id: 'saturation', name: 'Насыщенность', min: -100, max: 100, def: 50, unit: '' },
  { id: 'hue', name: 'Изменение оттенка', min: -180, max: 180, def: 90, unit: '°' },
  { id: 'mirror', name: 'Зеркальное отражение', fixed: true },
  { id: 'flip', name: 'Переворот', fixed: true },
  { id: 'rotate', name: 'Поворот', choices: [90, 180, 270], def: 90, unit: '°' },
  { id: 'darken', name: 'Затемнение', min: 0, max: 100, def: 40, unit: '%' },
  { id: 'lighten', name: 'Осветление', min: 0, max: 100, def: 40, unit: '%' },
  { id: 'fadein', name: 'Постепенное появление', min: 0.2, max: 10, def: 1, step: 0.1, unit: ' с' },
  { id: 'fadeout', name: 'Постепенное исчезновение', min: 0.2, max: 10, def: 1, step: 0.1, unit: ' с' },
];
const effectDef = (id) => EFFECTS.find((e) => e.id === id);
const newEffect = (id) => { const d = effectDef(id); return { kind: id, amount: d.fixed ? 1 : d.def }; };

/* Названия переходов (id = имя фильтра xfade). «Слева направо» — wiperight: полоса движется слева направо. */
const TRANSITIONS = [
  { id: 'fade', name: 'Растворение' },
  { id: 'fadeblack', name: 'Затемнение (через чёрный экран)' },
  { id: 'fadewhite', name: 'Осветление (через белый экран)' },
  { id: 'wiperight', name: 'Вытирание слева направо' },
  { id: 'wipeleft', name: 'Вытирание справа налево' },
  { id: 'wipedown', name: 'Вытирание сверху вниз' },
  { id: 'wipeup', name: 'Вытирание снизу вверх' },
  { id: 'circleopen', name: 'Круговое раскрытие' },
  { id: 'circleclose', name: 'Круговое закрытие' },
  { id: 'horzopen', name: 'Горизонтальное раскрытие' },
  { id: 'horzclose', name: 'Горизонтальное закрытие' },
  { id: 'vertopen', name: 'Вертикальное раскрытие' },
  { id: 'vertclose', name: 'Вертикальное закрытие' },
  { id: 'diagtl', name: 'Диагональное вытирание' },
  { id: 'slideleft', name: 'Сдвиг влево' },
  { id: 'slideright', name: 'Сдвиг вправо' },
  { id: 'slideup', name: 'Сдвиг вверх' },
  { id: 'slidedown', name: 'Сдвиг вниз' },
];
const transitionName = (id) => (TRANSITIONS.find((t) => t.id === id) || { name: id }).name;
const DEFAULT_TRANSITION = 1;

/* ---------- эффекты → CSS ---------- */
const sharpIds = new Set();
/** SVG-фильтр резкости (свёртка 3×3) для заданной силы 0..100. */
function sharpFilter(amount) {
  const n = Math.round(amount), id = `mm-sharp-${n}`;
  if (!sharpIds.has(id)) {
    let defs = document.getElementById('fxdefs');
    if (!defs) {
      defs = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      defs.id = 'fxdefs'; defs.setAttribute('width', '0'); defs.setAttribute('height', '0'); defs.style.position = 'absolute';
      document.body.append(defs);
    }
    const k = n / 100;
    const f = document.createElementNS('http://www.w3.org/2000/svg', 'filter');
    f.id = id; f.setAttribute('color-interpolation-filters', 'sRGB');
    const m = document.createElementNS('http://www.w3.org/2000/svg', 'feConvolveMatrix');
    m.setAttribute('order', '3'); m.setAttribute('preserveAlpha', 'true');
    m.setAttribute('kernelMatrix', `0 ${-k} 0 ${-k} ${1 + 4 * k} ${-k} 0 ${-k} 0`);
    f.append(m); defs.append(f); sharpIds.add(id);
  }
  return `url(#${id})`;
}

/** Стиль изображения клипа: { filter, transform }. t — время внутри клипа, dur — длительность клипа,
    box — размер экрана {w,h}, media — {w,h} исходника (для поворота на 90°/270°). */
function fxStyle(effects, t, dur, box, media) {
  const f = [], tf = [];
  let angle = 0;
  for (const e of effects || []) {
    const a = e.amount;
    switch (e.kind) {
      case 'grayscale': f.push(`grayscale(${a / 100})`); break;
      case 'sepia': f.push(`sepia(${a / 100})`); break;
      case 'blur': f.push(`blur(${((a / 100) * 0.03 * (box.h || 300)).toFixed(2)}px)`); break;
      case 'sharpen': if (a > 0) f.push(sharpFilter(a)); break;
      case 'brightness': f.push(`brightness(${Math.max(0, 1 + a / 100)})`); break;
      case 'contrast': f.push(`contrast(${Math.max(0, 1 + a / 100)})`); break;
      case 'saturation': f.push(`saturate(${Math.max(0, 1 + a / 100)})`); break;
      case 'hue': f.push(`hue-rotate(${a}deg)`); break;
      case 'darken': f.push(`brightness(${1 - a / 100})`); break;
      case 'lighten': f.push(`brightness(${1 + a / 100})`); break;
      case 'fadein': f.push(`brightness(${clamp(t / a, 0, 1)})`); break;
      case 'fadeout': f.push(`brightness(${clamp((dur - t) / a, 0, 1)})`); break;
      case 'mirror': tf.unshift('scaleX(-1)'); break;
      case 'flip': tf.unshift('scaleY(-1)'); break;
      case 'rotate': tf.unshift(`rotate(${a}deg)`); angle += a; break;
      default: break;
    }
  }
  if (angle % 180 === 90) { // после поворота картинка должна по-прежнему помещаться в кадр
    const A = box.w / box.h, a = media && media.w && media.h ? media.w / media.h : A;
    const w = a > A ? box.w : box.h * a, h = a > A ? box.w / a : box.h;
    tf.unshift(`scale(${Math.min(box.w / h, box.h / w).toFixed(4)})`);
  }
  return { filter: f.join(' '), transform: tf.join(' ') };
}

/* ---------- переходы → CSS ---------- */
const smooth01 = (t) => { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c); };
/** Мягкая маска входящего слоя (в xfade края этих переходов размыты). f(координата) -> t, прозрачность = smoothstep(t).
    circle: d — расстояние от центра в долях половины диагонали; x/y: u = |2·координата − 1|. */
function softMask(axis, f) {
  const stops = [], N = 32;
  for (let i = 0; i <= N; i++) {
    const c = i / N, v = axis === 'circle' ? c : Math.abs(2 * c - 1);
    stops.push(`rgba(0,0,0,${smooth01(f(v)).toFixed(3)}) ${(c * 100).toFixed(2)}%`);
  }
  const dir = axis === 'circle' ? 'radial-gradient(circle farthest-corner at 50% 50%,' : axis === 'y' ? 'linear-gradient(to bottom,' : 'linear-gradient(to right,';
  return `${dir}${stops.join(',')})`;
}
const diagCache = new Map();
/** Диагональный переход xfade: прозрачность = smoothstep(2p − 1 + X·Y), X и Y от 0 до 1 (растёт к правому нижнему углу). */
function diagMask(p) {
  const key = Math.round(p * 80);
  if (diagCache.has(key)) return diagCache.get(key);
  const cv = document.createElement('canvas'), w = 32, h = 24; cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d'), img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = smooth01(2 * (key / 80) - 1 + ((x + 0.5) / w) * ((y + 0.5) / h));
    img.data.set([0, 0, 0, Math.round(a * 255)], (y * w + x) * 4);
  }
  ctx.putImageData(img, 0, 0);
  const url = `url(${cv.toDataURL()})`;
  if (diagCache.size > 200) diagCache.clear();
  diagCache.set(key, url);
  return url;
}
/** Стили двух слоёв (lower — уходящий клип, upper — входящий) при ходе перехода p = 0..1.
    top — какой слой сверху; overlay — цветная пелена; la/ua — громкость звука слоёв. */
function transitionStyle(kind, p) {
  const q = (1 - p) * 100, r = { lower: {}, upper: {}, overlay: null, top: 'upper', la: 1 - p, ua: p };
  const circle = 72; // радиус, при котором круг накрывает кадр целиком
  switch (kind) {
    case 'fade': r.upper.opacity = p; break;
    case 'fadeblack': case 'fadewhite': { // как в xfade: уходящий клип гаснет в начале, входящий проявляется со второй четверти
      const wa = 1 - smooth01(p / 0.22), wb = smooth01((p - 0.21) / 0.87);
      r.lower.opacity = wa; r.upper.opacity = wb; r.la = wa; r.ua = wb;
      if (kind === 'fadewhite') r.under = '#fff';
      break;
    }
    case 'wiperight': r.upper.clipPath = `inset(0 ${q}% 0 0)`; break;
    case 'wipeleft': r.upper.clipPath = `inset(0 0 0 ${q}%)`; break;
    case 'wipedown': r.upper.clipPath = `inset(0 0 ${q}% 0)`; break;
    case 'wipeup': r.upper.clipPath = `inset(${q}% 0 0 0)`; break;
    case 'circleopen': r.upper.mask = softMask('circle', (d) => 3 * p - 0.5 - d); break;
    case 'circleclose': r.upper.mask = softMask('circle', (d) => 3 * p - 1.5 + d); break;
    case 'horzopen': r.upper.mask = softMask('y', (u) => 2 * p - u); break;
    case 'horzclose': r.upper.mask = softMask('y', (u) => 2 * p - 1 + u); break;
    case 'vertopen': r.upper.mask = softMask('x', (u) => 2 * p - u); break;
    case 'vertclose': r.upper.mask = softMask('x', (u) => 2 * p - 1 + u); break;
    case 'diagtl': r.upper.mask = diagMask(p); break;
    case 'slideleft': r.lower.transform = `translateX(${-p * 100}%)`; r.upper.transform = `translateX(${q}%)`; break;
    case 'slideright': r.lower.transform = `translateX(${p * 100}%)`; r.upper.transform = `translateX(${-q}%)`; break;
    case 'slideup': r.lower.transform = `translateY(${-p * 100}%)`; r.upper.transform = `translateY(${q}%)`; break;
    case 'slidedown': r.lower.transform = `translateY(${p * 100}%)`; r.upper.transform = `translateY(${-q}%)`; break;
    default: r.upper.opacity = p;
  }
  return r;
}
/** Применяет стиль слоя к обёртке; пустые значения сбрасывают свойство. */
function paintBox(box, st, z) {
  box.style.display = st.hidden ? 'none' : 'block';
  box.style.webkitMaskImage = box.style.maskImage = st.mask || '';
  box.style.webkitMaskSize = box.style.maskSize = st.mask ? '100% 100%' : '';
  box.style.clipPath = st.clipPath || '';
  box.style.opacity = st.opacity == null ? '' : String(st.opacity);
  box.style.transform = st.transform || '';
  box.style.zIndex = String(z);
}
/** Фон под слоями (для «через белый экран»); null — фон по умолчанию (чёрный). */
function paintUnder(host, color) { host.style.background = color || ''; }
function paintOverlay(ov, o) {
  if (!ov) return;
  if (o) { ov.style.background = o.c; ov.style.opacity = String(o.o); ov.style.display = 'block'; }
  else ov.style.display = 'none';
}

/* ---------- титры ---------- */
const FONTS = ['Arial', 'Times New Roman', 'Verdana', 'Tahoma', 'Georgia', 'Courier New', 'Comic Sans MS', 'Impact', 'Trebuchet MS', 'Segoe UI'];
const ANIMS_IN = [['none', 'Нет'], ['fade', 'Появление'], ['slideup', 'Снизу вверх'], ['slidedown', 'Сверху вниз'], ['slideleft', 'Справа налево'], ['slideright', 'Слева направо'], ['zoom', 'Увеличение'], ['typewriter', 'Печатная машинка']];
const ANIMS_OUT = [['none', 'Нет'], ['fade', 'Исчезновение'], ['slideup', 'Вверх'], ['slidedown', 'Вниз'], ['slideleft', 'Влево'], ['slideright', 'Вправо'], ['zoom', 'Уменьшение']];
const TITLE_BASE = { text: '', font: 'Arial', size: 10, color: '#ffffff', bold: false, italic: false, align: 'center', vPos: 'middle', bgColor: '#000000', bgOpacity: 1, animIn: 'fade', animOut: 'fade', animDur: 0.6, scroll: false };
/** Готовые стили: поля титров + продолжительность и рекомендуемое размещение. */
const TITLE_PRESETS = [
  { id: 'classic', name: 'Классический заголовок', dur: 4, place: 'start', sample: 'Заголовок фильма', s: { font: 'Georgia', size: 12, bold: true, vPos: 'middle', animIn: 'fade', animOut: 'fade' } },
  { id: 'sub', name: 'Подзаголовок', dur: 3, place: 'start', sample: 'Подзаголовок', s: { font: 'Arial', size: 7, italic: true, vPos: 'middle', animIn: 'slideup', animOut: 'fade' } },
  { id: 'credits', name: 'Финальные титры', dur: 10, place: 'end', sample: 'Режиссёр\nОператор\nМонтаж\n\nСпасибо за просмотр!', s: { font: 'Times New Roman', size: 6, vPos: 'middle', scroll: true, animIn: 'none', animOut: 'none' } },
  { id: 'over', name: 'Текст поверх видео', dur: 4, place: 'overlay', sample: 'Текст поверх видео', s: { font: 'Arial', size: 7, bold: true, vPos: 'bottom', bgOpacity: 0.45, animIn: 'fade', animOut: 'fade' } },
  { id: 'caption', name: 'Простая подпись', dur: 3, place: 'overlay', sample: 'Подпись', s: { font: 'Segoe UI', size: 5, align: 'left', vPos: 'bottom', bgOpacity: 0, animIn: 'fade', animOut: 'fade', animDur: 0.4 } },
];
const hexRgba = (h, a) => `rgba(${parseInt(h.slice(1, 3), 16)},${parseInt(h.slice(3, 5), 16)},${parseInt(h.slice(5, 7), 16)},${a})`;
const titleLabel = (s) => (s.text.split('\n').find((l) => l.trim()) || 'Титры').trim();

/** Рисует титры в контейнер div (класс tt) в момент t от начала титров. full — заставка на всю видеодорожку
    (фон закрывает кадр), иначе надпись поверх видео (фон только под текстом). box — размер кадра в пикселях. */
function renderTitle(div, s, t, dur, box, full) {
  let n = div._tt;
  if (!n) { n = document.createElement('div'); n.className = 'tt-t'; div.append(n); div._tt = n; }
  const fs = (s.size / 100) * box.h, pad = box.h * 0.06;
  const jc = { top: 'flex-start', middle: 'center', bottom: 'flex-end' }[s.vPos];
  const ai = { left: 'flex-start', center: 'center', right: 'flex-end' }[s.align];
  Object.assign(div.style, { background: full ? hexRgba(s.bgColor, s.bgOpacity) : 'transparent', justifyContent: jc, alignItems: ai, padding: pad + 'px' });
  const op = Math.min(s.animDur, dur / 2);
  let opacity = 1, tx = 0, ty = 0, sc = 1, text = s.text;
  if (!s.scroll) {
    const H = box.h * 0.12, W = box.w * 0.15;
    const apply = (kind, a, out) => {
      const k = 1 - a, sg = out ? -1 : 1;
      if (kind === 'fade') opacity *= a;
      else if (kind === 'zoom') { opacity *= a; sc *= 0.6 + 0.4 * a; }
      else if (kind === 'slideup') { ty += sg * k * H; opacity *= a; }
      else if (kind === 'slidedown') { ty -= sg * k * H; opacity *= a; }
      else if (kind === 'slideleft') { tx += sg * k * W; opacity *= a; }
      else if (kind === 'slideright') { tx -= sg * k * W; opacity *= a; }
      else if (kind === 'typewriter' && !out) text = text.slice(0, Math.ceil(text.length * a));
    };
    apply(s.animIn, clamp(t / op, 0, 1), false);
    apply(s.animOut, clamp((dur - t) / op, 0, 1), true);
  }
  Object.assign(n.style, {
    fontFamily: `"${s.font}", sans-serif`, fontSize: fs + 'px', color: s.color, fontWeight: s.bold ? 'bold' : 'normal', fontStyle: s.italic ? 'italic' : 'normal',
    textAlign: s.align, lineHeight: '1.2', whiteSpace: 'pre-wrap', maxWidth: '100%', boxSizing: 'border-box', padding: '0.15em 0.4em', borderRadius: '0.1em',
    background: full || s.bgOpacity <= 0 ? 'none' : hexRgba(s.bgColor, s.bgOpacity), opacity: String(opacity),
  });
  n.textContent = text || '\u200b';
  if (s.scroll) {
    Object.assign(n.style, { position: 'absolute', left: pad + 'px', right: pad + 'px', top: '0', maxWidth: 'none', background: 'none', opacity: '1' });
    n.style.transform = `translateY(${box.h - clamp(t / dur, 0, 1) * (box.h + n.offsetHeight)}px)`;
  } else {
    Object.assign(n.style, { position: 'static', left: '', right: '', top: '' });
    n.style.transform = `translate(${tx}px,${ty}px) scale(${sc})`;
  }
}
