import json, subprocess, os, tempfile, shutil
D = '/tmp/t7/'  # папка с тестовыми файлами (gen_media.sh)
def media(i, name, kind, dur=None, vc=None, ac=None):
    return {"id": i, "path": D + name, "name": name, "kind": kind, "collectionId": 1, "size": 1, "duration": dur, "width": 320 if kind != 'audio' else None, "height": 240 if kind != 'audio' else None, "fps": 25 if kind == 'video' else None, "videoCodec": vc, "audioTracks": [{"codec": ac, "channels": 2, "sampleRate": 48000, "language": None}] if ac else [], "thumb": None}
def clip(i, mid, track, start, a, b, **kw):
    c = {"id": i, "mediaId": mid, "track": track, "start": start, "inPoint": a, "outPoint": b, "effects": [], "transition": None, "volume": 1.0, "muted": False, "fadeIn": 0.0, "fadeOut": 0.0, "title": None}
    c.update(kw); return c
def title(text, **kw):
    t = {"text": text, "font": "Arial", "size": 10, "color": "#ffffff", "bold": True, "italic": False, "align": "center", "vPos": "middle", "bgColor": "#000000", "bgOpacity": 1.0, "animIn": "fade", "animOut": "fade", "animDur": 0.5, "scroll": False}
    t.update(kw); return t
def project(clips, media_list, w=320, h=240, fps=25):
    return {"formatVersion": 1, "name": "T", "video": {"width": w, "height": h, "fps": fps}, "collections": [], "media": media_list, "timeline": {"clips": clips}, "nextId": 99}
CAPS = {"drawtextAlign": True, "amixNormalize": True, "fontsDir": "/usr/share/fonts"}
def build(proj, opt, caps=CAPS):
    r = subprocess.run(['node', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'build_cli.js')], input=json.dumps({"project": proj, "opt": opt, "caps": caps}), capture_output=True, text=True)
    out = json.loads(r.stdout or '{}')
    if 'error' in out: raise RuntimeError(out['error'])
    return out
def run(spec, out_path, extra=()):
    tmp = tempfile.mkdtemp(prefix='mm2x-')
    for f in spec['files']: open(os.path.join(tmp, f['name']), 'w', encoding='utf8').write(f['content'])
    script = os.path.join(tmp, 'filter.txt')
    open(script, 'w', encoding='utf8').write(spec['script'].replace('{TMP}', tmp))
    args = [a.replace('{SCRIPT}', script) for a in spec['args']]
    cmd = ['ffmpeg', '-hide_banner', '-y', '-nostdin', '-v', 'error', *args, *extra, out_path]
    r = subprocess.run(cmd, capture_output=True, text=True)
    shutil.rmtree(tmp, ignore_errors=True)
    return r
def probe(path):
    r = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate,duration:format=duration', '-of', 'json', path], capture_output=True, text=True)
    return json.loads(r.stdout)
def frame(path, t, w=320, h=240):
    r = subprocess.run(['ffmpeg', '-v', 'error', '-ss', str(t), '-i', path, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], capture_output=True)
    return r.stdout
def px(buf, x, y, w):
    i = (y * w + x) * 3
    return tuple(buf[i:i + 3])
