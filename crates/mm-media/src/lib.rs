//! Работа с внешним FFmpeg: поиск, ffprobe, миниатюры.
use mm_core::{
    media::{kind_from_path, parse_probe, MediaItem, MediaKind},
    session::Session,
};
use serde::Serialize;
use std::{
    collections::HashMap,
    fs, io,
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
    sync::{Mutex, MutexGuard},
};

mod export;
pub use export::{export_caps, run_export, ExportCaps, ExportEnd, ExportProgress, ExportSpec, TextFile};

pub const TOOLS_MISSING: &str = "Не найден FFmpeg. Положите ffmpeg.exe и ffprobe.exe в папку «ffmpeg» рядом с программой или добавьте FFmpeg в PATH.";

#[derive(Debug, Clone)]
pub struct Tools {
    pub ffmpeg: PathBuf,
    pub ffprobe: PathBuf,
}

fn command(p: &Path) -> Command {
    let mut c = Command::new(p);
    c.stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    c
}

fn run(p: &Path, args: &[&std::ffi::OsStr]) -> Result<Output, String> {
    command(p).args(args).output().map_err(|e| {
        if e.kind() == io::ErrorKind::NotFound { TOOLS_MISSING.to_string() } else { format!("Не удалось запустить {}: {e}", p.display()) }
    })
}

impl Tools {
    /// Ищет FFmpeg: `<папка программы>/ffmpeg/` (так он лежит в установщике), `<папка программы>/`, затем PATH.
    pub fn locate() -> Tools {
        let ext = if cfg!(windows) { ".exe" } else { "" };
        let dir = std::env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf));
        // При разработке (`cargo tauri dev`) берём FFmpeg, скачанный для установщика, из src-tauri/ffmpeg.
        let dev = if cfg!(debug_assertions) { Some(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src-tauri/ffmpeg")) } else { None };
        let find = |name: &str| {
            let file = format!("{name}{ext}");
            dir.iter()
                .flat_map(|d| [d.join("ffmpeg").join(&file), d.join(&file), d.join("resources").join("ffmpeg").join(&file)])
                .chain(dev.iter().map(|d| d.join(&file)))
                .find(|p| p.is_file())
                .unwrap_or_else(|| PathBuf::from(&file))
        };
        Tools { ffmpeg: find("ffmpeg"), ffprobe: find("ffprobe") }
    }

    fn works(p: &Path) -> bool {
        command(p).arg("-version").output().map(|o| o.status.success()).unwrap_or(false)
    }

    /// (ffmpeg доступен, ffprobe доступен)
    pub fn status(&self) -> (bool, bool) {
        (Self::works(&self.ffmpeg), Self::works(&self.ffprobe))
    }
}

/// Читает свойства файла и возвращает заготовку элемента (id и коллекцию назначает проект).
pub fn probe_item(tools: &Tools, path: &Path) -> Result<MediaItem, String> {
    let kind = kind_from_path(path).ok_or("Неподдерживаемый формат файла.")?;
    let meta = fs::metadata(path).map_err(|e| format!("Файл недоступен: {e}"))?;
    if !meta.is_file() {
        return Err("Это не файл.".into());
    }
    let args: [&std::ffi::OsStr; 8] = ["-v".as_ref(), "error".as_ref(), "-print_format".as_ref(), "json".as_ref(), "-show_format".as_ref(), "-show_streams".as_ref(), "--".as_ref(), path.as_os_str()];
    let out = run(&tools.ffprobe, &args)?;
    if !out.status.success() {
        return Err("Файл повреждён или не распознан.".into());
    }
    let info = parse_probe(&String::from_utf8_lossy(&out.stdout), kind)?;
    Ok(MediaItem {
        id: 0,
        path: path.to_string_lossy().into_owned(),
        name: path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
        kind,
        collection_id: 0,
        size: meta.len(),
        duration: info.duration,
        width: info.width,
        height: info.height,
        fps: info.fps,
        video_codec: info.video_codec,
        audio_tracks: info.audio_tracks,
        thumb: None,
    })
}

fn fnv1a(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf2_9ce4_8422_2325, |h, b| (h ^ *b as u64).wrapping_mul(0x0100_0000_01b3))
}

/// Имя файла миниатюры в кэше: зависит от пути, размера и времени изменения.
pub fn thumb_file_name(path: &Path) -> String {
    let (size, mtime) = fs::metadata(path)
        .map(|m| (m.len(), m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs())))
        .unwrap_or((0, 0));
    format!("{:016x}.jpg", fnv1a(format!("{}|{size}|{mtime}", path.display()).as_bytes()))
}

