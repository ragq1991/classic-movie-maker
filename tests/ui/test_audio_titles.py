import base64
src = open(__import__('os').path.join(__import__('os').path.dirname(__file__), 'test_player.py')).read().split("res = []")[0]
exec(src)
VIEW['media'] = [media(1, 'a.webm', 'video', 3, 'vp8', 'opus'), media(2, 'c.png', 'image'), media(4, 'mus.ogg', 'audio', 6, None, 'vorbis')]
def mk(i, mid, track, start, a, b):
    c = clip(i, mid, track, start, a, b)
    c.update(effects=[], transition=None, volume=1.0, muted=False, fadeIn=0.0, fadeOut=0.0, title=None); return c
CL = VIEW['timeline']['clips'] = [mk(1, 1, 'video', 0, 0, 3), mk(2, 2, 'video', 3, 0, 2), mk(3, 4, 'audio', 0, 0, 6)]
nid = [20]
def relayout():
    end = 0
    for c in CL:
        if c['track'] == 'video': c['start'] = end; end += c['outPoint'] - c['inPoint']
def commit(): relayout(); VIEW['history']['canUndo'] = True; return VIEW
def peaks():
    out = subprocess.run(['ffmpeg', '-v', 'error', '-i', D + 'mus.ogg', '-vn', '-map', '0:a:0', '-ac', '1', '-ar', '8000', '-f', 'u8', '-'], capture_output=True).stdout
    return bytes(min(255, 2 * max(abs(s - 128) for s in out[i:i + 400])) for i in range(0, len(out), 400))
_inv = invoke
def invoke(cmd, args):
    a = json.loads(args)
    if cmd == 'get_waveform': return base64.b64encode(peaks()).decode()
    if cmd == 'clips_audio':
        for c in CL:
            if c['id'] in a['ids'] and not c['title']: c.update(volume=min(1, max(0, a['volume'])), muted=a['muted'], fadeIn=a['fadeIn'], fadeOut=a['fadeOut'])
        return commit()
    if cmd == 'title_add':
        nid[0] += 1; d = a['duration']
        c = mk(nid[0], 0, 'video', 0, 0, d); c['title'] = a['title']
        if a['placement'] == 'overlay': c['track'] = 'titles'; c['start'] = a['at']; CL.append(c)
        else:
            vids = [x for x in CL if x['track'] == 'video']
            if a['placement'] == 'start': pos = CL.index(vids[0]) if vids else len(CL)
            elif a['placement'] == 'end': pos = len(CL)
            else:
                r = [x for x in vids if x['id'] == a['refId']][0]; pos = CL.index(r) + (0 if a['placement'] == 'before' else 1)
            CL.insert(pos, c)
        return commit()
    if cmd == 'title_update':
        c = [x for x in CL if x['id'] == a['id']][0]; c['title'] = a['title']; c['outPoint'] = a['duration']; return commit()
    return _inv(cmd, args)
res = []
def check(name, ok, info=''):
    res.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + name, info)
