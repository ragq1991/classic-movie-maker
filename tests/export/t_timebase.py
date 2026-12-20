# Новые FFmpeg (7+) требуют одинаковый timebase у входов xfade: после fps он снова приводится к AVTB.
# Проверка статическая (FFmpeg 6.1 в песочнице этого не замечает), плюс экспорт должен проходить.
import sys, re; sys.path.insert(0, '.')
from common import *
M = [media(1, 'm.mp4', 'video', 4, 'h264', 'aac'), media(2, 'red.png', 'image')]
tr = {"kind": "fade", "duration": 0.5}
res = []
# переход, обычный стык, переход, стык, переход: цепочка xfade ↔ concat
clips = [clip(1, 1, 'video', 0, 0, 3), clip(2, 2, 'video', 2.5, 0, 3, transition=tr), clip(3, 1, 'video', 5.5, 0, 3),
         clip(4, 2, 'video', 8.5, 0, 3, transition=tr), clip(5, 1, 'video', 11, 0, 3), clip(6, 2, 'video', 14, 0, 3, transition=tr)]
spec = build(project(clips, M), {"format": "mp4h264", "profile": "custom", "width": 320, "height": 240, "fps": 30, "quality": "low", "speed": "fast"})
text = spec.get('script') or ''
lines = [l for l in text.split(';') if 'xfade=' in l or 'concat=' in l]
bad = [l for l in lines if re.findall(r'(fps=|settb=)[^,\[]*', l) and re.findall(r'(fps=|settb=)', l)[-1] != 'settb=']
res.append(bool(lines) and not bad); print(('PASS ' if res[-1] else 'FAIL ') + 'после fps всегда settb', len(lines), bad[:2])
r = run(spec, '/tmp/t7/tb.mp4'); res.append(r.returncode == 0); print(('PASS ' if res[-1] else 'FAIL ') + 'экспорт', r.stderr[-200:])
print(f'{sum(res)}/{len(res)}'); raise SystemExit(0 if all(res) else 1)