fn try_thumb(tools: &Tools, path: &str, seek: Option<f64>, out: &Path) -> bool {
    let mut args: Vec<std::ffi::OsString> = vec!["-v".into(), "error".into()];
    if let Some(s) = seek {
        args.extend(["-ss".into(), format!("{s:.3}").into()]);
    }
    args.extend(["-i".into(), path.into(), "-frames:v".into(), "1".into(), "-vf".into(),
        "scale=160:120:force_original_aspect_ratio=decrease".into(), "-q:v".into(), "4".into(), "-y".into(), out.into()]);
    let refs: Vec<&std::ffi::OsStr> = args.iter().map(|a| a.as_os_str()).collect();
    matches!(run(&tools.ffmpeg, &refs), Ok(o) if o.status.success()) && out.is_file()
}

/// Создаёт миниатюру 160×120 (для звука не нужна).
pub fn make_thumbnail(tools: &Tools, item: &MediaItem, out: &Path) -> Result<(), String> {
    if item.kind == MediaKind::Audio {
        return Err("У звука нет миниатюры.".into());
    }
    if let Some(d) = out.parent() {
        fs::create_dir_all(d).map_err(|e| e.to_string())?;
    }
    let ok = match item.kind {
        MediaKind::Video => {
            let seek = (item.duration.unwrap_or(0.0) * 0.1).min(10.0);
            try_thumb(tools, &item.path, Some(seek), out) || try_thumb(tools, &item.path, None, out)
        }
        _ => try_thumb(tools, &item.path, None, out),
    };
    if ok { Ok(()) } else { Err("Не удалось создать миниатюру.".into()) }
}

fn b64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::with_capacity(data.len().div_ceil(3) * 4);
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            if i <= c.len() { s.push(T[(n >> (18 - 6 * i) & 63) as usize] as char) } else { s.push('=') }
        }
    }
    s
}

pub fn data_url(path: &Path) -> io::Result<String> {
    Ok(format!("data:image/jpeg;base64,{}", b64(&fs::read(path)?)))
}

/// Раскрывает папки в список поддерживаемых файлов (рекурсивно, глубина до 4).
pub fn expand_paths(paths: Vec<PathBuf>) -> Vec<PathBuf> {
    fn walk(dir: &Path, depth: u8, out: &mut Vec<PathBuf>) {
        let Ok(rd) = fs::read_dir(dir) else { return };
        let mut v: Vec<PathBuf> = rd.filter_map(|e| e.ok().map(|e| e.path())).collect();
        v.sort();
        for p in v {
            if p.is_dir() {
                if depth < 4 { walk(&p, depth + 1, out) }
            } else if kind_from_path(&p).is_some() {
                out.push(p);
            }
        }
    }
    let mut out = Vec::new();
    for p in paths {
        if p.is_dir() { walk(&p, 0, &mut out) } else { out.push(p) }
    }
    out
}

#[derive(Debug, Clone, Serialize)]
pub struct Failure {
    pub name: String,
    pub error: String,
}

fn lock(s: &Mutex<Session>) -> Result<MutexGuard<'_, Session>, String> {
    s.lock().map_err(|_| "Внутренняя ошибка состояния.".to_string())
}

/// Импортирует файлы в проект сессии. Возвращает ошибки по файлам и добавленные материалы.
pub fn import_files(
    session: &Mutex<Session>,
    tools: &Tools,
    files: Vec<PathBuf>,
    collection: u64,
    progress: &dyn Fn(usize, usize, &str),
) -> Result<(Vec<Failure>, Vec<MediaItem>), String> {
    if !tools.status().1 {
        return Err(TOOLS_MISSING.into());
    }
    let total = files.len();
    let (mut failed, mut added) = (Vec::new(), Vec::new());
    for (i, path) in files.iter().enumerate() {
        let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        progress(i + 1, total, &name);
        let path_str = path.to_string_lossy().into_owned();
        let result: Result<Option<MediaItem>, String> = if kind_from_path(path).is_none() {
            Err("Неподдерживаемый формат файла.".into())
        } else if lock(session)?.project.has_path(&path_str) {
            Err("Файл уже есть в проекте.".into())
        } else {
            probe_item(tools, path).and_then(|item| {
                let mut s = lock(session)?;
                let id = s.project.add_media(item, collection)?;
                Ok(s.project.media.iter().find(|m| m.id == id).cloned())
            })
        };
        match result {
            Ok(Some(item)) => added.push(item),
            Ok(None) => {}
            Err(error) => failed.push(Failure { name, error }),
        }
    }
    Ok((failed, added))
}

