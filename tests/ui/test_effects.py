src = open(__import__('os').path.join(__import__('os').path.dirname(__file__), 'test_player.py')).read().split("res = []")[0]
exec(src)
VIEW['media'] = [media(1, 'a.webm', 'video', 3, 'vp8', 'opus'), media(2, 'c.png', 'image'), media(4, 'mus.ogg', 'audio', 6, None, 'vorbis')]
def mk(i, mid, start, a, b): 
    c = clip(i, mid, 'video', start, a, b); c['effects'] = []; c['transition'] = None; return c
VIEW['timeline']['clips'] = [mk(1, 1, 0, 0, 3), mk(2, 2, 3, 0, 2), mk(3, 1, 5, 0, 3)]
def relayout():
    end, prev = 0, None
    for c in VIEW['timeline']['clips']:
        if c['track'] != 'video': continue
        dur = c['outPoint'] - c['inPoint']; ov = 0; tr = c.get('transition')
        if prev is not None and tr:
            mx = 0.5 * min(prev, dur)
            if mx + 1e-6 >= 0.1: tr['duration'] = min(max(tr['duration'], 0.1), mx); ov = tr['duration']
            else: c['transition'] = None
        else: c['transition'] = None
        c['start'] = end - ov; end = c['start'] + dur; prev = dur
_inv = invoke
def invoke(cmd, args):
    if cmd in ('clips_effects', 'transitions_set'):
        a = json.loads(args)
        for c in VIEW['timeline']['clips']:
            if c['id'] in a['ids'] and c['track'] == 'video':
                if cmd == 'clips_effects': c['effects'] = a['effects']
                elif a['kind'] is None: c['transition'] = None
                else: c['transition'] = {'kind': a['kind'], 'duration': a['duration']}
        relayout(); VIEW['history']['canUndo'] = True; VIEW['history']['undoLabel'] = 'x'
        return VIEW
    return _inv(cmd, args)
res = []
def check(name, ok, info=''):
    res.append(ok); print(('PASS ' if ok else 'FAIL ') + name, info)
