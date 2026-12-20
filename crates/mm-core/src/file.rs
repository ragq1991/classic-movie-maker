//! Файл проекта (.mm2): JSON, запись через временный файл, относительные пути, недавние проекты, поиск потерянных файлов.
use crate::project::{Project, FORMAT_VERSION};
use std::{
    collections::HashMap,
    fs, io,
    path::{Path, PathBuf},
};

pub const EXT: &str = "mm2";
const RECENT_MAX: usize = 8;

/// Добавляет расширение .mm2, если пользователь его не указал.
pub fn with_ext(path: &Path) -> PathBuf {
    if path.extension().is_some() { path.to_path_buf() } else { path.with_extension(EXT) }
}

/// Имя проекта по имени файла.
pub fn name_from_path(path: &Path) -> String {
    path.file_stem().map(|s| s.to_string_lossy().into_owned()).filter(|s| !s.is_empty()).unwrap_or_else(|| "Без имени".into())
}

/// Путь материала относительно папки проекта, если он лежит внутри неё; иначе без изменений.
fn relativize(media_path: &str, dir: &Path) -> String {
    match Path::new(media_path).strip_prefix(dir) {
        Ok(rel) if !rel.as_os_str().is_empty() => rel.to_string_lossy().into_owned(),
        _ => media_path.to_string(),
    }
}

/// JSON проекта для записи в файл; пути внутри папки `dir` становятся относительными.
pub fn serialize(project: &Project, dir: Option<&Path>) -> Result<String, String> {
    let mut p = project.clone();
    for m in &mut p.media {
        m.thumb = None; // миниатюры — кэш, в файле не нужны
        if let Some(d) = dir {
            m.path = relativize(&m.path, d);
        }
    }
    serde_json::to_string_pretty(&p).map_err(|e| format!("Не удалось подготовить проект: {e}"))
}

/// Разбор файла проекта. Относительные пути приводятся к абсолютным относительно `dir`.
pub fn parse(text: &str, dir: Option<&Path>) -> Result<Project, String> {
    let text = text.trim_start_matches('\u{feff}');
    let v: serde_json::Value = serde_json::from_str(text).map_err(|_| "Файл повреждён или не является проектом Classic Movie Maker.".to_string())?;
    let ver = v.get("formatVersion").and_then(|x| x.as_u64()).ok_or("Файл не является проектом Classic Movie Maker.")?;
    if ver > FORMAT_VERSION as u64 {
        return Err("Проект создан в более новой версии программы и не может быть открыт.".into());
    }
    // Здесь будут миграции старых версий формата (ver < FORMAT_VERSION).
    let mut p: Project = serde_json::from_value(v).map_err(|e| format!("Файл проекта повреждён: {e}"))?;
    if !p.collections.iter().any(|c| c.parent.is_none()) {
        return Err("Файл проекта повреждён: нет корневой коллекции.".into());
    }
    let root = p.root_id();
    let ids: Vec<u64> = p.collections.iter().map(|c| c.id).collect();
    for m in &mut p.media {
        if !ids.contains(&m.collection_id) {
            m.collection_id = root;
        }
        if let Some(d) = dir {
            if Path::new(&m.path).is_relative() {
                m.path = d.join(&m.path).to_string_lossy().into_owned();
            }
        }
    }
    // Клипы без материала (кроме титров) и счётчик идентификаторов приводим в порядок.
    let media: Vec<u64> = p.media.iter().map(|m| m.id).collect();
    p.timeline.clips.retain(|c| c.title.is_some() || media.contains(&c.media_id));
    let max = p.collections.iter().map(|c| c.id).chain(p.media.iter().map(|m| m.id)).chain(p.timeline.clips.iter().map(|c| c.id)).max().unwrap_or(0);
    if p.next_id <= max {
        p.next_id = max + 1;
    }
    p.format_version = FORMAT_VERSION;
    p.relayout();
    Ok(p)
}

/// Запись через временный файл: при сбое старый проект остаётся целым.
pub fn write_atomic(path: &Path, text: &str) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        if !dir.as_os_str().is_empty() {
            fs::create_dir_all(dir)?;
        }
    }
    let tmp = path.with_extension("mm2.tmp");
    fs::write(&tmp, text)?;
    fs::rename(&tmp, path).inspect_err(|_| {
        let _ = fs::remove_file(&tmp);
    })
}

pub fn save_project(project: &Project, path: &Path) -> Result<(), String> {
    let text = serialize(project, path.parent())?;
    write_atomic(path, &text).map_err(|e| format!("Не удалось сохранить проект: {e}"))
}

pub fn load_project(path: &Path) -> Result<Project, String> {
    let text = fs::read_to_string(path).map_err(|e| format!("Не удалось открыть файл: {e}"))?;
    parse(&text, path.parent())
}

/// Материалы, файлов которых нет на диске.
pub fn missing_media(project: &Project) -> Vec<u64> {
    project.media.iter().filter(|m| !Path::new(&m.path).is_file()).map(|m| m.id).collect()
}

/// Ищет в папке (с вложенными, до 8 уровней и 100 000 записей) файлы с указанными именами.
/// Возвращает имя (в нижнем регистре) → найденный путь.
pub fn find_by_names(dir: &Path, names: &[String]) -> HashMap<String, PathBuf> {
    let want: Vec<String> = names.iter().map(|n| n.to_lowercase()).collect();
    let mut found = HashMap::new();
    let mut stack = vec![(dir.to_path_buf(), 0u32)];
    let mut seen = 0usize;
    while let Some((d, depth)) = stack.pop() {
        let Ok(rd) = fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            seen += 1;
            if seen > 100_000 || found.len() == want.len() {
                return found;
            }
            let p = e.path();
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_dir() {
                if depth < 8 {
                    stack.push((p, depth + 1));
                }
            } else if let Some(n) = p.file_name().map(|n| n.to_string_lossy().to_lowercase()) {
                if want.contains(&n) {
                    found.entry(n).or_insert(p);
                }
            }
        }
    }
    found
}