/// Создаёт миниатюры (с кэшем в `dir`), записывает путь в проект и сообщает о готовности.
pub fn make_thumbnails(session: &Mutex<Session>, tools: &Tools, items: Vec<MediaItem>, dir: &Path, ready: &dyn Fn(u64, String)) {
    for item in items.into_iter().filter(|i| i.kind != MediaKind::Audio) {
        let out = dir.join(thumb_file_name(Path::new(&item.path)));
        if !out.is_file() && make_thumbnail(tools, &item, &out).is_err() {
            continue;
        }
        if let Ok(mut s) = session.lock() {
            s.project.set_thumb(item.id, out.to_string_lossy().into_owned());
        }
        if let Ok(d) = data_url(&out) {
            ready(item.id, d);
        }
    }
}

fn file_key(path: &Path) -> u64 {
    let (size, mtime) = fs::metadata(path)
        .map(|m| (m.len(), m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs())))
        .unwrap_or((0, 0));
    fnv1a(format!("{}|{size}|{mtime}", path.display()).as_bytes())
}

/// Имя прокси-файла в кэше: зависит от пути, размера и времени изменения исходника.
pub fn proxy_file_name(path: &Path, kind: MediaKind) -> String {
    let ext = match kind {
        MediaKind::Video => "mp4",
        MediaKind::Image => "jpg",
        MediaKind::Audio => "m4a",
    };
    format!("{:016x}.{ext}", file_key(path))
}

/// Последняя непустая строка stderr FFmpeg (для сообщения об ошибке).
fn last_line(stderr: &[u8]) -> String {
    String::from_utf8_lossy(stderr).lines().rev().map(str::trim).find(|l| !l.is_empty()).unwrap_or("неизвестная ошибка").to_string()
}

