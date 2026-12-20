from common import *
import io
from PIL import Image
from playwright.sync_api import sync_playwright
M = [media(1, 'fx.png', 'image')]
CASES = {
 'центр, фон заставки': (dict(), True),
 'низ, центр, плашка 45%': (dict(size=7, vPos='bottom', bgOpacity=0.45, animIn='none', animOut='none'), False),
 'верх, слева, жирный, без анимации': (dict(size=9, vPos='top', align='left', bgOpacity=0, animIn='none', animOut='none'), False),
 'справа, курсив, плашка': (dict(size=8, vPos='middle', align='right', italic=True, bold=False, bgOpacity=0.7, bgColor='#c00000', animIn='none', animOut='none'), False),
 'многострочный по центру': (dict(size=8, text='Первая строка\nВторая\nТретья строка', animIn='none', animOut='none', bgOpacity=0.5), False),
 'fade в середине анимации (t=0.25 из 2)': (dict(animIn='fade', animOut='none', animDur=0.5), False, 0.25),
 'slideup в середине анимации': (dict(animIn='slideup', animOut='none', animDur=0.5, bgOpacity=0), False, 0.25),
}
def diff(a, b):
    pa, pb = list(a.getdata()), list(b.getdata()); return sum(abs(x[0]-y[0]) + abs(x[1]-y[1]) + abs(x[2]-y[2]) for x, y in zip(pa, pb)) / (3 * len(pa))
ok = []
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={'width': 400, 'height': 300})
    pg.goto('data:text/html,<body style="margin:0"></body>')
    pg.evaluate("window.clamp=(v,a,b)=>Math.min(b,Math.max(a,v));"); pg.add_script_tag(content=open('' + os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'ui') + '/fx.js').read())
    import base64
    img = 'data:image/png;base64,' + base64.b64encode(open('/tmp/t7/fx.png', 'rb').read()).decode()
    for name, v in CASES.items():
        kw, full = v[0], v[1]; t = v[2] if len(v) > 2 else 1.0
        spec = title(kw.pop('text', 'Привет, мир'), font='Arial', **kw)
        # экспорт
        if full:
            clips = [clip(1, 0, 'video', 0, 0, 2, title=spec)]
        else:
            clips = [clip(1, 1, 'video', 0, 0, 2), clip(2, 0, 'titles', 0, 0, 2, title=spec)]
        s = build(project(clips, M), {"format": "mkv", "vcodec": "libx264", "profile": "custom", "width": 320, "height": 240, "fps": 25, "quality": "best", "speed": "fast"})
        r = run(s, '/tmp/t7/ti.mkv'); assert r.returncode == 0, r.stderr[-300:]
        out = Image.frombytes('RGB', (320, 240), frame('/tmp/t7/ti.mkv', t))
        # предпросмотр
        pg.evaluate("""([src, spec, full, t]) => { document.body.innerHTML = '<style>#s{background:#000;position:relative;width:320px;height:240px;overflow:hidden}.tt{position:absolute;inset:0;display:flex;flex-direction:column;box-sizing:border-box;overflow:hidden}</style><div id=s>' + (full ? '' : '<img style="position:absolute;inset:0;width:100%;height:100%" src="' + src + '">') + '<div id=d class=tt></div></div>';
          renderTitle(document.getElementById('d'), spec, t, 2, {w: 320, h: 240}, full); }""", [img, spec, full, t])
        pg.wait_for_timeout(150)
        prev = Image.open(io.BytesIO(pg.locator('#s').screenshot())).convert('RGB')
        d = diff(prev, out); ok.append(d < 14); print('PASS' if d < 14 else 'FAIL', f'{name:42s} расхождение {d:5.1f}')
        if d >= 14: prev.save(f'/tmp/t7/ti_prev_{len(ok)}.png'); out.save(f'/tmp/t7/ti_out_{len(ok)}.png')
    b.close()
print(f'{sum(ok)}/{len(ok)}')