with sync_playwright() as p:
    b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
    pg = b.new_page(viewport={'width': 1200, 'height': 800})
    errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
    pg.expose_function('pyInvoke', lambda c, a: invoke(c, a)); pg.add_init_script(INIT)
    pg.goto('http://127.0.0.1:8765/'); pg.wait_for_function('typeof project !== "undefined" && project')
    ev = pg.evaluate
    shot = lambda n: pg.screenshot(path=f'/tmp/t4/s6_{n}.png', clip=ev("(()=>{const r=$('#screen').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()"))
    ev("change({viewMode:'timeline'})"); pg.wait_for_timeout(800)
    # ---- форма волны
    nz = ev("(()=>{const cv=document.querySelector('.tclip .wave'); if(!cv) return -1; const d=cv.getContext('2d').getImageData(0,0,cv.width,cv.height).data; let n=0; for(let i=3;i<d.length;i+=4) if(d[i]>0) n++; return n})()")
    check('форма волны нарисована на звуковом клипе', nz > 100, nz)
    pg.screenshot(path='/tmp/t4/s6_tl.png')
    # ---- звук клипа
    ev("selClips = new Set([3]); paintClipSel(); showSound()"); pg.wait_for_timeout(200)
    pg.evaluate("const r=document.querySelector('.snd input[type=range]'); r.value=50; r.dispatchEvent(new Event('input'))")
    inputs = pg.locator('.snd input[type=number]'); inputs.nth(0).fill('2'); inputs.nth(1).fill('1.5')
    pg.click('.dlg-f button:has-text("OK")'); pg.wait_for_timeout(500)
    c = ev("clipById(3)")
    check('громкость/нарастание/затухание сохранены', c['volume'] == 0.5 and c['fadeIn'] == 2 and c['fadeOut'] == 1.5, c)
    check('значок V на клипе', ev("!!document.querySelector('.tclip[data-clip=\"3\"] .fxb.ab')"))
    ev("Player.seek(1.0)"); pg.click('#p-play'); pg.wait_for_function('P.playing'); pg.wait_for_timeout(900)
    st = ev("({t: playhead, v: [...audioEls.values()].map(a => a.el.volume)})")
    exp = 0.5 * min(1, st['t'] / 2)
    check('громкость звука в плеере = громкость×нарастание', st['v'] and abs(st['v'][0] - exp) < 0.12, (st, exp))
    pg.click('#p-play')
    ev("selClips = new Set([3]); api('clips_audio', {ids:[3], volume:1, muted:true, fadeIn:0, fadeOut:0})"); pg.wait_for_timeout(300)
    ev("Player.seek(1.0)"); pg.click('#p-play'); pg.wait_for_timeout(500)
    check('выключенный звук: громкость 0', ev("[...audioEls.values()].every(a => a.el.volume === 0)") and ev("!!document.querySelector('.tclip[data-clip=\"3\"] .fxb.ab')"))
    pg.click('#p-play')
    ev("api('clips_audio', {ids:[3], volume:1, muted:false, fadeIn:0, fadeOut:0}); selClips = new Set([1]); api('clips_audio', {ids:[1], volume:0.3, muted:false, fadeIn:0, fadeOut:0})"); pg.wait_for_timeout(400)
    ev("Player.seek(1.0)"); pg.click('#p-play'); pg.wait_for_timeout(600)
    v = ev("cur.layers[0].s.el.volume")
    check('громкость звука видеоклипа отдельно от музыки', abs(v - 0.3) < 0.02 and ev("[...audioEls.values()][0].el.volume") > 0.9, (v, ev("[...audioEls.values()].map(a=>a.el.volume)")))
    pg.click('#p-play')

    # ---- титры на видеодорожке
    ev("selClips = new Set([1]); paintClipSel(); showTitles()"); pg.wait_for_timeout(300)
    check('диалог титров: 5 готовых стилей', ev("document.querySelectorAll('.ttd select')[0].options.length") == 6)
    pg.fill('.ttd textarea', 'Привет, мир!\nВторая строка')
    pg.click('.dlg-f button:has-text("OK")'); pg.wait_for_timeout(600)
    vs = ev("videoClips().map(c => [!!c.title, c.start, cdur(c)])")
    check('заставка добавлена в начало, клипы сдвинуты на 4 с', vs[0] == [True, 0, 4] and abs(vs[1][1] - 4) < 1e-9, vs)
    check('ячейка титров на раскадровке', ev("!!document.querySelector('.sb-cell .tt-ico')"))
    ev("Player.seek(2.0)"); pg.wait_for_timeout(500)
    st = ev("({txt: cur.layers[0].s.tit.textContent, on: cur.layers[0].s.tit.classList.contains('on'), ff: cur.layers[0].s.tit.firstChild.style.fontFamily})")
    check('титры показаны в мониторе (кириллица)', 'Привет, мир!' in st['txt'] and st['on'], st)
    shot('title')
    # печатная машинка и прокрутка: проверка renderTitle напрямую
    r = ev("""(() => { const d = document.createElement('div'); const s = {...TITLE_BASE, text:'Привет', animIn:'typewriter', animOut:'none', animDur:1};
      renderTitle(d, s, 0.5, 4, {w:320,h:180}, true); const a = d._tt.textContent;
      const c = {...TITLE_BASE, text:'A\\nB\\nC', scroll:true}; const d2 = document.createElement('div'); document.body.append(d2);
      renderTitle(d2, c, 0, 10, {w:320,h:180}, true); const y0 = d2._tt.style.transform; renderTitle(d2, c, 5, 10, {w:320,h:180}, true); const y1 = d2._tt.style.transform; d2.remove();
      return {a, y0, y1}; })()""")
    check('typewriter показывает часть текста', 0 < len(r['a']) < 6, r)
    check('прокрутка двигает текст', r['y0'] != r['y1'], r)

    # ---- надпись поверх видео
    ev("selClips = new Set(); setPlayhead(5.5); showTitles()"); pg.wait_for_timeout(300)
    pg.select_option('.ttd select >> nth=0', 'over'); pg.wait_for_timeout(200)
    check('стиль «поверх видео» выбрал размещение overlay', ev("document.querySelectorAll('.ttd select')[1].value") == 'overlay')
    pg.click('.dlg-f button:has-text("OK")'); pg.wait_for_timeout(600)
    ov = ev("allClips().filter(c => c.track === 'titles').map(c => [c.start, cdur(c)])")
    check('надпись на дорожке титров в позиции указателя', ov == [[5.5, 4]], ov)
    check('блок титров на шкале', ev("!!document.querySelector('.lane[data-track=titles] .tclip.t')"))
    ev("Player.seek(6.5)"); pg.wait_for_timeout(500)
    st = ev("({n: document.querySelectorAll('#ptitles .tt').length, t: document.querySelector('#ptitles .tt')?.textContent, cur: cur.layers.length})")
    check('надпись поверх видео отображается', st['n'] == 1 and 'Текст поверх видео' in st['t'], st)
    shot('overlay')
    ev("Player.seek(2.0)"); pg.wait_for_timeout(300)
    check('вне интервала надписи нет', ev("document.querySelectorAll('#ptitles .tt').length") == 0)
    # ---- правка по двойному щелчку
    pg.dblclick('.lane[data-track=titles] .tclip.t'); pg.wait_for_timeout(300)
    check('двойной щелчок открывает «Изменить титры»', ev("document.querySelector('.dlg h1, .dlg-t, .dlg-title')?.textContent || document.body.innerText.includes('Изменить титры')"))
    pg.fill('.ttd textarea', 'Новый текст'); pg.click('.dlg-f button:has-text("OK")'); pg.wait_for_timeout(400)
    check('титры изменены', ev("allClips().find(c => c.track === 'titles').title.text") == 'Новый текст')
    # ---- воспроизведение через заставку и до конца
    ev("Player.seek(0)"); pg.click('#p-play'); pg.wait_for_function('P.playing')
    back = False; last = 0; seen_title = False; t0 = time.time()
    while ev('P.playing') and time.time() - t0 < 20:
        t = ev('playhead'); back = back or t < last - 1e-6; last = t
        seen_title = seen_title or ev("!!(cur && cur.layers && cur.layers.some(l => l.c.title))"); pg.wait_for_timeout(50)
    check('воспроизведение: заставка показана, время не идёт назад, конец', seen_title and not back and abs(ev('playhead') - ev('totalDuration()')) < 1e-6, (seen_title, back, ev('playhead'), ev('totalDuration()')))
    check('JS-ошибок нет', not errs, errs)
    b.close()
print(f"\n{sum(res)}/{len(res)}")
