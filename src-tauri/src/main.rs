#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use mm_core::{
    effects::Effect,
    file,
    titles::Title,
    media::{AUDIO_EXT, IMAGE_EXT, VIDEO_EXT},
    session::{Session, View},
    settings::{self, Settings},
};
use mm_media::{Failure, Tools};
use serde::Serialize;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex},
};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

struct AppState {
    session: Mutex<Session>,
    tools: Tools,
    /// Флаг отмены текущего экспорта.
    export_cancel: Arc<AtomicBool>,
}

/// Выполняет действие над сессией под блокировкой.
fn sess<T>(state: &State<AppState>, f: impl FnOnce(&mut Session) -> Result<T, String>) -> Result<T, String> {
    let mut s = state.session.lock().map_err(|_| "Внутренняя ошибка состояния.".to_string())?;
    f(&mut s)
}

/* ---------- настройки и окно ---------- */

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_config_dir().map(|d| d.join("settings.json")).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_settings(app: AppHandle) -> Result<Settings, String> {
    Ok(settings::load(&settings_path(&app)?))
}

#[tauri::command]
fn save_settings(app: AppHandle, settings: Settings) -> Result<(), String> {
    settings::save(&settings_path(&app)?, &settings).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_fullscreen(window: WebviewWindow, on: bool) -> Result<(), String> {
    window.set_fullscreen(on).map_err(|e| e.to_string())
}

#[tauri::command]
fn window_minimize(window: WebviewWindow) -> Result<(), String> {
    window.minimize().map_err(|e| e.to_string())
}

#[tauri::command]
fn window_toggle_maximize(window: WebviewWindow) -> Result<(), String> {
    let maximized = window.is_maximized().map_err(|e| e.to_string())?;
    if maximized { window.unmaximize() } else { window.maximize() }.map_err(|e| e.to_string())
}

#[tauri::command]
fn exit_app(app: AppHandle) {
    app.exit(0);
}

/* ---------- проект, коллекции ---------- */

#[tauri::command]
fn get_project(state: State<AppState>) -> Result<View, String> {
    sess(&state, |s| Ok(s.view()))
}

#[tauri::command]
fn new_project(app: AppHandle, state: State<AppState>) -> Result<View, String> {
    let v = sess(&state, |s| Ok(s.new_project()))?;
    clear_recovery(&app);
    Ok(v)
}

/* ---------- файлы проекта (.mm2), автосохранение ---------- */

fn recent_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_config_dir().map(|d| d.join("recent.json")).map_err(|e| e.to_string())
}

fn recovery_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map(|d| d.join("recovery")).map_err(|e| e.to_string())
}

/// Автосохранение больше не нужно: текущее состояние сохранено, открыто заново или сброшено.
fn clear_recovery(app: &AppHandle) {
    if let Ok(dir) = recovery_dir(app) {
        let _ = std::fs::remove_file(dir.join("recovery.mm2"));
        let _ = std::fs::remove_file(dir.join("recovery.json"));
    }
}

fn note_recent(app: &AppHandle, path: &str) {
    if let Ok(f) = recent_path(app) {
        let _ = file::push_recent(&f, path);
    }
}

#[derive(Serialize)]
struct OpenResult {
    project: View,
    missing: Vec<u64>,
}

#[derive(Serialize)]
struct RelinkResult {
    project: View,
    found: usize,
    missing: Vec<u64>,
}

#[derive(Serialize)]
struct RecoveryInfo {
    path: Option<String>,
}

#[tauri::command]
async fn pick_project_path(app: AppHandle, mode: String, name: String) -> Result<Option<String>, String> {
    let dlg = app.dialog().file().add_filter("Проект Classic Movie Maker", &[file::EXT]);
    let picked = if mode == "save" { dlg.set_file_name(format!("{name}.{}", file::EXT)).blocking_save_file() } else { dlg.blocking_pick_file() };
    Ok(picked.and_then(|f| f.into_path().ok()).map(|p| p.to_string_lossy().into_owned()))
}

#[tauri::command]
async fn pick_folder(app: AppHandle) -> Result<Option<String>, String> {
    Ok(app.dialog().file().blocking_pick_folder().and_then(|f| f.into_path().ok()).map(|p| p.to_string_lossy().into_owned()))
}

