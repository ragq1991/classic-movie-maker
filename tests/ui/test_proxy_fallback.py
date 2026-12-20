src = open(__import__('os').path.join(__import__('os').path.dirname(__file__), 'test_player.py')).read().split("res = []")[0]
exec(src)
import shutil
VIEW['media'] = [media(1, 'a.webm', 'video', 3, 'vp8', 'opus'), media(3, 'bad.mp4', 'video', 3, 'h264', 'aac')]
VIEW['timeline']['clips'] = [clip(1, 1, 'video', 0, 0, 1), clip(2, 3, 'video', 1, 0, 2)]
_inv = invoke
def invoke(cmd, args):  # прокси «битого» файла подменяем рабочим
    if cmd == 'media_proxy':
        proxy_calls.append('bad.mp4'); shutil.copy(D + 'a.webm', D + 'proxy_3.webm'); return D + 'proxy_3.webm'
    return _inv(cmd, args)
INIT = INIT.replace("invoke: (c, a) =>", "invoke: async (c, a) => { if (c === 'media_proxy') await new Promise(r => setTimeout(r, 4000)); return window.__inv(c, a); }, __x: (c, a) =>") + "\nwindow.__inv = (c, a) => window.pyInvoke(c, JSON.stringify(a || {})).then(r => r === undefined ? null : r);\n"
res = []
def check(name, ok, info=''):
    res.append(ok); print(('PASS ' if ok else 'FAIL ') + name, info)
with sync_playwright() as p:
    b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
    pg = b.new_page(viewport={'width': 1200, 'height': 800})
    errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.expose_function('pyInvoke', lambda c, a: invoke(c, a)); pg.add_init_script(INIT)
    pg.goto('http://127.0.0.1:8765/'); pg.wait_for_function('typeof project !== "undefined" && project')
    ev = pg.evaluate
    pg.click('#p-play'); pg.wait_for_function('P.playing', timeout=10000)
    pg.wait_for_function("cur && (cur.wait ? cur.clipId : cur.layers[cur.layers.length-1].c.id) === 2", timeout=10000)
    pg.wait_for_timeout(300)
    pt1 = ev('playhead'); pg.wait_for_timeout(800)
    check('на время подготовки часы стоят (буферизация)', abs(ev('playhead') - pt1) < 0.05 and ev('P.playing'), (pt1, ev('playhead')))
    pg.wait_for_function('playhead > 1.6', timeout=20000)
    st = ev("({badNative: [...badNative], proxies: proxies.size, vt: cur.layers[cur.layers.length-1].s.el.currentTime, t: playhead, url: cur.layers[cur.layers.length-1].s.url})")
    check('после ошибки клип играет через прокси', st['proxies'] == 1 and st['badNative'] and 'proxy_3' in st['url'], st)
    pg.wait_for_function('!P.playing', timeout=15000)
    check('конец 3.0', abs(ev('playhead') - 3) < 1e-6, ev('playhead'))
    check('JS-ошибок нет', not errs, errs)
    b.close()
print(f"\n{sum(res)}/{len(res)}")
