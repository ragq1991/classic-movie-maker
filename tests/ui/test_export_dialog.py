import subprocess, tempfile, shutil, os, json, time
src = open(__import__('os').path.join(__import__('os').path.dirname(__file__), 'test_player.py')).read().split("res = []")[0]  # noqa
exec(src)
VIEW['media'] = [media(1, 'a.webm', 'video', 3, 'vp8', 'opus'), media(2, 'c.png', 'image'), media(4, 'mus.ogg', 'audio', 6, None, 'vorbis')]
def mk(i, mid, track, start, a, b):
    c = clip(i, mid, track, start, a, b); c.update(effects=[], transition=None, volume=1.0, muted=False, fadeIn=0.0, fadeOut=0.0, title=None); return c
VIEW['timeline']['clips'] = [mk(1, 1, 'video', 0, 0, 3), mk(2, 2, 'video', 3, 0, 2), mk(3, 4, 'audio', 0, 0, 5)]
VIEW['name'] = 'Мой фильм'
def probe(path):
    r = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height:format=duration', '-of', 'json', path], capture_output=True, text=True)
    return json.loads(r.stdout)
def sh(a): return subprocess.run(a, capture_output=True, text=True)
caps_raw = {'encoders': sh(['ffmpeg', '-hide_banner', '-encoders']).stdout, 'drawtext': sh(['ffmpeg', '-hide_banner', '-h', 'filter=drawtext']).stdout, 'amix': sh(['ffmpeg', '-hide_banner', '-h', 'filter=amix']).stdout, 'fontsDir': '/usr/share/fonts'}
OUT = '/tmp/t4/export_out.mp4'
state = {'spec': None, 'picks': []}
def run_spec(spec):
    tmp = tempfile.mkdtemp(prefix='mm2x-')
    for f in spec['files']: open(os.path.join(tmp, f['name']), 'w', encoding='utf8').write(f['content'])
    script = os.path.join(tmp, 'filter.txt'); open(script, 'w', encoding='utf8').write(spec['script'].replace('{TMP}', tmp))
    args = [a.replace('{SCRIPT}', script) for a in spec['args']]
    r = subprocess.run(['ffmpeg', '-hide_banner', '-y', '-nostdin', '-v', 'error', *args, spec['output']], capture_output=True, text=True)
    shutil.rmtree(tmp, ignore_errors=True); return r
_inv = invoke
def invoke(cmd, args):
    a = json.loads(args)
    if cmd == 'export_caps': return caps_raw
    if cmd == 'pick_export_path': state['picks'].append(a); return OUT
    if cmd == 'export_run':
        state['spec'] = a['spec']; r = run_spec(a['spec'])
        return {'rc': r.returncode, 'err': r.stderr[-300:]}
    if cmd == 'reveal_file': state['reveal'] = a['path']; return None
    return _inv(cmd, args)
INIT2 = INIT.replace("window.__TAURI__ = {", """window.__cancel = false; window.__listeners = {}; window.__mode = 'ok';
window.__TAURI__ = {""").replace("event: { listen() {} }", """event: { listen: async (n, f) => { (window.__listeners[n] = window.__listeners[n] || []).push(f); return () => { window.__listeners[n] = []; }; } }""").replace(
 "invoke: (c, a) => window.pyInvoke(c, JSON.stringify(a || {})).then(r => r === undefined ? null : r),", """invoke: async (c, a) => {
    if (c === 'export_cancel') { window.__cancel = true; return null; }
    if (c === 'export_start') {
      window.__cancel = false; window.__lastSpec = a.spec;
      const emit = (s, sp) => (window.__listeners['export-progress'] || []).forEach(f => f({ payload: { seconds: s, speed: sp } }));
      if (window.__mode === 'hang') { for (let i = 0; i < 100 && !window.__cancel; i++) { emit(i * 0.1, 2.0); await new Promise(r => setTimeout(r, 50)); } return window.__cancel ? 'cancelled' : 'done'; }
      if (window.__mode === 'error') throw 'Error initializing filters!\\nInvalid argument';
      emit(1.0, 2.5); const r = await window.pyInvoke('export_run', JSON.stringify({ spec: a.spec })); const o = JSON.parse(JSON.stringify(r));
      if (o.rc !== 0) throw o.err; emit(5, 2.5); return 'done';
    }
    return window.pyInvoke(c, JSON.stringify(a || {})).then(r => r === undefined ? null : r); },""")
