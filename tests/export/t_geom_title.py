# Переворот/зеркало/поворот действуют на заставку вместе с текстом (как в предпросмотре).
import sys; sys.path.insert(0, '.')
from common import *
M = [media(1, 'm.mp4', 'video', 4, 'h264', 'aac')]
res = []
def pos(fx):
    spec = build(project([clip(1, 0, 'video', 0, 0, 2, title=title("Конец", vPos='top', align='left', bgColor='#336699'), effects=fx)], M),
                 {"format": "mp4h264", "profile": "custom", "width": 320, "height": 240, "fps": 25, "quality": "low", "speed": "fast"})
    r = run(spec, '/tmp/t7/g.mp4'); assert r.returncode == 0, r.stderr[-300:]
    b = frame('/tmp/t7/g.mp4', 1)
    pts = [(x, y) for y in range(240) for x in range(320) if px(b, x, y, 320)[0] > 200 and px(b, x, y, 320)[1] > 200]
    return sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
x0, y0 = pos([])
for name, fx, ok in [('flip', [{"kind": "flip", "amount": 1}], lambda x, y: y > 180 and abs(x - x0) < 5),
                     ('mirror', [{"kind": "mirror", "amount": 1}], lambda x, y: x > 220 and abs(y - y0) < 5),
                     ('rotate', [{"kind": "rotate", "amount": 90}], lambda x, y: x > 200 and 25 < y < 60)]:
    x, y = pos(fx); res.append(ok(x, y)); print(('PASS ' if res[-1] else 'FAIL ') + name, round(x), round(y))
print(f'{sum(res)}/{len(res)}'); raise SystemExit(0 if all(res) else 1)
