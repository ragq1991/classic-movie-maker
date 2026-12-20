from common import *
M = [media(1, 'a.webm', 'video', 3, 'vp8', 'opus'), media(2, 'c.png', 'image'), media(3, 'm.mp4', 'video', 4, 'h264', 'aac'), media(4, 'mus.ogg', 'audio', 6, None, 'vorbis')]
fx = lambda k, a: {"kind": k, "amount": a}
clips = [
  clip(1, 0, 'video', 0, 0, 2, title=title('Старт', bgColor='#203080')),
  clip(2, 1, 'video', 1.5, 0, 3, effects=[fx('sepia', 100), fx('mirror', 1)], transition={"kind": "fade", "duration": 0.5}),
  clip(3, 2, 'video', 3.5, 0, 2, transition={"kind": "wiperight", "duration": 1.0}),
  clip(4, 3, 'video', 4.7, 1, 3, effects=[fx('fadeout', 0.5)], transition={"kind": "circleopen", "duration": 0.8}),
  clip(5, 0, 'titles', 3.0, 0, 2, title=title('Поверх видео', size=8, vPos='bottom', bgOpacity=0.4, animIn='slideup')),
  clip(6, 4, 'audio', 0.5, 0, 5, volume=0.5, fadeIn=1.0, fadeOut=1.0),
]
proj = project(clips, M)
spec = build(proj, {"format": "mp4h264", "profile": "project", "fps": 25, "quality": "low", "speed": "fast", "mode": "crf", "abitrate": 128})
print('args', spec['args'][-30:]); print('total', spec['total'], spec['width'], spec['height'])
r = run(spec, '/tmp/t7/full.mp4')
print('ffmpeg rc', r.returncode, r.stderr[-1500:])
pr = probe('/tmp/t7/full.mp4'); print(json.dumps(pr)[:400])
dur = float(pr['format']['duration']); print('duration', dur)
ok = []
def chk(n, c, i=''): ok.append(bool(c)); print('PASS' if c else 'FAIL', n, i)
chk('ffmpeg завершился успешно', r.returncode == 0)
chk('длительность = 6.7 ±0.15', abs(dur - 6.7) < 0.15, dur)
chk('есть видео и звук', {s['codec_type'] for s in pr['streams']} == {'video', 'audio'})
v = [s for s in pr['streams'] if s['codec_type'] == 'video'][0]
chk('кодек h264, 320x240', v['codec_name'] == 'h264' and v['width'] == 320 and v['height'] == 240, v)
f = frame('/tmp/t7/full.mp4', 1.0); c = px(f, 10, 10, 320)
chk('t=1.0: заставка с синим фоном', c[2] > c[0] + 60, c)
f = frame('/tmp/t7/full.mp4', 2.6); c = px(f, 40, 30, 320)
chk('t=2.6: клип с сепией (r>g>b)', c[0] > c[1] > c[2], c)
f = frame('/tmp/t7/full.mp4', 3.9); a = px(f, 20, 120, 320); b = px(f, 300, 120, 320)
chk('t=3.9 вытирание слева направо: слева картинка (оранжевая), справа ещё видео', a[0] > 200 and a[2] < 80 and not (b[0] > 200 and b[2] < 80), (a, b))
f = frame('/tmp/t7/full.mp4', 3.9); bar = [px(f, x, 215, 320) for x in range(100, 220, 8)]
chk('t=3.9: титры поверх видео (светлые пиксели внизу)', any(sum(p) > 600 for p in bar), bar[:4])
a0 = frame('/tmp/t7/full.mp4', 0.1); b0 = frame('/tmp/t7/full.mp4', 1.0)
tx = lambda f: sum(sum(px(f, x, 120, 320)) for x in range(100, 220, 3))
chk('t=0.1: текст заставки ещё полупрозрачный (темнее, чем в t=1.0)', tx(a0) < tx(b0) * 0.8, (tx(a0), tx(b0)))
vd = subprocess.run(['ffmpeg', '-v', 'info', '-ss', '0', '-t', '0.4', '-i', '/tmp/t7/full.mp4', '-vn', '-af', 'volumedetect', '-f', 'null', '-'], capture_output=True, text=True).stderr
chk('первые 0.4 с тишина', 'mean_volume: -91' in vd or 'max_volume: -91' in vd or 'max_volume: -inf' in vd, [l for l in vd.splitlines() if 'volume' in l])
vd = subprocess.run(['ffmpeg', '-v', 'info', '-ss', '2.5', '-t', '1', '-i', '/tmp/t7/full.mp4', '-vn', '-af', 'volumedetect', '-f', 'null', '-'], capture_output=True, text=True).stderr
chk('в середине есть звук', 'max_volume' in vd and '-91' not in vd.split('max_volume:')[1][:8], [l for l in vd.splitlines() if 'max_volume' in l])
print(f'{sum(ok)}/{len(ok)}')