/// Делает для предпросмотра копию файла в формате, который играет WebView2
/// (видео: H.264+AAC до 480 строк; изображение: JPEG; звук: AAC). Исходный файл не меняется.
pub fn make_proxy(tools: &Tools, item: &MediaItem, out: &Path) -> Result<(), String> {
    if let Some(d) = out.parent() {
        fs::create_dir_all(d).map_err(|e| e.to_string())?;
    }
    let ext = out.extension().and_then(|e| e.to_str()).unwrap_or("mp4").to_string();
    let stem = out.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let tmp = out.with_file_name(format!("{stem}.part.{ext}"));
    let mut args: Vec<std::ffi::OsString> = vec!["-v".into(), "error".into(), "-y".into(), "-i".into(), item.path.clone().into()];
    let rest: &[&str] = match item.kind {
        MediaKind::Video => &[
            "-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn",
            "-vf", "scale=-2:'min(480,trunc(ih/2)*2)',format=yuv420p",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "28", "-g", "25",
            "-c:a", "aac", "-b:a", "128k", "-ac", "2", "-movflags", "+faststart",
        ],
        MediaKind::Image => &["-frames:v", "1", "-vf", "scale='min(1920,iw)':-1", "-q:v", "3"],
        MediaKind::Audio => &["-vn", "-map", "0:a:0", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart"],
    };
    args.extend(rest.iter().map(|a| std::ffi::OsString::from(*a)));
    args.push(tmp.clone().into());
    let refs: Vec<&std::ffi::OsStr> = args.iter().map(|a| a.as_os_str()).collect();
    let res = run(&tools.ffmpeg, &refs);
    let ok = matches!(&res, Ok(o) if o.status.success()) && tmp.is_file();
    if !ok {
        let _ = fs::remove_file(&tmp);
        return Err(match res {
            Ok(o) => format!("FFmpeg не смог подготовить файл: {}", last_line(&o.stderr)),
            Err(e) => e,
        });
    }
    fs::rename(&tmp, out).map_err(|e| format!("Не удалось сохранить файл просмотра: {e}"))
}

/// Путь к прокси материала (создаётся при первом обращении, дальше берётся из кэша `dir`).
pub fn proxy_for(session: &Mutex<Session>, tools: &Tools, id: u64, dir: &Path) -> Result<String, String> {
    let item = lock(session)?.project.media.iter().find(|m| m.id == id).cloned().ok_or("Материал не найден.")?;
    let out = dir.join(proxy_file_name(Path::new(&item.path), item.kind));
    if !out.is_file() {
        make_proxy(tools, &item, &out)?;
    }
    Ok(out.to_string_lossy().into_owned())
}

/// Пиков формы волны в секунду.
pub const WAVE_RATE: usize = 20;

/// Пик громкости (0..255) каждые 1/WAVE_RATE секунды первой звуковой дорожки файла.
fn compute_waveform(tools: &Tools, path: &str) -> Result<Vec<u8>, String> {
    let args: Vec<std::ffi::OsString> = ["-v", "error", "-i", path, "-vn", "-map", "0:a:0", "-ac", "1", "-ar", "8000", "-f", "u8", "-"]
        .iter()
        .map(std::ffi::OsString::from)
        .collect();
    let refs: Vec<&std::ffi::OsStr> = args.iter().map(|a| a.as_os_str()).collect();
    let out = run(&tools.ffmpeg, &refs)?;
    if !out.status.success() {
        return Err(format!("Не удалось получить форму волны: {}", last_line(&out.stderr)));
    }
    Ok(out
        .stdout
        .chunks(8000 / WAVE_RATE)
        .map(|ch| {
            let peak = ch.iter().map(|&s| (s as i16 - 128).unsigned_abs()).max().unwrap_or(0);
            peak.saturating_mul(2).min(255) as u8
        })
        .collect())
}

/// Форма волны материала в base64 (кэш в `dir`).
pub fn waveform_for(session: &Mutex<Session>, tools: &Tools, id: u64, dir: &Path) -> Result<String, String> {
    let item = lock(session)?.project.media.iter().find(|m| m.id == id).cloned().ok_or("Материал не найден.")?;
    if item.kind == MediaKind::Image {
        return Err("У изображения нет звука.".into());
    }
    let cache = dir.join(format!("{:016x}.wave", file_key(Path::new(&item.path))));
    if let Ok(bytes) = fs::read(&cache) {
        return Ok(b64(&bytes));
    }
    let peaks = compute_waveform(tools, &item.path)?;
    if fs::create_dir_all(dir).is_ok() {
        let _ = fs::write(&cache, &peaks);
    }
    Ok(b64(&peaks))
}

/// Миниатюры (data URL) для перечисленных материалов.
pub fn thumbs_for(session: &Mutex<Session>, ids: &[u64]) -> Result<HashMap<u64, String>, String> {
    let paths: Vec<(u64, String)> = lock(session)?
        .project
        .media
        .iter()
        .filter(|m| ids.contains(&m.id))
        .filter_map(|m| m.thumb.clone().map(|t| (m.id, t)))
        .collect();
    Ok(paths.into_iter().filter_map(|(id, t)| data_url(Path::new(&t)).ok().map(|d| (id, d))).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_vectors() {
        assert_eq!(b64(b""), "");
        assert_eq!(b64(b"f"), "Zg==");
        assert_eq!(b64(b"fo"), "Zm8=");
        assert_eq!(b64(b"foo"), "Zm9v");
        assert_eq!(b64(b"foobar"), "Zm9vYmFy");
    }

    fn gen(dir: &Path, name: &str, args: &[&str]) -> PathBuf {
        let p = dir.join(name);
        let ok = Command::new("ffmpeg").args(["-v", "error", "-y"]).args(args).arg(&p).status().map(|s| s.success()).unwrap_or(false);
        assert!(ok, "ffmpeg не смог создать {name}");
        p
    }

    #[test]
    fn real_files() {
        let tools = Tools::locate();
        if tools.status() != (true, true) {
            eprintln!("FFmpeg не установлен — тест пропущен");
            return;
        }
        let dir = std::env::temp_dir().join(format!("mm2-media-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let v = gen(&dir, "клип с пробелом.mp4", &["-f", "lavfi", "-i", "testsrc=duration=2:size=320x240:rate=25", "-f", "lavfi", "-i", "sine=duration=2", "-pix_fmt", "yuv420p", "-shortest"]);
        let i = gen(&dir, "pic.png", &["-f", "lavfi", "-i", "testsrc=size=64x48", "-frames:v", "1"]);
        let a = gen(&dir, "snd.wav", &["-f", "lavfi", "-i", "sine=duration=1"]);

        let vi = probe_item(&tools, &v).unwrap();
        assert_eq!((vi.width, vi.height, vi.fps), (Some(320), Some(240), Some(25.0)));
        assert!((vi.duration.unwrap() - 2.0).abs() < 0.2);
        assert_eq!(vi.audio_tracks.len(), 1);
        let ii = probe_item(&tools, &i).unwrap();
        assert_eq!((ii.kind, ii.duration), (MediaKind::Image, None));
        let ai = probe_item(&tools, &a).unwrap();
        assert!(ai.width.is_none() && ai.audio_tracks.len() == 1);
        assert!(probe_item(&tools, &dir.join("нет.mp4")).is_err());

        let out = dir.join("t").join(thumb_file_name(&v));
        make_thumbnail(&tools, &vi, &out).unwrap();
        assert!(data_url(&out).unwrap().starts_with("data:image/jpeg;base64,/9j/"));
        make_thumbnail(&tools, &ii, &dir.join("t").join(thumb_file_name(&i))).unwrap();
        assert!(make_thumbnail(&tools, &ai, &dir.join("x.jpg")).is_err());

        let bad = dir.join("bad.mp4");
        fs::write(&bad, b"not a video").unwrap();
        assert!(probe_item(&tools, &bad).is_err());
        assert_eq!(expand_paths(vec![dir.clone()]).len(), 6); // mp4, png, wav, bad.mp4 и две миниатюры в t/
        let _ = fs::remove_dir_all(dir);
    }
}
