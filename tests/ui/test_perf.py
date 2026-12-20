# Скорость интерфейса на большом проекте (без видео: клипы — изображения).
import json, copy, time
from playwright.sync_api import sync_playwright

def build(n):
    media = [{"id": i + 1, "path": f"/tmp/t4/c.png", "name": f"img{i}.png", "kind": "image", "collectionId": 1, "size": 1, "duration": None,
              "width": 320, "height": 240, "fps": None, "videoCodec": None, "audioTracks": [], "thumb": None} for i in range(n)]
    clips = [{"id": 1000 + i, "mediaId": i + 1, "track": "video", "start": i * 2.0, "inPoint": 0, "outPoint": 2.0} for i in range(n)]
    for i in range(0, n, 5):
        clips[i]["effects"] = [{"kind": "sepia", "amount": 1}]
        if i + 1 < n: clips[i + 1]["transition"] = {"kind": "fade", "duration": 0.5}
    return {"formatVersion": 1, "name": "Большой", "video": {"width": 640, "height": 480, "fps": 25},
            "collections": [{"id": 1, "name": "Коллекции", "parent": None}], "media": media, "timeline": {"clips": clips}, "nextId": 99999,
            "history": {"canUndo": False, "canRedo": False, "undoLabel": None, "redoLabel": None}, "file": {"path": None, "dirty": False}}
N = int(__import__('sys').argv[1]) if len(__import__('sys').argv) > 1 else 300
VIEW = build(N)
def invoke(cmd, args):
    if cmd == 'get_project': return VIEW
    if cmd == 'get_settings': return {"viewMode": "timeline", "timelineZoom": 60}
    if cmd == 'tool_status': return {"ffmpeg": True, "ffprobe": True}
    if cmd == 'get_thumbs': return {}
    return None
INIT = """window.__TAURI__ = { core: { invoke: (c, a) => window.pyInvoke(c, JSON.stringify(a || {})).then(r => r === undefined ? null : r),
  convertFileSrc: p => '/files?p=' + encodeURIComponent(p) }, event: { listen() {} }, webview: { getCurrentWebview: () => ({ onDragDropEvent() {} }) } };"""
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={'width': 1200, 'height': 800})
    errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.expose_function('pyInvoke', lambda c, a: invoke(c, a)); pg.add_init_script(INIT)
    pg.goto('http://127.0.0.1:8765/'); pg.wait_for_function('typeof project !== "undefined" && project')
    ev = pg.evaluate
    def t(js, reps=5):
        return ev(f"(()=>{{const t0=performance.now();for(let i=0;i<{reps};i++){{{js}}}return (performance.now()-t0)/{reps}}})()")
    print(f'клипов: {N}')
    print('setProject      %.1f мс' % t("setProject(JSON.parse(JSON.stringify(project)))"))
    print('seek (середина) %.1f мс' % t("Player.seek((i%50)*3+10)"))
    print('JS-ошибки:', errs or 'нет')
    b.close()
