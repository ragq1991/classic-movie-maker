from common import *
M = [media(1, 'a.webm', 'video', 3, 'vp8', 'opus')]
proj = project([clip(1, 1, 'video', 0, 0, 1)], M)
opt = {"format": "mp4h264", "profile": "custom", "width": 160, "height": 90, "fps": 10}
ok = []
for name, caps, want in [('по умолчанию', CAPS, '-filter_complex_script'), ('FFmpeg 6 (опция в справке)', {**CAPS, 'scriptOpt': '-filter_complex_script'}, '-filter_complex_script'), ('FFmpeg 7+/8 (опции нет)', {**CAPS, 'scriptOpt': '-/filter_complex'}, '-/filter_complex')]:
    a = build(proj, opt, caps)['args']; i = a.index(want); good = a[i + 1] == '{SCRIPT}' and ('-filter_complex_script' not in a or want == '-filter_complex_script')
    ok.append(good); print('PASS' if good else 'FAIL', name, want)
r = run(build(proj, opt, CAPS), '/tmp/t7/so.mp4'); ok.append(r.returncode == 0); print('PASS' if ok[-1] else 'FAIL', 'экспорт с опцией по умолчанию работает на ffmpeg песочницы')
print(f'{sum(ok)}/{len(ok)}')
