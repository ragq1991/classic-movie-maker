import json, subprocess, time, sys
from playwright.sync_api import sync_playwright

D = '/tmp/t4/'
def media(i, name, kind, dur=None, vc=None, ac=None, w=320, h=240):
    return {"id": i, "path": D + name, "name": name, "kind": kind, "collectionId": 1, "size": 1000, "duration": dur,
            "width": w if kind != 'audio' else None, "height": h if kind != 'audio' else None, "fps": 25 if kind == 'video' else None,
            "videoCodec": vc, "audioTracks": [{"codec": ac, "channels": 2, "sampleRate": 48000, "language": None}] if ac else [], "thumb": None}
def clip(i, mid, track, start, a, b): return {"id": i, "mediaId": mid, "track": track, "start": start, "inPoint": a, "outPoint": b}
VIEW = {"formatVersion": 1, "name": "Тест", "video": {"width": 320, "height": 240, "fps": 25},
  "collections": [{"id": 1, "name": "Коллекция", "parent": None}],
  "media": [media(1, 'a.webm', 'video', 3, 'vp8', 'opus'), media(2, 'c.png', 'image'), media(3, 'm.mp4', 'video', 4, 'h264', 'aac'),
            media(4, 'mus.ogg', 'audio', 6, None, 'vorbis'), media(5, 'k.mkv', 'video', 2, 'vp8', 'opus')],
  "timeline": {"clips": [clip(1, 1, 'video', 0, 0, 3), clip(2, 2, 'video', 3, 0, 2), clip(3, 3, 'video', 5, 1, 3), clip(4, 4, 'audio', 1, 0, 4)]},
  "nextId": 10, "history": {"canUndo": False, "canRedo": False, "undoLabel": None, "redoLabel": None}}
proxy_calls = []
def invoke(cmd, args):
    args = json.loads(args)
    if cmd == 'get_project': return VIEW
    if cmd == 'get_settings': return {"viewMode": "timeline", "timelineZoom": 60}
    if cmd == 'tool_status': return {"ffmpeg": True, "ffprobe": True}
    if cmd == 'get_thumbs': return {}
    if cmd == 'media_proxy':
        m = [x for x in VIEW['media'] if x['id'] == args['id']][0]
        proxy_calls.append(m['name'])
        out = D + f"proxy_{m['id']}.webm"
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', m['path'], '-c:v', 'libvpx', '-b:v', '300k', '-c:a', 'libopus', out], check=True)
        return out
    if cmd == 'set_fullscreen': return None
    return None
INIT = """
window.__TAURI__ = { core: { invoke: (c, a) => window.pyInvoke(c, JSON.stringify(a || {})).then(r => r === undefined ? null : r),
  convertFileSrc: p => '/files?p=' + encodeURIComponent(p) }, event: { listen() {} }, webview: { getCurrentWebview: () => ({ onDragDropEvent() {} }) } };
"""
res = []
def check(name, ok, info=''):
    res.append(ok); print(('PASS ' if ok else 'FAIL ') + name, info)

