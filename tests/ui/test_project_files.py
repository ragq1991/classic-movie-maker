# Этап 8: меню «Файл», сохранение/открытие, запрос о несохранённых изменениях, восстановление, потерянные файлы.
import json, copy
from playwright.sync_api import sync_playwright

def media(i, name):
    return {"id": i, "path": "D:/lost/" + name, "name": name, "kind": "video", "collectionId": 1, "size": 1, "duration": 3,
            "width": 320, "height": 240, "fps": 25, "videoCodec": "h264", "audioTracks": [], "thumb": None}
BASE = {"formatVersion": 1, "name": "Без имени", "video": {"width": 320, "height": 240, "fps": 25},
        "collections": [{"id": 1, "name": "Коллекции", "parent": None}], "media": [], "timeline": {"clips": []}, "nextId": 5,
        "history": {"canUndo": False, "canRedo": False, "undoLabel": None, "redoLabel": None}, "file": {"path": None, "dirty": False}}
state = copy.deepcopy(BASE)
calls = []
OPENED = dict(copy.deepcopy(BASE), name="Фильм", media=[media(1, "a.mp4"), media(2, "b.mp4")], file={"path": "C:/p/Фильм.mm2", "dirty": False})
picks = {"save": "C:/p/Новый.mm2", "open": "C:/p/Фильм.mm2"}

def invoke(cmd, args):
    global state
    args = json.loads(args); calls.append((cmd, args))
    if cmd == 'get_project': return state
    if cmd == 'get_settings': return {}
    if cmd == 'tool_status': return {"ffmpeg": True, "ffprobe": True}
    if cmd == 'recent_list': return ["C:/p/Фильм.mm2", "C:/p/Другой.mm2"]
    if cmd == 'recovery_info': return {"path": None}
    if cmd == 'pick_project_path': return picks[args['mode']]
    if cmd == 'project_save':
        state = dict(state, name="Новый", file={"path": args['path'] or state['file']['path'], "dirty": False}); return state
    if cmd == 'new_project': state = copy.deepcopy(BASE); return state
    if cmd == 'project_open':
        state = copy.deepcopy(OPENED); return {"project": state, "missing": [1, 2]}
    if cmd == 'project_missing': return [m['id'] for m in state['media']]
    if cmd == 'project_thumbs': return None
    return None

INIT = """
window.__TAURI__ = { core: { invoke: (c, a) => window.pyInvoke(c, JSON.stringify(a || {})).then(r => r === undefined ? null : r),
  convertFileSrc: p => p }, event: { listen() {} }, webview: { getCurrentWebview: () => ({ onDragDropEvent() {} }) } };
"""
res = []
def check(name, ok, info=''):
    res.append(ok); print(('PASS ' if ok else 'FAIL ') + name, info)
called = lambda c: [a for (x, a) in calls if x == c]

with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 1200, 'height': 800})
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.expose_function('pyInvoke', lambda c, a: invoke(c, a))
    pg.add_init_script(INIT)
    pg.goto('http://127.0.0.1:8765/')
    pg.wait_for_function('typeof project !== "undefined" && project')
    ev = pg.evaluate
    # восстановление
    pg.wait_for_selector('.dlg-t')
    check('предложено восстановление', ev("$('.dlg-t').textContent") == 'Восстановление')
    pg.click('text=Не восстанавливать')
    check('автосохранение сброшено', len(called('recovery_discard')) == 1)
    # меню Файл
    pg.click('.mb >> text=Файл')
    items = ev("[...document.querySelectorAll('.menu .mi')].map(m => [m.textContent, m.classList.contains('dis')])")
    txt = [i[0] for i in items]
    check('пункты меню включены', all(not d for t, d in items if t.startswith(('Открыть', 'Сохранить', 'Создать'))), items)
    check('недавние проекты в меню', any('Фильм' in t for t in txt) and any('Другой' in t for t in txt), txt)
    pg.keyboard.press('Escape')
    # сохранение нового проекта: спрашивает путь
    pg.keyboard.press('Control+s'); pg.wait_for_timeout(300)
    check('Ctrl+S → диалог пути + сохранение', called('pick_project_path')[-1]['mode'] == 'save' and called('project_save')[-1]['path'] == 'C:/p/Новый.mm2', called('project_save'))
    # повторное сохранение — в тот же файл без вопроса
    n = len(called('pick_project_path')); pg.keyboard.press('Control+s'); pg.wait_for_timeout(300)
    check('повторное сохранение без диалога', len(called('pick_project_path')) == n and called('project_save')[-1]['path'] is None)
    # «Сохранить как» всегда спрашивает
    pg.keyboard.press('Control+Shift+s'); pg.wait_for_timeout(300)
    check('Сохранить как спрашивает путь', len(called('pick_project_path')) == n + 1)
    # несохранённые изменения → запрос при создании проекта
    ev("setProject({...project, file: {path: project.file.path, dirty: true}})")
    check('звёздочка в заголовке', '*' in ev("$('#title').textContent"), ev("$('#title').textContent"))
    pg.keyboard.press('Control+n'); pg.wait_for_selector('.dlg-t')
    btns = ev("[...document.querySelectorAll('.dlg-f .btn')].map(b => b.textContent)")
    check('запрос: Сохранить / Не сохранять / Отмена', btns == ['Сохранить', 'Не сохранять', 'Отмена'], btns)
    pg.click('.dlg-f >> text=Отмена'); pg.wait_for_timeout(200)
    check('отмена — проект не создан', not called('new_project'))
    pg.keyboard.press('Control+n'); pg.wait_for_selector('.dlg-t'); pg.click('.dlg-f >> text=Не сохранять'); pg.wait_for_timeout(300)
    check('«Не сохранять» создаёт проект', len(called('new_project')) == 1)
    # открытие с потерянными файлами
    pg.keyboard.press('Control+o'); pg.wait_for_selector('.miss-row', timeout=3000)
    check('открыт проект «Фильм»', ev("project.name") == 'Фильм' and called('project_open')[-1]['path'] == 'C:/p/Фильм.mm2')
    check('диалог потерянных файлов: 2 строки', ev("document.querySelectorAll('.miss-row').length") == 2)
    check('запрошены миниатюры', len(called('project_thumbs')) >= 1)
    pg.screenshot(path='/tmp/t8_missing.png')
    pg.click('.dlg-f >> text=Закрыть')
    # выход с несохранёнными изменениями
    ev("setProject({...project, file: {path: project.file.path, dirty: true}})")
    pg.evaluate("void exitApp()"); pg.wait_for_selector('.dlg-t')
    check('выход спрашивает про сохранение', 'Выход' in ev("$('.dlg-t').textContent"))
    pg.click('.dlg-f >> text=Отмена'); pg.wait_for_timeout(200)
    check('отмена выхода — программа не закрыта', not called('exit_app'))
    check('нет ошибок JS', not errs, errs)
    b.close()
print('ИТОГО', sum(res), '/', len(res)); raise SystemExit(0 if all(res) else 1)