/* ---------- недавние проекты ---------- */

pub fn load_recent(file: &Path) -> Vec<String> {
    fs::read_to_string(file).ok().and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok()).unwrap_or_default()
}

pub fn push_recent(file: &Path, project_path: &str) -> io::Result<Vec<String>> {
    let mut list = load_recent(file);
    list.retain(|p| !p.eq_ignore_ascii_case(project_path));
    list.insert(0, project_path.to_string());
    list.truncate(RECENT_MAX);
    write_atomic(file, &serde_json::to_string(&list).map_err(io::Error::other)?)?;
    Ok(list)
}

pub fn remove_recent(file: &Path, project_path: &str) -> io::Result<()> {
    let mut list = load_recent(file);
    list.retain(|p| p != project_path);
    write_atomic(file, &serde_json::to_string(&list).map_err(io::Error::other)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::media::{MediaItem, MediaKind};

    fn item(path: &str) -> MediaItem {
        MediaItem { id: 0, path: path.into(), name: "v.mp4".into(), kind: MediaKind::Video, collection_id: 0, size: 1, duration: Some(10.0),
            width: None, height: None, fps: None, video_codec: None, audio_tracks: vec![], thumb: Some("t".into()) }
    }
    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("mm2-file-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn roundtrip_relative_paths_and_atomic_write() {
        let dir = tmp("rt");
        let inside = dir.join("media").join("v.mp4");
        fs::create_dir_all(inside.parent().unwrap()).unwrap();
        fs::write(&inside, b"x").unwrap();
        let mut p = Project::new();
        let root = p.root_id();
        let a = p.add_media(item(&inside.to_string_lossy()), root).unwrap();
        let b = p.add_media(item("Z:/elsewhere/w.mp4"), root).unwrap();
        p.add_clips(&[a, b], crate::timeline::Track::Video, None, None).unwrap();
        let file = dir.join("film.mm2");
        save_project(&p, &file).unwrap();
        let text = fs::read_to_string(&file).unwrap();
        assert!(text.contains("\"media\\\\v.mp4\"") || text.contains("\"media/v.mp4\""), "путь внутри папки стал относительным");
        assert!(text.contains("Z:/elsewhere/w.mp4"), "путь снаружи остался абсолютным");
        assert!(!dir.join("film.mm2.tmp").exists());
        let q = load_project(&file).unwrap();
        assert_eq!(q.media.len(), 2);
        assert_eq!(q.media[0].path, dir.join("media").join("v.mp4").to_string_lossy());
        assert!(q.media[0].thumb.is_none());
        assert_eq!(q.timeline.clips.len(), 2);
        assert_eq!(missing_media(&q), vec![q.media[1].id]);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn rejects_bad_and_newer_files_and_repairs_ids() {
        assert!(parse("{ broken", None).is_err());
        assert!(parse("{\"a\":1}", None).is_err());
        let newer = format!("{{\"formatVersion\":{}}}", FORMAT_VERSION + 1);
        assert!(parse(&newer, None).unwrap_err().contains("новой версии"));
        let mut p = Project::new();
        let root = p.root_id();
        let a = p.add_media(item("a.mp4"), root).unwrap();
        p.add_clips(&[a], crate::timeline::Track::Video, None, None).unwrap();
        let mut v = serde_json::to_value(&p).unwrap();
        v["nextId"] = 1.into();
        v["media"][0]["collectionId"] = 999.into();
        let q = parse(&v.to_string(), None).unwrap();
        assert!(q.next_id > a && q.media[0].collection_id == root);
        // BOM в начале файла допустим
        assert!(parse(&format!("\u{feff}{}", serde_json::to_string(&p).unwrap()), None).is_ok());
    }

    #[test]
    fn find_and_recent() {
        let dir = tmp("find");
        fs::create_dir_all(dir.join("a/b")).unwrap();
        fs::write(dir.join("a/b/Clip.MP4"), b"x").unwrap();
        let r = find_by_names(&dir, &["clip.mp4".into(), "none.mp4".into()]);
        assert_eq!(r.len(), 1);
        assert!(r["clip.mp4"].ends_with("Clip.MP4"));
        let rf = dir.join("recent.json");
        assert!(load_recent(&rf).is_empty());
        for i in 0..10 {
            push_recent(&rf, &format!("p{i}.mm2")).unwrap();
        }
        let l = push_recent(&rf, "P5.MM2").unwrap();
        assert_eq!(l.len(), RECENT_MAX);
        assert_eq!(l[0], "P5.MM2");
        assert_eq!(l.iter().filter(|p| p.eq_ignore_ascii_case("p5.mm2")).count(), 1);
        remove_recent(&rf, "P5.MM2").unwrap();
        assert!(!load_recent(&rf).contains(&"P5.MM2".to_string()));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn extension_and_name() {
        assert_eq!(with_ext(Path::new("C:/x/film")), PathBuf::from("C:/x/film.mm2"));
        assert_eq!(with_ext(Path::new("film.mm2")), PathBuf::from("film.mm2"));
        assert_eq!(name_from_path(Path::new("C:/x/Мой фильм.mm2")), "Мой фильм");
    }
}
