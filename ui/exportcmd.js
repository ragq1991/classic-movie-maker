'use strict';
/* Экспорт: построение команды FFmpeg по проекту. Чистые функции без DOM (проверяются в tests/export через node).
   Соответствие предпросмотру: эффекты (fx.js), переходы (xfade), титры (drawtext), громкость и fade звука (audio.js).
   Результат: { args, script, files, total, width, height, fps, ext }.
   В args и script остаются подстановки, которые выполняет Rust: {SCRIPT} — файл фильтров, {TMP} — папка вспомогательных файлов. */
const ExportBuilder = (() => {
  const nf = (x) => String(Number(Number(x).toFixed(6)));
  const hex = (c) => '0x' + c.slice(1).toUpperCase();
  const clampN = (v, a, b) => Math.min(b, Math.max(a, v));
  const dur = (c) => c.outPoint - c.inPoint;
  /** Путь внутри фильтра: прямые слэши, двоеточие экранировано (применяется внутри одинарных кавычек). */
  const ffq = (p) => p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, '');

  const FONT_FILES = {
    'Arial': ['arial.ttf', 'arialbd.ttf', 'ariali.ttf', 'arialbi.ttf'],
    'Times New Roman': ['times.ttf', 'timesbd.ttf', 'timesi.ttf', 'timesbi.ttf'],
    'Verdana': ['verdana.ttf', 'verdanab.ttf', 'verdanai.ttf', 'verdanaz.ttf'],
    'Tahoma': ['tahoma.ttf', 'tahomabd.ttf', 'tahoma.ttf', 'tahomabd.ttf'],
    'Georgia': ['georgia.ttf', 'georgiab.ttf', 'georgiai.ttf', 'georgiaz.ttf'],
    'Courier New': ['cour.ttf', 'courbd.ttf', 'couri.ttf', 'courbi.ttf'],
    'Comic Sans MS': ['comic.ttf', 'comicbd.ttf', 'comici.ttf', 'comicz.ttf'],
    'Impact': ['impact.ttf', 'impact.ttf', 'impact.ttf', 'impact.ttf'],
    'Trebuchet MS': ['trebuc.ttf', 'trebucbd.ttf', 'trebucit.ttf', 'trebucbi.ttf'],
    'Segoe UI': ['segoeui.ttf', 'segoeuib.ttf', 'segoeuii.ttf', 'segoeuiz.ttf'],
  };
  function fontPath(spec, opt, caps) {
    if (opt.fontResolver) return opt.fontResolver(spec);
    const set = FONT_FILES[spec.font] || FONT_FILES.Arial;
    const dir = (caps && caps.fontsDir) || 'C:\\Windows\\Fonts';
    return `${dir.replace(/[\\/]+$/, '')}/${set[(spec.bold ? 1 : 0) + (spec.italic ? 2 : 0)]}`;
  }

  /* ---------- форматы и кодеки ---------- */
  const FORMATS = {
    mp4h264: { label: 'MP4 (H.264)', ext: 'mp4', v: ['libx264'], a: ['aac'], extra: ['-movflags', '+faststart'] },
    mp4h265: { label: 'MP4 (H.265)', ext: 'mp4', v: ['libx265'], a: ['aac'], extra: ['-movflags', '+faststart', '-tag:v', 'hvc1'] },
    mkv: { label: 'MKV', ext: 'mkv', v: ['libx264', 'libx265', 'libvpx-vp9'], a: ['aac', 'libopus', 'libvorbis', 'libmp3lame'], extra: [] },
    avi: { label: 'AVI', ext: 'avi', v: ['libx264', 'mpeg4'], a: ['libmp3lame', 'aac'], extra: [] },
    webm: { label: 'WebM', ext: 'webm', v: ['libvpx-vp9'], a: ['libopus', 'libvorbis'], extra: [] },
    wmv: { label: 'WMV', ext: 'wmv', v: ['wmv2'], a: ['wmav2'], extra: [] },
  };
  const CODEC_NAMES = { libx264: 'H.264', libx265: 'H.265 (HEVC)', 'libvpx-vp9': 'VP9', mpeg4: 'MPEG-4', wmv2: 'WMV 8', aac: 'AAC', libopus: 'Opus', libvorbis: 'Vorbis', libmp3lame: 'MP3', wmav2: 'WMA' };
  const PROFILES = [['project', 'Как в проекте'], ['480', '480p'], ['720', '720p (HD)'], ['1080', '1080p (Full HD)'], ['1440', '1440p (2K)'], ['2160', '2160p (4K)'], ['custom', 'Свой размер']];
  const QUALITY = { // значения CRF по кодекам; mpeg4 — qscale
    low: { libx264: 28, libx265: 32, 'libvpx-vp9': 38, mpeg4: 10 },
    medium: { libx264: 23, libx265: 28, 'libvpx-vp9': 32, mpeg4: 5 },
    high: { libx264: 20, libx265: 24, 'libvpx-vp9': 28, mpeg4: 3 },
    best: { libx264: 17, libx265: 20, 'libvpx-vp9': 24, mpeg4: 2 },
  };
  const PRESETS = { fast: 'veryfast', balanced: 'medium', slow: 'slow' };
  const HW = { nvenc: 'NVIDIA NVENC', qsv: 'Intel Quick Sync', amf: 'AMD AMF' };

  /** Доступные аппаратные кодировщики: { libx264: ['nvenc', ...], libx265: [...] } по выводу `ffmpeg -encoders`. */
  function parseEncoders(text) {
    const has = (n) => new RegExp(`\\s${n}\\s`).test(text || '');
    const out = { libx264: [], libx265: [] };
    ['nvenc', 'qsv', 'amf'].forEach((hw) => { if (has('h264_' + hw)) out.libx264.push(hw); if (has('hevc_' + hw)) out.libx265.push(hw); });
    return out;
  }
  const encoderOk = (text, name) => new RegExp(`\\s${name}\\s`).test(text || '');

  function resolveSize(project, opt) {
    const pw = project.video.width, ph = project.video.height, ev = (v) => Math.max(2, Math.round(v / 2) * 2);
    let W, H;
    if (opt.profile === 'custom') { W = ev(opt.width); H = ev(opt.height); }
    else if (!opt.profile || opt.profile === 'project') { W = ev(pw); H = ev(ph); }
    else { H = ev(+opt.profile); W = ev((H * pw) / ph); }
    if (W > 7680 || H > 7680) throw new Error('Слишком большое разрешение.');
    return { W, H };
  }

  /* ---------- эффекты клипа ---------- */
  function geomFilters(effects) {
    const f = [];
    for (const e of effects || []) {
      if (e.kind === 'mirror') f.push('hflip');
      else if (e.kind === 'flip') f.push('vflip');
      else if (e.kind === 'rotate') f.push(e.amount === 90 ? 'transpose=1' : e.amount === 270 ? 'transpose=2' : 'hflip,vflip');
    }
    return f;
  }
  /** Матрица цвета 3×3 (строки R, G, B) — те же матрицы, что в CSS-фильтрах предпросмотра. */
  const cmix = (m) => `colorchannelmixer=rr=${nf(m[0][0])}:rg=${nf(m[0][1])}:rb=${nf(m[0][2])}:gr=${nf(m[1][0])}:gg=${nf(m[1][1])}:gb=${nf(m[1][2])}:br=${nf(m[2][0])}:bg=${nf(m[2][1])}:bb=${nf(m[2][2])}`;
  const grayM = (a) => { const k = 1 - a; return [[0.2126 + 0.7874 * k, 0.7152 - 0.7152 * k, 0.0722 - 0.0722 * k], [0.2126 - 0.2126 * k, 0.7152 + 0.2848 * k, 0.0722 - 0.0722 * k], [0.2126 - 0.2126 * k, 0.7152 - 0.7152 * k, 0.0722 + 0.9278 * k]]; };
  const satM = (s) => [[0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s], [0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s], [0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s]];
  const hueM = (deg) => { const r = (deg * Math.PI) / 180, c = Math.cos(r), n = Math.sin(r); return [[0.213 + c * 0.787 - n * 0.213, 0.715 - c * 0.715 - n * 0.715, 0.072 - c * 0.072 + n * 0.928], [0.213 - c * 0.213 + n * 0.143, 0.715 + c * 0.285 + n * 0.14, 0.072 - c * 0.072 - n * 0.283], [0.213 - c * 0.213 - n * 0.787, 0.715 - c * 0.715 + n * 0.715, 0.072 + c * 0.928 + n * 0.072]]; };
  const mix = (f) => `colorchannelmixer=rr=${nf(f)}:gg=${nf(f)}:bb=${nf(f)}`; // умножение яркости (как brightness() в CSS)
  function colorFilters(effects, H, d) {
    const f = [];
    for (const e of effects || []) {
      const a = e.amount;
      switch (e.kind) {
        case 'grayscale': f.push(cmix(grayM(a / 100))); break;
        case 'sepia': {
          const k = a / 100, m = (base, diag) => (diag ? 1 + (base - 1) * k : base * k);
          f.push(cmix([[m(0.393, 1), m(0.769, 0), m(0.189, 0)], [m(0.349, 0), m(0.686, 1), m(0.168, 0)], [m(0.272, 0), m(0.534, 0), m(0.131, 1)]]));
          break;
        }
        case 'blur': { const s = (a / 100) * 0.03 * H; if (s >= 0.1) f.push(`gblur=sigma=${nf(s)}`); break; }
        case 'sharpen': if (a > 0) f.push(`unsharp=lx=5:ly=5:la=${nf((a / 100) * 1.5)}:cx=5:cy=5:ca=0`); break;
        case 'brightness': f.push(mix(Math.max(0, 1 + a / 100))); break;
        case 'darken': f.push(mix(1 - a / 100)); break;
        case 'lighten': f.push(mix(1 + a / 100)); break;
        case 'contrast': { const c = nf(Math.max(0, 1 + a / 100)); f.push(`lutrgb=r='clip((val-maxval/2)*${c}+maxval/2,0,maxval)':g='clip((val-maxval/2)*${c}+maxval/2,0,maxval)':b='clip((val-maxval/2)*${c}+maxval/2,0,maxval)'`); break; }
        case 'saturation': f.push(cmix(satM(Math.max(0, 1 + a / 100)))); break;
        case 'hue': f.push(cmix(hueM(a))); break;
        case 'fadein': f.push(`fade=t=in:st=0:d=${nf(Math.min(a, d))}`); break;
        case 'fadeout': { const x = Math.min(a, d); f.push(`fade=t=out:st=${nf(d - x)}:d=${nf(x)}`); break; }
        default: break;
      }
    }
    return f;
  }

  /* ---------- титры ---------- */
  /** drawtext для титров. t0 — начало титров во времени потока, full — заставка (фон — сам клип), enable — только в интервале. */
  function drawTitle(spec, o) {
    const { W, H, t0, d } = o, fs = Math.round((spec.size / 100) * H * 100) / 100, margin = H * 0.06;
    const ad = Math.max(0.05, Math.min(spec.animDur, d / 2)), st = nf(t0), en = nf(t0 + d), Hf = H * 0.12, Wf = W * 0.15;
    const inK = `min(1,max(0,(t-${st})/${nf(ad)}))`, outK = `min(1,max(0,(${en}-t)/${nf(ad)}))`;
    let alpha = [], dx = [], dy = [];
    if (!spec.scroll) {
      const anim = (kind, K, out) => {
        const k = `(1-${K})`, sg = out ? '-' : '+';
        if (kind === 'fade' || kind === 'zoom' || kind === 'typewriter') alpha.push(K);
        else if (kind === 'slideup') { dy.push(`${sg}${k}*${nf(Hf)}`); alpha.push(K); }
        else if (kind === 'slidedown') { dy.push(`${out ? '+' : '-'}${k}*${nf(Hf)}`); alpha.push(K); }
        else if (kind === 'slideleft') { dx.push(`${sg}${k}*${nf(Wf)}`); alpha.push(K); }
        else if (kind === 'slideright') { dx.push(`${out ? '+' : '-'}${k}*${nf(Wf)}`); alpha.push(K); }
      };
      anim(spec.animIn, inK, false);
      anim(spec.animOut, outK, true);
    }
    const bx = { left: `${nf(margin)}`, center: '(w-text_w)/2', right: `w-text_w-${nf(margin)}` }[spec.align];
    const byv = { top: `${nf(margin)}`, middle: '(h-text_h)/2', bottom: `h-text_h-${nf(margin)}` }[spec.vPos];
    const x = `${bx}${dx.join('')}`;
    const y = spec.scroll ? `${H}-(t-${st})/${nf(d)}*(${H}+text_h)` : `${byv}${dy.join('')}`;
    const p = [
      `fontfile='${ffq(o.fontfile)}'`, `textfile='${o.textfile}'`, `fontsize=${nf(fs)}`, `fontcolor=${hex(spec.color)}`,
      `x='${x}'`, `y='${y}'`,
    ];
    if (alpha.length) p.push(`alpha='${alpha.join('*')}'`);
    if (o.caps && o.caps.drawtextAlign) p.push(`text_align=${spec.align}`);
    if (!o.full && spec.bgOpacity > 0) p.push(`box=1:boxcolor=${hex(spec.bgColor)}@${nf(spec.bgOpacity)}:boxborderw=${nf(Math.round(fs * 0.2))}`);
    if (o.enable) p.push(`enable='between(t,${st},${en})'`);
    return 'drawtext=' + p.join(':');
  }
  const premul = (hexColor, op) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(hexColor.slice(i, i + 2), 16) * op).toString(16).padStart(2, '0')).join('');

  /* ---------- сборка ---------- */
  function build(project, opt, caps) {
    caps = caps || {};
    const fmt = FORMATS[opt.format];
    if (!fmt) throw new Error('Неизвестный формат.');
    const vcodec = fmt.v.includes(opt.vcodec) ? opt.vcodec : fmt.v[0];
    const acodec = fmt.a.includes(opt.acodec) ? opt.acodec : fmt.a[0];
    const { W, H } = resolveSize(project, opt);
    const F = opt.fps || project.video.fps || 30;
    if (!(F > 0 && F <= 240)) throw new Error('Некорректная частота кадров.');
    const clips = project.timeline.clips;
    const vclips = clips.filter((c) => c.track === 'video');
    const total = clips.reduce((m, c) => Math.max(m, c.start + dur(c)), 0);
    if (!(total > 0)) throw new Error('В фильме нет клипов: добавьте клипы на раскадровку.');
    const media = (c) => project.media.find((m) => m.id === c.mediaId);
    const inputs = [], lines = [], files = [], aparts = [];
    const addInput = (a) => inputs.push(a) - 1;
    const addText = (text) => { const name = `t${files.length}.txt`; files.push({ name, content: text.replace(/\r\n?/g, '\n') }); return `{TMP}/${name}`; };

    /* видео: клипы видеодорожки */
    vclips.forEach((c, i) => {
      const d = dur(c), fx = c.effects || [];
      let chain;
      if (c.title) {
        const bg = premul(c.title.bgColor, c.title.bgOpacity);
        chain = `color=c=${hex(bg)}:s=${W}x${H}:r=${nf(F)}:d=${nf(d)},format=yuv420p,` +
          drawTitle(c.title, { W, H, t0: 0, d, full: true, enable: false, fontfile: fontPath(c.title, opt, caps), textfile: addText(c.title.text), caps });
        const tg = geomFilters(fx); // как в предпросмотре: переворот/зеркало/поворот действуют на всю заставку вместе с текстом
        if (tg.length) chain += `,${tg.join(',')},scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=bicubic,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1`;
      } else {
        const m = media(c);
        if (!m) throw new Error('Материал клипа не найден в проекте.');
        const k = m.kind === 'image' ? addInput(['-loop', '1', '-framerate', String(F), '-t', nf(d), '-i', m.path]) : addInput(['-ss', nf(c.inPoint), '-t', nf(d), '-i', m.path]);
        const geo = geomFilters(fx);
        chain = `[${k}:v:0]${geo.length ? geo.join(',') + ',' : ''}scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=bicubic,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${nf(F)},format=yuv420p`;
        if (m.kind === 'video' && m.audioTracks && m.audioTracks.length && !c.muted && c.volume > 0) aparts.push({ k, c, i });
      }
      const col = colorFilters(fx, H, d);
      lines.push(`${chain}${col.length ? ',' + col.join(',') : ''},format=yuv420p,setpts=PTS-STARTPTS,settb=AVTB[v${i}]`);
    });
    /* склейка с переходами */
    let acc = null, accDur = 0;
    vclips.forEach((c, i) => {
      const d = dur(c);
      if (i === 0) { acc = '[v0]'; accDur = d; return; }
      const tr = c.transition, out = `[x${i}]`;
      if (tr && tr.duration > 0) {
        lines.push(`${acc}[v${i}]xfade=transition=${tr.kind}:duration=${nf(tr.duration)}:offset=${nf(accDur - tr.duration)},settb=AVTB,format=yuv420p${out}`);
        accDur += d - tr.duration;
      } else {
        lines.push(`${acc}[v${i}]concat=n=2:v=1:a=0,fps=${nf(F)},settb=AVTB,format=yuv420p${out}`);
        accDur += d;
      }
      acc = out;
    });
    /* подложка, дополнение до длины фильма, надписи поверх видео */
    const post = [];
    if (!acc) { lines.push(`color=c=black:s=${W}x${H}:r=${nf(F)}:d=${nf(total)},format=yuv420p,settb=AVTB[vbase]`); acc = '[vbase]'; accDur = total; }
    else if (accDur < total - 0.001) post.push(`tpad=stop_mode=add:stop_duration=${nf(total - accDur)}:color=black`);
    clips.filter((c) => c.track === 'titles' && c.title).forEach((c) => {
      post.push(drawTitle(c.title, { W, H, t0: c.start, d: dur(c), full: false, enable: true, fontfile: fontPath(c.title, opt, caps), textfile: addText(c.title.text), caps }));
    });
    lines.push(`${acc}${post.length ? post.join(',') + ',' : ''}format=yuv420p[vout]`);

    /* звук */
    clips.filter((c) => (c.track === 'audio' || c.track === 'audio2') && !c.muted && c.volume > 0).forEach((c) => {
      const m = media(c);
      if (!m) throw new Error('Материал клипа не найден в проекте.');
      aparts.push({ k: addInput(['-ss', nf(c.inPoint), '-t', nf(dur(c)), '-i', m.path]), c, i: -1 });
    });
    const alabels = [];
    aparts.forEach(({ k, c, i }, n) => {
      const d = dur(c), f = ['aresample=48000', 'aformat=sample_fmts=fltp:channel_layouts=stereo', 'asetpts=PTS-STARTPTS'];
      if (c.volume < 0.9999) f.push(`volume=${nf(c.volume)}`);
      if (c.fadeIn > 0) f.push(`afade=t=in:st=0:d=${nf(Math.min(c.fadeIn, d))}`);
      if (c.fadeOut > 0) { const x = Math.min(c.fadeOut, d); f.push(`afade=t=out:st=${nf(d - x)}:d=${nf(x)}`); }
      if (i >= 0) { // перекрёстное затухание звука на переходах между видеоклипами
        const next = vclips[i + 1], prev = i > 0;
        const dip = (kind) => kind === 'fadeblack' || kind === 'fadewhite'; // у них гаснет раньше (кривая xfade)
        if (next && next.transition && next.transition.duration > 0) {
          const t = Math.min(next.transition.duration, d);
          f.push(`afade=t=out:st=${nf(d - t)}:d=${nf(dip(next.transition.kind) ? 0.22 * t : t)}`);
        }
        if (prev && c.transition && c.transition.duration > 0) {
          const t = Math.min(c.transition.duration, d);
          if (dip(c.transition.kind)) f.push(`volume=enable='lt(t,${nf(0.21 * t)})':volume=0`, `afade=t=in:st=${nf(0.21 * t)}:d=${nf(0.79 * t)}`);
          else f.push(`afade=t=in:st=0:d=${nf(t)}`);
        }
      }
      f.push(`atrim=0:${nf(d)}`);
      const ms = Math.max(0, Math.round(c.start * 1000));
      if (ms > 0) f.push(`adelay=${ms}|${ms}`);
      lines.push(`[${k}:a:0]${f.join(',')}[a${n}]`);
      alabels.push(`[a${n}]`);
    });
    if (!alabels.length) lines.push(`anullsrc=r=48000:cl=stereo,atrim=0:${nf(total)},asetpts=PTS-STARTPTS[aout]`);
    else {
      const mixed = alabels.length === 1 ? `${alabels[0]}anull`
        : caps.amixNormalize ? `${alabels.join('')}amix=inputs=${alabels.length}:duration=longest:normalize=0:dropout_transition=0`
          : `${alabels.join('')}amix=inputs=${alabels.length}:duration=longest:dropout_transition=0,volume=${alabels.length}`;
      lines.push(`${mixed},apad=whole_dur=${nf(total)},atrim=0:${nf(total)},alimiter=limit=0.98[aout]`);
    }

    /* кодеки */
    const args = [];
    inputs.forEach((a) => args.push(...a));
    args.push(caps.scriptOpt || '-filter_complex_script', '{SCRIPT}', '-map', '[vout]', '-map', '[aout]'); // в FFmpeg 7+ опция заменена на -/filter_complex
    args.push(...videoArgs(opt, vcodec, caps), ...audioArgs(opt, acodec), '-r', nf(F), '-t', nf(total), ...fmt.extra);
    return { args, script: lines.join(';\n'), files, total, width: W, height: H, fps: F, ext: fmt.ext, vcodec, acodec };
  }

  function videoArgs(opt, vcodec, caps) {
    const q = QUALITY[opt.quality] || QUALITY.medium, preset = PRESETS[opt.speed] || 'medium';
    const kbps = Math.round(clampN(+opt.vbitrate || 4000, 100, 200000));
    const byRate = opt.mode === 'bitrate' || vcodec === 'wmv2';
    const hw = opt.hw && (vcodec === 'libx264' || vcodec === 'libx265') && caps.hw && (caps.hw[vcodec] || []).includes(opt.hw) ? opt.hw : null;
    if (hw) {
      const base = vcodec === 'libx264' ? 'h264' : 'hevc', c = q[vcodec];
      const a = ['-c:v', `${base}_${hw}`];
      if (hw === 'nvenc') a.push('-preset', 'p5', ...(byRate ? ['-rc', 'vbr', '-b:v', `${kbps}k`] : ['-rc', 'vbr', '-cq', String(c), '-b:v', '0']));
      else if (hw === 'qsv') a.push(...(byRate ? ['-b:v', `${kbps}k`] : ['-global_quality', String(c)]));
      else a.push('-quality', 'quality', ...(byRate ? ['-rc', 'vbr_peak', '-b:v', `${kbps}k`] : ['-rc', 'cqp', '-qp_i', String(c), '-qp_p', String(c), '-qp_b', String(c)]));
      return [...a, '-pix_fmt', 'yuv420p'];
    }
    if (vcodec === 'libx264' || vcodec === 'libx265') {
      return ['-c:v', vcodec, '-preset', preset, ...(byRate ? ['-b:v', `${kbps}k`] : ['-crf', String(q[vcodec])]), '-pix_fmt', 'yuv420p'];
    }
    if (vcodec === 'libvpx-vp9') {
      return ['-c:v', vcodec, '-deadline', 'good', '-cpu-used', opt.speed === 'slow' ? '1' : opt.speed === 'fast' ? '4' : '2', '-row-mt', '1', ...(byRate ? ['-b:v', `${kbps}k`] : ['-crf', String(q[vcodec]), '-b:v', '0']), '-pix_fmt', 'yuv420p'];
    }
    if (vcodec === 'mpeg4') return ['-c:v', 'mpeg4', ...(byRate ? ['-b:v', `${kbps}k`] : ['-q:v', String(q.mpeg4)]), '-pix_fmt', 'yuv420p'];
    return ['-c:v', vcodec, '-b:v', `${kbps}k`, '-pix_fmt', 'yuv420p']; // wmv2
  }
  function audioArgs(opt, acodec) {
    const k = Math.round(clampN(+opt.abitrate || 192, 32, 512));
    return ['-c:a', acodec, '-b:a', `${k}k`, '-ar', '48000', '-ac', '2'];
  }

  return { build, FORMATS, PROFILES, QUALITY, HW, CODEC_NAMES, resolveSize, parseEncoders, encoderOk, FONT_FILES, ffq, geomFilters, colorFilters, drawTitle };
})();
if (typeof module !== 'undefined') module.exports = ExportBuilder;
