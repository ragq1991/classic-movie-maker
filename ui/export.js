'use strict';
/* Экспорт фильма: диалог настроек, прогресс, отмена. Команду FFmpeg строит ExportBuilder (exportcmd.js),
   запускает и контролирует Rust (export_start / export_cancel). */

let exportRunning = false, exportCaps = null, exportProg = null;
const EXPORT_KEY = 'mm2.export';
const exportDefaults = () => ({ format: 'mp4h264', vcodec: 'libx264', acodec: 'aac', profile: 'project', width: 1280, height: 720, fps: 0, mode: 'crf', quality: 'high', speed: 'balanced', vbitrate: 5000, abitrate: 192, hw: '' });
function loadExportOpt() {
  try { return { ...exportDefaults(), ...JSON.parse(localStorage.getItem(EXPORT_KEY) || '{}') }; } catch { return exportDefaults(); }
}
const saveExportOpt = (o) => { try { localStorage.setItem(EXPORT_KEY, JSON.stringify(o)); } catch { /* хранилище недоступно */ } };

async function getExportCaps() {
  if (!exportCaps) {
    const raw = await call('export_caps');
    exportCaps = { scriptOpt: !raw.options || /filter_complex_script/.test(raw.options) ? '-filter_complex_script' : '-/filter_complex', version: raw.version || '', drawtextAlign: /text_align/.test(raw.drawtext), amixNormalize: /normalize/.test(raw.amix), fontsDir: raw.fontsDir, encoders: raw.encoders, hw: ExportBuilder.parseEncoders(raw.encoders) };
  }
  return exportCaps;
}
const fmtElapsed = (s) => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return `${h ? h + ':' : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`; };

function showExport() {
  if (exportRunning) { status('Экспорт уже выполняется.'); return; }
  if (!project || totalDuration() <= 0) { status('В фильме нет клипов: добавьте клипы на раскадровку.'); return; }
  const opt = loadExportOpt();
  const B = ExportBuilder, body = el('div', 'exd');
  const field = (label, node) => { const l = el('label'); l.append(el('span', null, label), node); body.append(l); return node; };
  const select = (opts, val, f) => { const s = el('select'); opts.forEach(([v, n]) => { const o = el('option', null, n); o.value = v; s.append(o); }); s.value = val; s.onchange = () => f(s.value); return s; };
  const num = (val, min, max, step, f) => { const i = el('input'); i.type = 'number'; i.min = min; i.max = max; i.step = step; i.value = val; i.style.cssText = 'width:90px;font:inherit'; i.oninput = () => { f(parseFloat(i.value) || 0); sum(); }; return i; };
  const summary = el('div', 'tr-note'), hwRow = el('label'), hwBox = el('input');
  hwBox.type = 'checkbox';
  const fmt = () => B.FORMATS[opt.format];
  const holders = {};
  const sum = () => {
    let r;
    try { r = B.resolveSize(project, opt); } catch (e) { summary.textContent = e.message; return; }
    const fps = opt.fps || project.video.fps, d = totalDuration();
    let t = `${r.W}×${r.H}, ${fps} кадр/с, длительность ${fmtElapsed(d)}`;
    if (opt.mode === 'bitrate' || opt.vcodec === 'wmv2') t += `, размер ≈ ${(((opt.vbitrate + opt.abitrate) * d) / 8 / 1024).toFixed(1)} МБ`;
    summary.textContent = t;
  };
  const refresh = () => { // зависимые поля
    const f = fmt();
    if (!f.v.includes(opt.vcodec)) opt.vcodec = f.v[0];
    if (!f.a.includes(opt.acodec)) opt.acodec = f.a[0];
    holders.v.textContent = ''; f.v.forEach((c) => { const o = el('option', null, B.CODEC_NAMES[c]); o.value = c; holders.v.append(o); }); holders.v.value = opt.vcodec;
    holders.a.textContent = ''; f.a.forEach((c) => { const o = el('option', null, B.CODEC_NAMES[c]); o.value = c; holders.a.append(o); }); holders.a.value = opt.acodec;
    holders.custom.style.display = opt.profile === 'custom' ? 'flex' : 'none';
    const rate = opt.mode === 'bitrate' || opt.vcodec === 'wmv2';
    holders.quality.parentElement.style.display = rate ? 'none' : 'flex';
    holders.vb.parentElement.style.display = rate ? 'flex' : 'none';
    holders.mode.disabled = opt.vcodec === 'wmv2';
    const hw = exportCaps && (exportCaps.hw[opt.vcodec] || []);
    hwRow.style.display = hw && hw.length ? 'flex' : 'none';
    if (hw && hw.length) { hwBox.checked = !!opt.hw && hw.includes(opt.hw); hwRow.lastChild.textContent = ` ${B.HW[hw[0]]}`; }
    sum();
  };
  holders.fmt = field('Формат', select(Object.entries(B.FORMATS).map(([k, v]) => [k, v.label]), opt.format, (v) => { opt.format = v; refresh(); }));
  holders.profile = field('Разрешение', select(B.PROFILES, opt.profile, (v) => { opt.profile = v; refresh(); }));
  const cw = num(opt.width, 64, 7680, 2, (v) => { opt.width = v; }), ch = num(opt.height, 64, 7680, 2, (v) => { opt.height = v; });
  const custom = el('label'); custom.append(el('span', null, 'Ширина × высота'), cw, el('span', null, '×'), ch); body.append(custom); holders.custom = custom;
  field('Частота кадров', select([['0', `Как в проекте (${project.video.fps})`], ...[24, 25, 30, 50, 60].map((v) => [String(v), `${v} кадр/с`])], String(opt.fps), (v) => { opt.fps = +v; sum(); }));
  holders.v = field('Видеокодек', select([], '', (v) => { opt.vcodec = v; refresh(); }));
  holders.a = field('Аудиокодек', select([], '', (v) => { opt.acodec = v; sum(); }));
  holders.mode = field('Режим', select([['crf', 'По качеству'], ['bitrate', 'По битрейту']], opt.mode, (v) => { opt.mode = v; refresh(); }));
  holders.quality = field('Качество', select([['low', 'Низкое (малый файл)'], ['medium', 'Среднее'], ['high', 'Высокое'], ['best', 'Максимальное']], opt.quality, (v) => { opt.quality = v; }));
  holders.vb = field('Видеобитрейт, кбит/с', num(opt.vbitrate, 100, 200000, 100, (v) => { opt.vbitrate = v; }));
  field('Скорость кодирования', select([['fast', 'Быстро'], ['balanced', 'Сбалансированно'], ['slow', 'Лучшее сжатие (медленно)']], opt.speed, (v) => { opt.speed = v; }));
  field('Битрейт звука, кбит/с', select([96, 128, 160, 192, 256, 320].map((v) => [String(v), String(v)]), String(opt.abitrate), (v) => { opt.abitrate = +v; sum(); }));
  hwRow.append(el('span', null, 'Аппаратное ускорение'), hwBox, el('span', null, '')); hwRow.style.display = 'none'; body.append(hwRow);
  hwBox.onchange = () => { const hw = exportCaps.hw[opt.vcodec] || []; opt.hw = hwBox.checked && hw.length ? hw[0] : ''; };
  body.append(summary);
  refresh();
  getExportCaps().then(refresh).catch((e) => status(errText(e)));
  dialog('Сохранение фильма', body, [
    { label: 'Экспорт…', primary: true, onClick: () => { saveExportOpt(opt); startExport({ ...opt }); } },
    { label: 'Отмена' },
  ]);
}

