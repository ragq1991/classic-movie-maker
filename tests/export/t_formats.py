from common import *
M = [media(1, 'a.webm', 'video', 3, 'vp8', 'opus'), media(4, 'mus.ogg', 'audio', 6, None, 'vorbis')]
clips = [clip(1, 1, 'video', 0, 0, 1.5), clip(2, 1, 'video', 1.5, 1, 2, transition={"kind": "slideleft", "duration": 0.4}), clip(3, 4, 'audio', 0, 0, 2)]
proj = project(clips, M)
ok = []
cases = [('mp4h264', 'libx264', 'aac', {}), ('mp4h265', 'libx265', 'aac', {}), ('mkv', 'libx264', 'aac', {}), ('mkv', 'libx265', 'libopus', {}), ('mkv', 'libvpx-vp9', 'libvorbis', {}),
         ('avi', 'libx264', 'libmp3lame', {}), ('avi', 'mpeg4', 'libmp3lame', {}), ('avi', 'mpeg4', 'aac', {"mode": "bitrate", "vbitrate": 500}), ('webm', 'libvpx-vp9', 'libopus', {}),
         ('webm', 'libvpx-vp9', 'libopus', {"mode": "bitrate", "vbitrate": 400}), ('wmv', 'wmv2', 'wmav2', {}), ('mp4h264', 'libx264', 'aac', {"mode": "bitrate", "vbitrate": 800, "quality": "best", "speed": "slow"})]
for fmt, vc, ac, extra in cases:
    opt = {"format": fmt, "vcodec": vc, "acodec": ac, "profile": "custom", "width": 160, "height": 90, "fps": 12, "quality": "low", "speed": "fast", "abitrate": 64, **extra}
    spec = build(proj, opt)
    out = f'/tmp/t7/f_{fmt}_{vc}.{spec["ext"]}'
    r = run(spec, out)
    good = r.returncode == 0 and os.path.exists(out)
    if good:
        pr = probe(out); v = [s for s in pr['streams'] if s['codec_type'] == 'video'][0]; a = [s for s in pr['streams'] if s['codec_type'] == 'audio']
        d = float(pr['format']['duration']); good = (v['width'], v['height']) == (160, 90) and a and abs(d - 2.5) < 0.25
        info = (v['codec_name'], a[0]['codec_name'] if a else None, round(d, 2))
    else: info = r.stderr[-300:]
    ok.append(good); print('PASS' if good else 'FAIL', fmt, vc, ac, extra, info)
# профили разрешения
for prof, wh in [('480', (640, 480)), ('720', (960, 720)), ('1080', (1440, 1080))]:
    s = build(proj, {"format": "mp4h264", "profile": prof}); ok.append((s['width'], s['height']) == wh); print('PASS' if ok[-1] else 'FAIL', 'профиль', prof, (s['width'], s['height']))
s = build(project(clips, M, 1080, 1920), {"format": "mp4h264", "profile": "720"}); ok.append((s['width'], s['height']) == (406, 720)); print('PASS' if ok[-1] else 'FAIL', 'вертикальное 9:16 → 720p', (s['width'], s['height']))
try: build(project([], M), {"format": "mp4h264"}); ok.append(False)
except RuntimeError as e: ok.append(True); print('PASS пустой проект:', e)
print(f'{sum(ok)}/{len(ok)}')