#[tauri::command]
fn project_open(app: AppHandle, state: State<AppState>, path: String) -> Result<OpenResult, String> {
    let p = PathBuf::from(&path);
    let r = sess(&state, |s| {
        let project = s.open(&p)?;
        Ok(OpenResult { project, missing: s.missing() })
    });
    match &r {
        Ok(_) => {
            note_recent(&app, &path);
            clear_recovery(&app);
        }
        Err(_) if !p.exists() => {
            if let Ok(f) = recent_path(&app) {
                let _ = file::remove_recent(&f, &path);
            }
        }
        Err(_) => {}
    }
    r
}

/// Сохраняет проект: `path` = `None` — в текущий файл.
#[tauri::command]
fn project_save(app: AppHandle, state: State<AppState>, path: Option<String>) -> Result<View, String> {
    let target = path.map(PathBuf::from);
    let v = sess(&state, |s| s.save(target.as_deref()))?;
    if let Some(p) = &v.file.path {
        note_recent(&app, p);
    }
    clear_recovery(&app);
    Ok(v)
}

/// Проект, указанный при запуске (двойной щелчок по .mm2 в проводнике).
#[tauri::command]
fn startup_file() -> Option<String> {
    std::env::args().skip(1).find(|a| a.to_lowercase().ends_with(".mm2") && Path::new(a).is_file())
}

#[tauri::command]
fn recent_list(app: AppHandle) -> Vec<String> {
    recent_path(&app).map(|f| file::load_recent(&f)).unwrap_or_default().into_iter().filter(|p| Path::new(p).is_file()).collect()
}

/// Автосохранение: пока есть несохранённые изменения, пишет копию проекта в папку данных программы.
#[tauri::command]
fn project_autosave(app: AppHandle, state: State<AppState>) -> Result<(), String> {
    let snapshot = sess(&state, |s| Ok(if s.is_dirty() { Some((s.recovery_text()?, s.path.clone())) } else { None }))?;
    match snapshot {
        None => {
            clear_recovery(&app);
            Ok(())
        }
        Some((text, path)) => {
            let dir = recovery_dir(&app)?;
            let meta = serde_json::json!({ "path": path.map(|p| p.to_string_lossy().into_owned()) }).to_string();
            file::write_atomic(&dir.join("recovery.mm2"), &text).map_err(|e| e.to_string())?;
            file::write_atomic(&dir.join("recovery.json"), &meta).map_err(|e| e.to_string())
        }
    }
}

#[tauri::command]
fn recovery_info(app: AppHandle) -> Option<RecoveryInfo> {
    let dir = recovery_dir(&app).ok()?;
    if !dir.join("recovery.mm2").is_file() {
        return None;
    }
    let path = std::fs::read_to_string(dir.join("recovery.json"))
        .ok()
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
        .and_then(|v| v["path"].as_str().map(String::from));
    Some(RecoveryInfo { path })
}

#[tauri::command]
fn recovery_restore(app: AppHandle, state: State<AppState>) -> Result<OpenResult, String> {
    let dir = recovery_dir(&app)?;
    let text = std::fs::read_to_string(dir.join("recovery.mm2")).map_err(|e| format!("Не удалось прочитать автосохранение: {e}"))?;
    let project = file::parse(&text, None)?;
    let path = std::fs::read_to_string(dir.join("recovery.json"))
        .ok()
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
        .and_then(|v| v["path"].as_str().map(PathBuf::from));
    sess(&state, |s| {
        let project = s.restore(project, path);
        Ok(OpenResult { project, missing: s.missing() })
    })
}

#[tauri::command]
fn recovery_discard(app: AppHandle) {
    clear_recovery(&app);
}

#[tauri::command]
fn project_missing(state: State<AppState>) -> Result<Vec<u64>, String> {
    sess(&state, |s| Ok(s.missing()))
}

#[tauri::command]
fn media_set_path(state: State<AppState>, id: u64, path: String) -> Result<View, String> {
    sess(&state, |s| s.media_set_path(id, &path))
}