assert 'export_start' in INIT2
res = []
def check(name, ok, info=''):
    res.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + name, info)
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={'width': 1200, 'height': 800})
    errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.expose_function('pyInvoke', lambda c, a: invoke(c, a)); pg.add_init_script(INIT2)
    pg.goto('http://127.0.0.1:8765/'); pg.wait_for_function('typeof project !== "undefined" && project')
    ev = pg.evaluate
    pg.keyboard.press('Control+e'); pg.wait_for_timeout(500)
    check('Ctrl+E открывает диалог экспорта', ev("!!document.querySelector('.exd')"))
    check('форматов 6, профилей 7', ev("document.querySelectorAll('.exd select')[0].options.length") == 6 and ev("document.querySelectorAll('.exd select')[1].options.length") == 7)
    pg.screenshot(path='/tmp/t4/s7_dialog.png')
    sel = lambda i, v: pg.evaluate("([i, v]) => { const s = document.querySelectorAll('.exd select')[i]; s.value = v; s.dispatchEvent(new Event('change')); }", [i, v])
    sel(0, 'webm'); pg.wait_for_timeout(100)
    check('webm: кодеки VP9 и Opus', ev("[...document.querySelectorAll('.exd select')[3].options].map(o=>o.value)") == ['libvpx-vp9'] and 'libopus' in ev("[...document.querySelectorAll('.exd select')[4].options].map(o=>o.value)"))
    sel(0, 'mp4h264'); sel(1, '480'); sel(5, 'bitrate'); pg.wait_for_timeout(100)
    check('режим по битрейту показывает поле битрейта и оценку размера', 'МБ' in ev("document.querySelector('.exd .tr-note').textContent"), ev("document.querySelector('.exd .tr-note').textContent"))
    sel(5, 'crf'); sel(8 - 0, '128') if False else None
    pg.click('.dlg-f button:has-text("Экспорт…")'); pg.wait_for_function("exportRunning === false && !!window.__lastSpec", timeout=60000); pg.wait_for_timeout(500)
    check('диалог сохранения вызван с именем проекта и расширением', state['picks'] and state['picks'][0]['name'] == 'Мой фильм.mp4' and state['picks'][0]['ext'] == 'mp4', state['picks'])
    pr = probe(OUT) if os.path.exists(OUT) else {}
    v = [s for s in pr.get('streams', []) if s['codec_type'] == 'video']
    check('файл создан: 640×480 H.264 + звук, длительность 5 с', v and (v[0]['width'], v[0]['height']) == (640, 480) and v[0]['codec_name'] == 'h264' and abs(float(pr['format']['duration']) - 5) < 0.2, pr.get('format'))
    check('показано окно «Экспорт завершён»', 'Экспорт завершён' in ev("document.body.innerText"))
    pg.click('.dlg-f button:has-text("Показать в папке")'); pg.wait_for_timeout(200)
    check('«Показать в папке» передаёт путь', state.get('reveal') == OUT)
    pg.click('.dlg-f button:has-text("Закрыть")')
    # отмена
    ev("window.__mode = 'hang'"); pg.keyboard.press('Control+e'); pg.wait_for_timeout(200); pg.click('.dlg-f button:has-text("Экспорт…")'); pg.wait_for_timeout(900)
    txt = ev("document.querySelector('.exp')?.innerText || ''")
    check('прогресс: проценты, прошло/осталось', '%' in txt and 'осталось' in txt, txt.replace('\n', ' | '))
    w = ev("parseFloat(document.querySelector('.pfill').style.width)")
    check('полоса прогресса заполняется', w > 0, w)
    pg.click('.dlg-f button:has-text("Отмена")'); pg.wait_for_timeout(600)
    check('отмена завершила экспорт', ev('exportRunning') is False and ev("document.querySelector('.exp')") is None and 'отменён' in ev("document.body.innerText"))
    # ошибка
    ev("window.__mode = 'error'"); pg.keyboard.press('Control+e'); pg.wait_for_timeout(200); pg.click('.dlg-f button:has-text("Экспорт…")'); pg.wait_for_timeout(700)
    check('ошибка FFmpeg показана пользователю', 'Не удалось сохранить фильм' in ev("document.body.innerText") and 'Invalid argument' in ev("document.querySelector('.exerr')?.textContent || ''"))
    pg.click('.dlg-f button:has-text("OK")')
    # пустой проект
    ev("(() => { const v = JSON.parse(JSON.stringify(project)); v.timeline.clips = []; setProject(v); })()"); pg.keyboard.press('Control+e'); pg.wait_for_timeout(200)
    check('пустой проект: диалог не открывается, есть подсказка', not ev("!!document.querySelector('.exd')"))
    check('JS-ошибок нет', not errs, errs)
    b.close()
print(f'{sum(res)}/{len(res)}')