async function startExport(opt) {
  try {
    const caps = await getExportCaps();
    const fmt = ExportBuilder.FORMATS[opt.format];
    const spec = ExportBuilder.build(project, { ...opt, fps: opt.fps || project.video.fps }, caps);
    if (!ExportBuilder.encoderOk(caps.encoders, spec.vcodec) || !ExportBuilder.encoderOk(caps.encoders, spec.acodec)) {
      showError(`В вашей сборке FFmpeg нет кодировщика «${ExportBuilder.CODEC_NAMES[ExportBuilder.encoderOk(caps.encoders, spec.vcodec) ? spec.acodec : spec.vcodec]}». Выберите другой формат или кодек.`);
      return;
    }
    const base = (project.name || 'Фильм').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'Фильм';
    const out = await call('pick_export_path', { name: `${base}.${fmt.ext}`, ext: fmt.ext, label: fmt.label });
    if (!out) return;
    await runExport({ args: spec.args, script: spec.script, files: spec.files, output: out }, spec.total, out);
  } catch (e) { showError(errText(e)); }
}

async function runExport(spec, total, out) {
  exportRunning = true; exportProg = null;
  const t0 = Date.now(), body = el('div', 'exp');
  const bar = el('div', 'pbar'), fill = el('div', 'pfill'); bar.append(fill);
  const info = el('div', null, 'Подготовка…'), eta = el('div', 'tr-note', '');
  body.append(el('div', null, `Сохранение: ${out}`), bar, info, eta);
  let cancelBtn;
  const d = dialog('Экспорт фильма', body, [{ label: 'Отмена', onClick: () => { call('export_cancel'); cancelBtn.disabled = true; cancelBtn.textContent = 'Отмена…'; return false; } }], () => { if (exportRunning) call('export_cancel'); });
  cancelBtn = d.btns[0];
  const tick = () => {
    const p = exportProg; if (!p) return;
    const frac = Math.min(1, p.seconds / total), el_ = (Date.now() - t0) / 1000;
    fill.style.width = `${(frac * 100).toFixed(1)}%`;
    info.textContent = `Готово ${(frac * 100).toFixed(0)}% (${fmtElapsed(p.seconds)} из ${fmtElapsed(total)})`;
    const left = p.speed > 0 ? (total - p.seconds) / p.speed : frac > 0.02 ? el_ / frac - el_ : null;
    eta.textContent = `Прошло ${fmtElapsed(el_)}${left != null ? `, осталось ≈ ${fmtElapsed(left)}` : ''}${p.speed > 0 ? `, скорость ×${p.speed.toFixed(1)}` : ''}`;
  };
  const un = TAURI && TAURI.event ? await TAURI.event.listen('export-progress', (e) => { exportProg = e.payload; tick(); }) : null;
  let res = null, err = null;
  try { res = await call('export_start', { spec }); } catch (e) { err = errText(e); }
  if (un) un();
  exportRunning = false; d.close();
  if (err) { showExportError(err); return; }
  if (res === 'cancelled') { status('Экспорт отменён.'); return; }
  status(`Фильм сохранён: ${out}`);
  const msg = el('div'); msg.append(el('div', null, `Фильм сохранён за ${fmtElapsed((Date.now() - t0) / 1000)}.`), el('div', 'tr-note', out));
  dialog('Экспорт завершён', msg, [{ label: 'Показать в папке', onClick: () => { call('reveal_file', { path: out }).catch(() => {}); return false; } }, { label: 'Закрыть', primary: true }]);
}
function showExportError(text) {
  const b = el('div'); b.append(el('div', null, 'Не удалось сохранить фильм:'));
  const pre = el('pre', 'exerr', text); b.append(pre);
  b.append(el('div', 'tr-note', 'Если ошибка связана с аппаратным ускорением, отключите его; при нехватке места выберите другой диск.'));
  dialog('Ошибка экспорта', b, [{ label: 'OK', primary: true }]);
}
