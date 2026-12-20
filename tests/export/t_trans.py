from common import *
import io, re
from PIL import Image
from playwright.sync_api import sync_playwright
M = [media(1, 'red.png', 'image'), media(2, 'blue.png', 'image')]
KINDS = re.findall(r"id: '(\w+)', name:", open('' + os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'ui') + '/fx.js').read().split('const TRANSITIONS')[1].split('];')[0])
def ffm(kind):
    clips = [clip(1, 1, 'video', 0, 0, 2), clip(2, 2, 'video', 1, 0, 2, transition={"kind": kind, "duration": 1.0})]
    spec = build(project(clips, M), {"format": "mp4h264", "profile": "custom", "width": 320, "height": 240, "fps": 25, "quality": "best", "speed": "fast"})
    r = run(spec, '/tmp/t7/tr.mp4'); assert r.returncode == 0, r.stderr[-300:]
    return Image.frombytes('RGB', (320, 240), frame('/tmp/t7/tr.mp4', 1.5))
def diff(a, b):
    pa, pb = list(a.getdata()), list(b.getdata()); return sum(abs(x[0]-y[0]) + abs(x[1]-y[1]) + abs(x[2]-y[2]) for x, y in zip(pa, pb)) / (3 * len(pa))
ok = []
print(len(KINDS), 'переходов:', ' '.join(KINDS))
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={'width': 400, 'height': 300})
    pg.goto('data:text/html,<body style="margin:0"></body>')
    pg.evaluate("window.clamp=(v,a,b)=>Math.min(b,Math.max(a,v));"); pg.add_script_tag(content=open('' + os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'ui') + '/fx.js').read())
    pg.evaluate("""() => { document.body.innerHTML = '<style>#s{background:#000}</style><div id=s style="width:320px;height:240px;position:relative;overflow:hidden"><div id=lo style="position:absolute;inset:0;background:#f00"></div><div id=up style="position:absolute;inset:0;background:#00f"></div><div id=ov style="position:absolute;inset:0;z-index:5;display:none"></div></div>'; }""")
    for k in KINDS:
        pg.evaluate("""(k) => { const st = transitionStyle(k, 0.5); const lo = document.getElementById('lo'), up = document.getElementById('up');
          paintBox(lo, st.lower, st.top === 'lower' ? 2 : 1); paintBox(up, st.upper, st.top === 'lower' ? 1 : 2); paintOverlay(document.getElementById("ov"), st.overlay); paintUnder(document.getElementById("s"), st.under); }""", k)
        pg.wait_for_timeout(80)
        prev = Image.open(io.BytesIO(pg.locator('#s').screenshot())).convert('RGB')
        out = ffm(k); d = diff(prev, out)
        ok.append(d < 18); print('PASS' if d < 18 else 'FAIL', f'{k:12s} расхождение предпросмотр/экспорт = {d:5.1f}')
    b.close()
print(f'{sum(ok)}/{len(ok)}')