with sync_playwright() as p:
    b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
    pg = b.new_page(viewport={'width': 1200, 'height': 800})
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
    pg.expose_function('pyInvoke', lambda c, a: invoke(c, a))
    pg.add_init_script(INIT)
    pg.goto('http://127.0.0.1:8765/')
    pg.wait_for_function('typeof project !== "undefined" && project')
    ev = pg.evaluate
    check('время/длительность', ev("$('#ptime').textContent") == '0:00:00.00 / 0:00:07.00', ev("$('#ptime').textContent"))
    check('заголовок монтаж', ev("$('#prev-h').textContent") == 'Просмотр: монтаж')

    # кадр при перемотке на паузе
    ev("Player.seek(1.0)"); pg.wait_for_timeout(500)
    st = ev("({t: playhead, clip: cur && cur.layers.length && cur.layers[cur.layers.length-1].c.id, vt: cur.layers[cur.layers.length-1].s.el.currentTime})")
    check('seek 1.0 показывает клип 1', st['clip'] == 1 and abs(st['vt'] - 1.0) < 0.1, st)
    pg.screenshot(path='/tmp/t4/shot_seek.png', clip=ev("(()=>{const r=$('#screen').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()"))

    # шаг кадра
    ev("Player.step(1)"); pg.wait_for_timeout(300)
    check('шаг на кадр', abs(ev("playhead") - 1.04) < 1e-6, ev("playhead"))
    ev("Player.step(-1)"); pg.wait_for_timeout(200)
    check('шаг назад', abs(ev("playhead") - 1.0) < 1e-6)

    # навигация по клипам
    ev("Player.navClip(1)"); check('следующий клип = 3', abs(ev("playhead") - 3) < 1e-6, ev("playhead"))
    ev("Player.navClip(1)"); check('следующий клип = 5', abs(ev("playhead") - 5) < 1e-6)
    ev("Player.navClip(-1)"); ev("Player.navClip(-1)"); check('назад к 0 через 3', abs(ev("playhead") - 0) < 1e-6, ev("playhead"))

    # воспроизведение
    ev("Player.seek(0)"); pg.click('#p-play')
    pg.wait_for_function('P.playing', timeout=5000)
    pg.wait_for_timeout(1500)
    st = ev("({t: playhead, clip: cur && cur.layers.length && cur.layers[cur.layers.length-1].c.id, vt: cur.layers[cur.layers.length-1].s.el.currentTime, a: [...audioEls.values()].map(a=>({p: !a.el.paused, t: a.el.currentTime}))})")
    check('t≈1.5 (клип 1, звук вкл.)', 1.0 < st['t'] < 2.2 and st['clip'] == 1, st)
    check('видео синхронно с часами', abs(st['vt'] - st['t']) < 0.35, st)
    check('звуковая дорожка играет с верным смещением', st['a'] and st['a'][0]['p'] and abs(st['a'][0]['t'] - (st['t'] - 1)) < 0.5, st['a'])
    pg.wait_for_timeout(1400)  # ~3.0 s — переход на изображение
    pg.wait_for_function('cur && cur.layers.length && cur.layers[cur.layers.length-1].c.id === 2', timeout=5000)
    pimg = ev("[...document.querySelectorAll('.lay')].filter(b => b.style.display === 'block').map(b => b.querySelector('.pv.on')?.tagName)[0]")
    check('изображение показано', pimg == 'IMG', pimg)
    pg.screenshot(path='/tmp/t4/shot_img.png', clip=ev("(()=>{const r=$('#screen').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()"))
    t_img = ev('playhead')
    pg.wait_for_function('cur && cur.layers.length && cur.layers[cur.layers.length-1].c.id === 3', timeout=8000)
    pg.wait_for_function('P.playing && cur && cur.layers.length && ready(cur.layers[cur.layers.length-1].s) && playhead > 5.3', timeout=25000)
    st = ev("({t: playhead, vt: cur.layers[cur.layers.length-1].s.el.currentTime, bad: [...badNative], proxies: [...proxies.keys()].length})")
    check('клип m.mp4 играет (напрямую или через прокси)', abs((st['vt'] - 1) - (st['t'] - 5)) < 0.4, st)
    print('   badNative/proxy:', st['bad'], proxy_calls)
    pg.screenshot(path='/tmp/t4/shot_mp4.png', clip=ev("(()=>{const r=$('#screen').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()"))
    pg.wait_for_function('!P.playing', timeout=15000)
    check('конец: остановка на 7.0', abs(ev('playhead') - 7) < 1e-6 and ev("$('#p-play').textContent.trim()") == '\u25B6', ev('playhead'))

    # пауза посреди + повторный старт с места
    ev("Player.seek(0.5)"); pg.click('#p-play'); pg.wait_for_timeout(600); pg.click('#p-play')
    t1 = ev('playhead'); pg.wait_for_timeout(400)
    check('пауза держит время', ev('playhead') == t1 and not ev('P.playing'), t1)
    pg.click('#p-stop'); check('стоп → 0', ev('playhead') == 0 and not ev('P.playing'))

    # перемотка ползунком и линейкой
    pg.evaluate("$('#seek').value = 500; $('#seek').dispatchEvent(new Event('input'))"); pg.wait_for_timeout(300)
    check('ползунок 50% → 3.5', abs(ev('playhead') - 3.5) < 0.01, ev('playhead'))
    box = pg.locator('#tl-inner .ruler .lane').bounding_box()
    pg.mouse.click(box['x'] + 5.5 * 60, box['y'] + 8); pg.wait_for_timeout(1500)
    st = ev("({t: playhead, clip: cur && cur.layers.length && cur.layers[cur.layers.length-1].c.id, ok: cur && cur.layers.length && ready(cur.layers[cur.layers.length-1].s), mode: P.mode})")
    check('клик по линейке → клип 3 готов', abs(st['t'] - 5.5) < 0.1 and st['clip'] == 3 and st['ok'], st)

    # правка монтажа останавливает воспроизведение и не ломает кадр
    pg.click('#p-play'); pg.wait_for_function('P.playing', timeout=15000)
    ev("(()=>{const v=JSON.parse(JSON.stringify(project)); v.timeline.clips = v.timeline.clips.filter(c=>c.id!==3); setProject(v);})()")
    pg.wait_for_timeout(200)
    check('после правки: пауза, длительность 5', not ev('P.playing') and abs(ev('totalDuration()') - 5) < 1e-6)

    # файл из коллекции
    pg.click('.card[data-id="1"]'); pg.wait_for_timeout(600)
    check('клик по файлу → режим source', ev("P.mode") == 'source' and 'a.webm' in ev("$('#prev-h').textContent"), ev("$('#prev-h').textContent"))
    pg.dblclick('.card[data-id="1"]'); pg.wait_for_timeout(1200)
    st = ev("({pl: P.playing, t: P.srcTime, el: slots[0].el.currentTime})")
    check('двойной клик: файл играет', st['pl'] and st['t'] > 0.4, st)
    pg.click('#p-stop'); check('стоп файла', ev('P.srcTime') == 0 and not ev('P.playing'))
    pg.click('.card[data-id="5"]'); pg.wait_for_timeout(2500)   # mkv → прокси
    check('mkv открыт через прокси', 'k.mkv' in proxy_calls and ev("slots[0].url").startswith('/files?p=%2Ftmp%2Ft4%2Fproxy_5'), (proxy_calls, ev("slots[0].url")))
    pg.click('.card[data-id="2"]'); pg.wait_for_timeout(400)
    check('изображение в мониторе', ev("$('.pv.on')?.tagName") == 'IMG')
    pg.click('.card[data-id="4"]'); pg.wait_for_timeout(500); pg.dblclick('.card[data-id="4"]'); pg.wait_for_timeout(1000)
    check('звуковой файл играет', ev('P.playing') and ev('P.srcTime') > 0.3, ev('P.srcTime'))
    pg.click('#p-stop')
    pg.mouse.click(box['x'] + 200, box['y'] + 8); pg.wait_for_timeout(300)
    check('клик по шкале → монтаж', ev('P.mode') == 'project' and ev("$('#prev-h').textContent") == 'Просмотр: монтаж')

    # раскадровка: клик по ячейке ставит указатель
    pg.evaluate("change({viewMode:'storyboard'})"); pg.wait_for_timeout(200)
    pg.click('.sb-cell[data-clip="2"]'); pg.wait_for_timeout(500)
    check('раскадровка: клик → указатель на начале клипа', abs(ev('playhead') - 3) < 1e-6 and ev('cur && cur.layers.length && cur.layers[cur.layers.length-1].c.id') == 2, ev('playhead'))

    # громкость, полный экран
    pg.evaluate("$('#vol').value = 30; $('#vol').dispatchEvent(new Event('input'))")
    check('громкость 0.3', abs(ev("slots[0].el.volume") - 0.3) < 1e-9)
    pg.click('#p-mute'); check('mute', ev("slots[0].el.muted") is True); pg.click('#p-mute')
    pg.click('#p-full'); pg.wait_for_timeout(300)
    r = ev("(()=>{const r=$('#screen-wrap').getBoundingClientRect();return [r.width,r.height]})()")
    check('полный экран на всё окно', r == [1200, 800], r)
    pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
    check('Esc выходит из полноэкранного', not ev('P.full'))
    pg.keyboard.press('Space'); pg.wait_for_timeout(500); check('Пробел запускает', ev('P.playing')); pg.keyboard.press('Space')
    check('Пробел ставит на паузу', not ev('P.playing'))
    pg.screenshot(path='/tmp/t4/shot_full.png')
    check('ошибок JS нет', not errs, errs)
    b.close()
print(f"\n{sum(res)}/{len(res)} проверок пройдено")