with sync_playwright() as p:
    b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
    pg = b.new_page(viewport={'width': 1200, 'height': 800})
    errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
    pg.expose_function('pyInvoke', lambda c, a: invoke(c, a)); pg.add_init_script(INIT)
    pg.goto('http://127.0.0.1:8765/'); pg.wait_for_function('typeof project !== "undefined" && project')
    ev = pg.evaluate
    shot = lambda n: pg.screenshot(path=f'/tmp/t4/s5_{n}.png', clip=ev("(()=>{const r=$('#screen').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()"))
    sty = "(()=>{const s=cur.layers[cur.layers.length-1].s; return {f:(s.kind==='video'?s.el:s.img).style.filter, t:(s.kind==='video'?s.el:s.img).style.transform}})()"

    # ---- эффекты
    ev("selClips = new Set([1]); paintClipSel(); showEffects()"); pg.wait_for_timeout(300)
    check('диалог эффектов открыт', ev("!!document.querySelector('.fxd')"))
    pg.click('.fx-add:has-text("Сепия")'); pg.click('.fx-add:has-text("Поворот")'); pg.click('.fx-add:has-text("Постепенное появление")'); pg.wait_for_timeout(400)
    st = ev(sty)
    check('предпросмотр: сепия и поворот применены до OK', 'sepia(1)' in st['f'] and 'rotate(90deg)' in st['t'] and 'scale(' in st['t'], st)
    pg.evaluate("document.querySelector('.fx-row input[type=range]').value = 40; document.querySelector('.fx-row input[type=range]').dispatchEvent(new Event('input'))"); pg.wait_for_timeout(200)
    check('ползунок меняет интенсивность', 'sepia(0.4)' in ev(sty)['f'], ev(sty))
    pg.click('.dlg-f button:has-text("OK")'); pg.wait_for_timeout(500)
    c1 = ev("clipById(1).effects")
    check('эффекты сохранены в проекте по порядку', [e['kind'] for e in c1] == ['sepia', 'rotate', 'fadein'] and c1[0]['amount'] == 40, c1)
    check('значок fx на раскадровке', ev("!!document.querySelector('.sb-cell[data-clip=\"1\"] .fxb')"))
    ev("Player.seek(0.25)"); pg.wait_for_timeout(500)
    check('fadein: яркость 0.25 на 0.25 с (1 с)', 'brightness(0.25)' in ev(sty)['f'], ev(sty)['f'])
    shot('fx')
    ev("selClips = new Set([1]); showEffects()"); pg.wait_for_timeout(200)
    pg.click('.dlg-f button:has-text("Убрать все")'); pg.click('.dlg-f button:has-text("Отмена")'); pg.wait_for_timeout(300)
    check('отмена не меняет проект и убирает предпросмотр', len(ev("clipById(1).effects")) == 3 and 'sepia' in ev(sty)['f'])
    ev("selClips = new Set([1]); showEffects()"); pg.wait_for_timeout(200)
    pg.click('.dlg-f button:has-text("Убрать все")'); pg.click('.dlg-f button:has-text("OK")'); pg.wait_for_timeout(400)
    check('«Убрать все» очищает', ev("clipById(1).effects.length") == 0)

    # ---- переходы
    ev("selClips = new Set([2]); showTransitions()"); pg.wait_for_timeout(300)
    check('в диалоге 18 переходов', ev("document.querySelectorAll('.tcard').length") == 18)
    pg.click('.tcard[title="Вытирание слева направо"]')
    pg.fill('.trd input[type=number]', '1.0'); pg.click('.dlg-f button:has-text("Применить")'); pg.wait_for_timeout(500)
    check('переход создан, клипы перекрылись', abs(ev("clipById(2).start") - 2.0) < 1e-9 and abs(ev("clipById(3).start") - 4.0) < 1e-9 and abs(ev("totalDuration()") - 7.0) < 1e-9, ev("allClips().map(c=>c.start)"))
    check('ячейка перехода на раскадровке и блок на шкале', ev("!!document.querySelector('.sb-tr')") and ev("(change({viewMode:'timeline'}), !!document.querySelector('.ttr'))"))
    ev("change({viewMode:'storyboard'})")
    ev("Player.seek(2.5)"); pg.wait_for_timeout(700)
    st = ev("({n: cur.layers.length, disp: cur.layers.map(l=>l.s.box.style.display), clip: cur.layers.map(l=>l.s.box.style.clipPath), gain: cur.layers.map(l=>l.s.gain), z: cur.layers.map(l=>l.s.box.style.zIndex)})")
    check('в середине перехода видны два слоя, вытирание 50%', st['n'] == 2 and st['disp'] == ['block', 'block'] and 'inset(0px 50% 0px 0px)' in st['clip'][1].replace('0 ', '0px ').replace('0)', '0px)') or '50%' in st['clip'][1], st)
    check('звук перекрёстно: 0.5/0.5', all(abs(g - 0.5) < 0.01 for g in st['gain']), st['gain'])
    shot('wipe')
    for kind in ['fade', 'fadeblack', 'fadewhite', 'circleopen', 'circleclose', 'diagtl', 'slideleft', 'horzopen', 'vertclose']:
        ev(f"selClips = new Set([2]); api('transitions_set', {{ids:[2], kind:'{kind}', duration:1}})"); pg.wait_for_timeout(250)
        ev("Player.seek(2.3)"); pg.wait_for_timeout(500)
        o = ev("({ov: $('#pfx').style.display + ':' + $('#pfx').style.opacity + ':' + $('#pfx').style.background, up: cur.layers[1].s.box.style.cssText})")
        if kind in ('fadeblack', 'fadewhite'):
            wb = float(ev("cur.layers[1].s.box.style.opacity")); under = ev("$('#screen').style.background")
            check(f'{kind}: входящий клип проявляется по кривой xfade (p=0.3 → 0.03)', abs(wb - 0.03) < 0.01 and (('255' in under) == (kind == 'fadewhite')), (wb, under))
        shot(kind)
    # ---- проигрывание через переход
    ev("selClips = new Set([2]); api('transitions_set', {ids:[2], kind:'circleopen', duration:1})"); pg.wait_for_timeout(300)
    ev("Player.seek(1.0)"); pg.click('#p-play'); pg.wait_for_function('P.playing')
    seen_two = False; last = 0; back = False
    t0 = time.time()
    while ev('P.playing') and time.time() - t0 < 12:
        n = ev("cur && cur.layers ? cur.layers.length : 0"); seen_two = seen_two or n == 2
        t = ev('playhead'); back = back or t < last - 1e-6; last = t; pg.wait_for_timeout(40)
    check('воспроизведение через переход: два слоя были, время не идёт назад, конец 7.0', seen_two and not back and abs(ev('playhead') - 7) < 1e-6, (seen_two, back, ev('playhead')))
    # ---- ограничение и удаление
    ev("selClips = new Set([2]); api('transitions_set', {ids:[2], kind:'fade', duration:9})"); pg.wait_for_timeout(300)
    check('длительность ограничена половиной короткого клипа (2 с → 1,0)', abs(ev("clipById(2).transition.duration") - 1.0) < 1e-9, ev("clipById(2).transition.duration"))
    ev("selClips = new Set([2]); showTransitions()"); pg.wait_for_timeout(200)
    pg.click('.dlg-f button:has-text("Удалить переход")'); pg.wait_for_timeout(400)
    check('переход удалён, раскладка без перекрытия', ev("clipById(2).transition") is None and ev("totalDuration()") == 8, ev("totalDuration()"))
    ev("selClips = new Set([1]); showTransitions()"); pg.wait_for_timeout(200)
    check('перед первым клипом перехода нет (диалог не открылся)', not ev("!!document.querySelector('.trd')"))
    check('JS-ошибок нет', not errs, errs)
    b.close()
print(f"\n{sum(res)}/{len(res)}")