#[tauri::command]
async fn media_relink_folder(app: AppHandle, dir: String) -> Result<RelinkResult, String> {
    // Поиск по папке может быть долгим — выполняем в фоне, не блокируя интерфейс.
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        sess(&state, |s| {
            let (project, found) = s.relink_in_folder(Path::new(&dir));
            Ok(RelinkResult { project, found, missing: s.missing() })
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn set_video_settings(state: State<AppState>, width: u32, height: u32, fps: f64) -> Result<View, String> {
    sess(&state, |s| s.set_video(width, height, fps))
}

#[tauri::command]
fn collection_add(state: State<AppState>, parent: u64, name: String) -> Result<View, String> {
    sess(&state, |s| s.collection_add(parent, &name))
}

#[tauri::command]
fn collection_rename(state: State<AppState>, id: u64, name: String) -> Result<View, String> {
    sess(&state, |s| s.collection_rename(id, &name))
}

#[tauri::command]
fn collection_delete(state: State<AppState>, id: u64) -> Result<View, String> {
    sess(&state, |s| s.collection_delete(id))
}

#[tauri::command]
fn media_move(state: State<AppState>, ids: Vec<u64>, target: u64) -> Result<View, String> {
    sess(&state, |s| s.media_move(&ids, target))
}

#[tauri::command]
fn media_remove(state: State<AppState>, ids: Vec<u64>) -> Result<View, String> {
    sess(&state, |s| Ok(s.media_remove(&ids)))
}

/* ---------- монтаж ---------- */
// Параметры приходят из JS в camelCase: mediaIds, inPoint, outPoint.

#[tauri::command]
fn clips_add(state: State<AppState>, media_ids: Vec<u64>, track: String, index: Option<usize>, start: Option<f64>) -> Result<View, String> {
    sess(&state, |s| s.clips_add(&media_ids, &track, index, start))
}

#[tauri::command]
fn clips_move_video(state: State<AppState>, ids: Vec<u64>, slot: usize) -> Result<View, String> {
    sess(&state, |s| s.clips_move_video(&ids, slot))
}

#[tauri::command]
fn clip_place_audio(state: State<AppState>, id: u64, track: String, start: f64) -> Result<View, String> {
    sess(&state, |s| s.clip_place_audio(id, &track, start))
}

#[tauri::command]
fn clip_trim(state: State<AppState>, id: u64, in_point: f64, out_point: f64) -> Result<View, String> {
    sess(&state, |s| s.clip_trim(id, in_point, out_point))
}

#[tauri::command]
fn clip_split(state: State<AppState>, id: u64, at: f64) -> Result<View, String> {
    sess(&state, |s| s.clip_split(id, at))
}

#[tauri::command]
fn clips_delete(state: State<AppState>, ids: Vec<u64>) -> Result<View, String> {
    sess(&state, |s| s.clips_delete(&ids))
}

#[tauri::command]
fn clips_paste(state: State<AppState>, ids: Vec<u64>, index: Option<usize>, start: Option<f64>) -> Result<View, String> {
    sess(&state, |s| s.clips_paste(&ids, index, start))
}

#[tauri::command]
fn clips_effects(state: State<AppState>, ids: Vec<u64>, effects: Vec<Effect>) -> Result<View, String> {
    sess(&state, |s| s.clips_effects(&ids, effects))
}

#[tauri::command]
fn transitions_set(state: State<AppState>, ids: Vec<u64>, kind: Option<String>, duration: f64) -> Result<View, String> {
    sess(&state, |s| s.transitions_set(&ids, kind.as_deref(), duration))
}

#[tauri::command]
fn clips_audio(state: State<AppState>, ids: Vec<u64>, volume: f64, muted: bool, fade_in: f64, fade_out: f64) -> Result<View, String> {
    sess(&state, |s| s.clips_audio(&ids, volume, muted, fade_in, fade_out))
}

#[tauri::command]
fn title_add(state: State<AppState>, placement: String, ref_id: Option<u64>, at: Option<f64>, duration: f64, title: Title) -> Result<View, String> {
    sess(&state, |s| s.title_add(&placement, ref_id, at, duration, title))
}

#[tauri::command]
fn title_update(state: State<AppState>, id: u64, title: Title, duration: f64) -> Result<View, String> {
    sess(&state, |s| s.title_update(id, title, duration))
}

/// Форма волны материала (пик каждые 50 мс, base64). Кэшируется в app_cache_dir/wave.
#[tauri::command]
async fn get_waveform(app: AppHandle, id: u64) -> Result<String, String> {
    let dir = app.path().app_cache_dir().map(|d| d.join("wave")).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        mm_media::waveform_for(&state.session, &state.tools, id, &dir)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Возможности FFmpeg для экспорта: кодировщики, drawtext, amix, папка шрифтов.
#[tauri::command]
async fn export_caps(app: AppHandle) -> Result<mm_media::ExportCaps, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        mm_media::export_caps(&state.tools)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Запускает экспорт (команду строит ui/exportcmd.js). Прогресс — событие `export-progress`.
/// Возвращает "done" или "cancelled"; ошибка FFmpeg приходит как Err.
#[tauri::command]
async fn export_start(app: AppHandle, spec: mm_media::ExportSpec) -> Result<String, String> {
    let cancel = {
        let state = app.state::<AppState>();
        state.export_cancel.store(false, Ordering::SeqCst);
        state.export_cancel.clone()
    };
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        mm_media::run_export(&state.tools, &spec, &cancel, |p| {
            let _ = app.emit("export-progress", p);
        })
        .map(|end| if end == mm_media::ExportEnd::Cancelled { "cancelled".to_string() } else { "done".to_string() })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn export_cancel(state: State<AppState>) {
    state.export_cancel.store(true, Ordering::SeqCst);
}

/// Диалог «Сохранить как» для готового фильма.
#[tauri::command]
async fn pick_export_path(app: AppHandle, name: String, ext: String, label: String) -> Result<Option<String>, String> {
    let picked = app.dialog().file().add_filter(label, &[ext.as_str()]).set_file_name(name).blocking_save_file();
    Ok(picked.and_then(|f| f.into_path().ok()).map(|p| p.to_string_lossy().into_owned()))
}

/// Показывает файл в проводнике.
#[tauri::command]
fn reveal_file(path: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("explorer").raw_arg(format!("/select,\"{path}\"")).spawn().map(|_| ()).map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        Err("Доступно только в Windows.".to_string())
    }
}

#[tauri::command]
fn undo(state: State<AppState>) -> Result<View, String> {
    sess(&state, |s| s.undo())
}

#[tauri::command]
fn redo(state: State<AppState>) -> Result<View, String> {
    sess(&state, |s| s.redo())
}

/* ---------- импорт ---------- */

#[derive(Serialize)]
struct ImportResult {
    project: View,
    failed: Vec<Failure>,
}

#[derive(Serialize, Clone)]
struct Progress {
    done: usize,
    total: usize,
    name: String,
}

#[derive(Serialize, Clone)]
struct ThumbReady {
    id: u64,
    data: String,
}

#[derive(Serialize)]
struct ToolStatus {
    ffmpeg: bool,
    ffprobe: bool,
}

#[tauri::command]
async fn tool_status(state: State<'_, AppState>) -> Result<ToolStatus, String> {
    let tools = state.tools.clone();
    let (ffmpeg, ffprobe) = tauri::async_runtime::spawn_blocking(move || tools.status()).await.map_err(|e| e.to_string())?;
    Ok(ToolStatus { ffmpeg, ffprobe })
}

#[tauri::command]
async fn pick_media_files(app: AppHandle, kind: Option<String>) -> Result<Vec<String>, String> {
    let (label, exts): (&str, Vec<&str>) = match kind.as_deref() {
        Some("video") => ("Видео", VIDEO_EXT.to_vec()),
        Some("image") => ("Изображения", IMAGE_EXT.to_vec()),
        Some("audio") => ("Звук и музыка", AUDIO_EXT.to_vec()),
        _ => ("Все медиафайлы", [VIDEO_EXT, IMAGE_EXT, AUDIO_EXT].concat()),
    };
    let picked = app.dialog().file().add_filter(label, &exts).blocking_pick_files();
    Ok(picked
        .unwrap_or_default()
        .into_iter()
        .filter_map(|f| f.into_path().ok())
        .map(|p| p.to_string_lossy().into_owned())
        .collect())
}

#[tauri::command]
async fn media_import(app: AppHandle, paths: Vec<String>, collection: u64) -> Result<ImportResult, String> {
    let files = mm_media::expand_paths(paths.into_iter().map(PathBuf::from).collect());
    let worker = app.clone();
    let (failed, added) = tauri::async_runtime::spawn_blocking(move || {
        let state = worker.state::<AppState>();
        mm_media::import_files(&state.session, &state.tools, files, collection, &|done, total, name| {
            let _ = worker.emit("import-progress", Progress { done, total, name: name.to_string() });
        })
    })
    .await
    .map_err(|e| e.to_string())??;
    let project = sess(&app.state::<AppState>(), |s| Ok(s.view()))?;
    // Миниатюры создаются в фоне; готовые приходят событием `thumb-ready`.
    let thumb_dir = app.path().app_cache_dir().map(|d| d.join("thumbs"));
    if let Ok(dir) = thumb_dir {
        std::thread::spawn(move || {
            let state = app.state::<AppState>();
            mm_media::make_thumbnails(&state.session, &state.tools, added, &dir, &|id, data| {
                let _ = app.emit("thumb-ready", ThumbReady { id, data });
            });
        });
    }
    Ok(ImportResult { project, failed })
}

/// Миниатюры в файле проекта не хранятся: после открытия создаём их заново (в фоне, событие `thumb-ready`).
#[tauri::command]
fn project_thumbs(app: AppHandle) -> Result<(), String> {
    let items = sess(&app.state::<AppState>(), |s| {
        Ok(s.project.media.iter().filter(|m| m.thumb.is_none() && Path::new(&m.path).is_file()).cloned().collect::<Vec<_>>())
    })?;
    if items.is_empty() {
        return Ok(());
    }
    let dir = app.path().app_cache_dir().map(|d| d.join("thumbs")).map_err(|e| e.to_string())?;
    std::thread::spawn(move || {
        let state = app.state::<AppState>();
        mm_media::make_thumbnails(&state.session, &state.tools, items, &dir, &|id, data| {
            let _ = app.emit("thumb-ready", ThumbReady { id, data });
        });
    });
    Ok(())
}

#[tauri::command]
fn get_thumbs(state: State<AppState>, ids: Vec<u64>) -> Result<HashMap<u64, String>, String> {
    mm_media::thumbs_for(&state.session, &ids)
}

/// Копия материала в формате, который играет WebView2 (для предпросмотра). Первый вызов может занять время.
#[tauri::command]
async fn media_proxy(app: AppHandle, id: u64) -> Result<String, String> {
    let dir = app.path().app_cache_dir().map(|d| d.join("proxy")).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        mm_media::proxy_for(&state.session, &state.tools, id, &dir)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .on_window_event(|window, event| {
            // Закрытие окна (Alt+F4 и т.п.) при несохранённых изменениях: спрашиваем у интерфейса.
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let dirty = window.state::<AppState>().session.lock().map(|s| s.is_dirty()).unwrap_or(false);
                if dirty {
                    api.prevent_close();
                    let _ = window.emit("close-requested", ());
                }
            }
        })
        .manage(AppState { session: Mutex::new(Session::new()), tools: Tools::locate(), export_cancel: Arc::new(AtomicBool::new(false)) })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            save_settings,
            set_fullscreen,
            window_minimize,
            window_toggle_maximize,
            exit_app,
            get_project,
            new_project,
            pick_project_path,
            pick_folder,
            project_open,
            project_save,
            recent_list,
            startup_file,
            project_autosave,
            recovery_info,
            recovery_restore,
            recovery_discard,
            project_missing,
            media_set_path,
            media_relink_folder,
            set_video_settings,
            collection_add,
            collection_rename,
            collection_delete,
            media_move,
            media_remove,
            clips_add,
            clips_move_video,
            clip_place_audio,
            clip_trim,
            clip_split,
            clips_delete,
            clips_paste,
            clips_effects,
            transitions_set,
            clips_audio,
            title_add,
            title_update,
            get_waveform,
            export_caps,
            export_start,
            export_cancel,
            pick_export_path,
            reveal_file,
            undo,
            redo,
            tool_status,
            pick_media_files,
            media_import,
            get_thumbs,
            project_thumbs,
            media_proxy
        ])
        .run(tauri::generate_context!())
        .expect("ошибка запуска Classic Movie Maker");
}
