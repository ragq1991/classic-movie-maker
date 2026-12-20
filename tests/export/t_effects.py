from common import *
import io, sys
from PIL import Image
from playwright.sync_api import sync_playwright
M = [media(1, 'fx.png', 'image')]
CASES = {'none': [], 'grayscale': [("grayscale", 100)], 'sepia60': [("sepia", 60)], 'brightness+40': [("brightness", 40)], 'brightness-50': [("brightness", -50)], 'contrast+40': [("contrast", 40)], 'contrast-40': [("contrast", -40)],
         'saturation+50': [("saturation", 50)], 'saturation-60': [("saturation", -60)], 'hue90': [("hue", 90)], 'darken40': [("darken", 40)], 'lighten40': [("lighten", 40)],
         'mirror': [("mirror", 1)], 'flip': [("flip", 1)], 'rotate90': [("rotate", 90)], 'rotate180': [("rotate", 180)], 'rotate270': [("rotate", 270)], 'mirror+rotate90': [("mirror", 1), ("rotate", 90)],
         'sepia+brightness': [("sepia", 100), ("brightness", 30)], 'blur30': [("blur", 30)], 'sharpen50': [("sharpen", 50)]}
LIMIT = {'blur30': 14, 'sharpen50': 14, 'rotate90': 22, 'rotate270': 22, 'mirror+rotate90': 22}
def ffmpeg_frame(effs):
    c = clip(1, 1, 'video', 0, 0, 3, effects=[{"kind": k, "amount": a} for k, a in effs])
    spec = build(project([c], M), {"format": "mp4h264", "profile": "custom", "width": 320, "height": 240, "fps": 10, "quality": "best", "speed": "fast"})
    r = run(spec, '/tmp/t7/e.mp4'); assert r.returncode == 0, r.stderr[-400:]
    raw = frame('/tmp/t7/e.mp4', 1.0); return Image.frombytes('RGB', (320, 240), raw)
def diff(a, b):
    pa, pb = a.getdata(), b.getdata(); return sum(abs(x[0] - y[0]) + abs(x[1] - y[1]) + abs(x[2] - y[2]) for x, y in zip(pa, pb)) / (3 * len(pa))
ok = []
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={'width': 400, 'height': 300})
    pg.goto('data:text/html,<body style="margin:0;background:#222"></body>')
    pg.add_script_tag(content=open('' + os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'ui') + '/fx.js').read().replace("'use strict';", ''), type='text/javascript') if False else None
    pg.evaluate("window.clamp=(v,a,b)=>Math.min(b,Math.max(a,v)); window.TAURI=null;")
    pg.add_script_tag(content=open('' + os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'ui') + '/fx.js').read())
    import base64
    data = 'data:image/png;base64,' + base64.b64encode(open('/tmp/t7/fx.png', 'rb').read()).decode()
    pg.evaluate("""(src) => { document.body.innerHTML = '<div id=b style="width:320px;height:240px;position:relative;overflow:hidden;background:#000"><img id=i style="position:absolute;inset:0;width:100%;height:100%;object-fit:contain"></div>'; document.getElementById('i').src = src; }""", data)
    pg.wait_for_function("document.getElementById('i').complete")
    base = Image.open('/tmp/t7/fx.png').convert('RGB')
    for name, effs in CASES.items():
        st = pg.evaluate("(e) => fxStyle(e.map(([k,a]) => ({kind:k, amount:a})), 0, 3, {w:320,h:240}, {w:320,h:240})", effs)
        pg.evaluate("(s) => { const i = document.getElementById('i'); i.style.filter = s.filter; i.style.transform = s.transform; }", st)
        pg.wait_for_timeout(120)
        prev = Image.open(io.BytesIO(pg.locator('#b').screenshot())).convert('RGB')
        out = ffmpeg_frame(effs)
        d = diff(prev, out); lim = LIMIT.get(name, 9)
        ok.append(d < lim); print('PASS' if d < lim else 'FAIL', f'{name:18s} разница предпросмотр/экспорт = {d:5.1f} (порог {lim})')
    b.close()
print(f'{sum(ok)}/{len(ok)}')
