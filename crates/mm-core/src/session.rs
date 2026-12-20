//! Сессия: проект + история. Все операции интерфейса проходят здесь, без зависимости от Tauri.
use crate::{effects::Effect, file, project::Project, timeline::Track, titles::Title, undo::History};
use serde::Serialize;
use std::{
    collections::hash_map::DefaultHasher,
    hash::{Hash, Hasher},
    path::{Path, PathBuf},
};

pub struct Session {
    pub project: Project,
    pub history: History,
    /// Файл проекта; `None` у нового, ещё не сохранённого проекта.
    pub path: Option<PathBuf>,
    /// Отпечаток проекта на момент последнего сохранения или открытия.
    saved: u64,
}

/// Отпечаток содержимого проекта (без миниатюр — это кэш) для определения «есть несохранённые изменения».
fn fingerprint(p: &Project) -> u64 {
    let mut q = p.clone();
    for m in &mut q.media {
        m.thumb = None;
    }
    let mut h = DefaultHasher::new();
    serde_json::to_string(&q).unwrap_or_default().hash(&mut h);
    h.finish()
}

#[derive(Debug, Serialize)]
pub struct FileInfo {
    pub path: Option<String>,
    pub dirty: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryInfo {
    pub can_undo: bool,
    pub can_redo: bool,
    pub undo_label: Option<String>,
    pub redo_label: Option<String>,
}

/// Состояние для интерфейса: проект и сведения об истории.
#[derive(Debug, Serialize)]
pub struct View {
    #[serde(flatten)]
    pub project: Project,
    pub history: HistoryInfo,
    pub file: FileInfo,
}

impl Default for Session {
    fn default() -> Self {
        Self::new()
    }
}

impl Session {
    pub fn new() -> Self {
        let project = Project::new();
        let saved = fingerprint(&project);
        Self { project, history: History::new(), path: None, saved }
    }

    pub fn is_dirty(&self) -> bool {
        fingerprint(&self.project) != self.saved
    }

    pub fn view(&self) -> View {
        View {
            project: self.project.clone(),
            history: HistoryInfo {
                can_undo: self.history.can_undo(),
                can_redo: self.history.can_redo(),
                undo_label: self.history.undo_label().map(String::from),
                redo_label: self.history.redo_label().map(String::from),
            },
            file: FileInfo { path: self.path.as_ref().map(|p| p.to_string_lossy().into_owned()), dirty: self.is_dirty() },
        }
    }

    /// Изменение монтажа с записью в историю; при ошибке состояние не меняется.
    pub fn edit(&mut self, label: &str, f: impl FnOnce(&mut Project) -> Result<(), String>) -> Result<View, String> {
        let before = self.project.timeline.clone();
        match f(&mut self.project) {
            Ok(()) => {
                if self.project.timeline != before {
                    self.history.record(label, before);
                }
                Ok(self.view())
            }
            Err(e) => {
                self.project.timeline = before;
                Err(e)
            }
        }
    }

    /// Изменение вне монтажа (коллекции, параметры) — без истории.
    pub fn plain(&mut self, f: impl FnOnce(&mut Project) -> Result<(), String>) -> Result<View, String> {
        f(&mut self.project)?;
        Ok(self.view())
    }

    pub fn new_project(&mut self) -> View {
        self.project = Project::new();
        self.history.clear();
        self.path = None;
        self.saved = fingerprint(&self.project);
        self.view()
    }

    /// Открывает проект из файла; при ошибке текущий проект не меняется.
    pub fn open(&mut self, path: &Path) -> Result<View, String> {
        let project = file::load_project(path)?;
        self.project = project;
        self.history.clear();
        self.path = Some(path.to_path_buf());
        self.saved = fingerprint(&self.project);
        Ok(self.view())
    }

    /// Сохраняет в `path` (или в текущий файл, если `None`). Имя проекта берётся из имени файла.
    pub fn save(&mut self, path: Option<&Path>) -> Result<View, String> {
        let target = match path {
            Some(p) => file::with_ext(p),
            None => self.path.clone().ok_or("Не указан файл проекта.")?,
        };
        let old_name = std::mem::replace(&mut self.project.name, file::name_from_path(&target));
        if let Err(e) = file::save_project(&self.project, &target) {
            self.project.name = old_name;
            return Err(e);
        }
        self.path = Some(target);
        self.saved = fingerprint(&self.project);
        Ok(self.view())
    }

    /// Текст для файла автосохранения (пути абсолютные, чтобы восстановление не зависело от места файла).
    pub fn recovery_text(&self) -> Result<String, String> {
        file::serialize(&self.project, None)
    }

    /// Восстановление из автосохранения: проект считается изменённым, пока его не сохранят.
    pub fn restore(&mut self, project: Project, path: Option<PathBuf>) -> View {
        self.project = project;
        self.history.clear();
        self.path = path;
        self.saved = fingerprint(&self.project) ^ 1;
        self.view()
    }

    /// Материалы, файлов которых нет на диске.
    pub fn missing(&self) -> Vec<u64> {
        file::missing_media(&self.project)
    }

    /// Указывает новый путь к потерянному файлу.
    pub fn media_set_path(&mut self, id: u64, path: &str) -> Result<View, String> {
        if !Path::new(path).is_file() {
            return Err("Файл не найден.".into());
        }
        self.plain(|p| {
            let m = p.media.iter_mut().find(|m| m.id == id).ok_or("Материал не найден.")?;
            m.path = path.to_string();
            Ok(())
        })
    }

    /// Ищет потерянные файлы по именам в папке; возвращает View и число найденных.
    pub fn relink_in_folder(&mut self, dir: &Path) -> (View, usize) {
        let lost: Vec<(u64, String)> = self.project.media.iter().filter(|m| !Path::new(&m.path).is_file()).map(|m| (m.id, base_name(&m.path))).collect();
        let found = file::find_by_names(dir, &lost.iter().map(|(_, n)| n.clone()).collect::<Vec<_>>());
        let mut count = 0;
        for (id, name) in &lost {
            if let Some(p) = found.get(&name.to_lowercase()) {
                if let Some(m) = self.project.media.iter_mut().find(|m| m.id == *id) {
                    m.path = p.to_string_lossy().into_owned();
                    count += 1;
                }
            }
        }
        (self.view(), count)
    }

    pub fn set_video(&mut self, width: u32, height: u32, fps: f64) -> Result<View, String> {
        if !(16..=7680).contains(&width) || !(16..=7680).contains(&height) || !(1.0..=120.0).contains(&fps) {
            return Err("Недопустимые параметры видео.".into());
        }
        self.plain(|p| {
            p.video.width = width;
            p.video.height = height;
            p.video.fps = fps;
            Ok(())
        })
    }

    pub fn collection_add(&mut self, parent: u64, name: &str) -> Result<View, String> {
        self.plain(|p| p.add_collection(parent, name).map(|_| ()))
    }
    pub fn collection_rename(&mut self, id: u64, name: &str) -> Result<View, String> {
        self.plain(|p| p.rename_collection(id, name))
    }
    pub fn collection_delete(&mut self, id: u64) -> Result<View, String> {
        self.plain(|p| p.delete_collection(id))
    }
    pub fn media_move(&mut self, ids: &[u64], target: u64) -> Result<View, String> {
        self.plain(|p| p.move_media(ids, target))
    }
    /// Удаляет материалы из проекта вместе с их клипами; если клипы были, история очищается.
    pub fn media_remove(&mut self, ids: &[u64]) -> View {
        if self.project.remove_media(ids) > 0 {
            self.history.clear();
        }
        self.view()
    }

    pub fn clips_add(&mut self, media_ids: &[u64], track: &str, index: Option<usize>, start: Option<f64>) -> Result<View, String> {
        let track = Track::parse(track)?;
        self.edit("Добавление клипов", |p| p.add_clips(media_ids, track, index, start).map(|_| ()))
    }
    pub fn clips_move_video(&mut self, ids: &[u64], slot: usize) -> Result<View, String> {
        self.edit("Перемещение клипов", |p| p.move_video(ids, slot))
    }
    pub fn clip_place_audio(&mut self, id: u64, track: &str, start: f64) -> Result<View, String> {
        let track = Track::parse(track)?;
        self.edit("Перемещение звукового клипа", |p| p.place_audio(id, track, start))
    }
    pub fn clip_trim(&mut self, id: u64, in_point: f64, out_point: f64) -> Result<View, String> {
        self.edit("Обрезка клипа", |p| p.set_trim(id, in_point, out_point))
    }
    pub fn clip_split(&mut self, id: u64, at: f64) -> Result<View, String> {
        self.edit("Разделение клипа", |p| p.split_clip(id, at).map(|_| ()))
    }
    pub fn clips_delete(&mut self, ids: &[u64]) -> Result<View, String> {
        self.edit("Удаление клипов", |p| p.delete_clips(ids))
    }
    pub fn clips_paste(&mut self, ids: &[u64], index: Option<usize>, start: Option<f64>) -> Result<View, String> {
        self.edit("Вставка клипов", |p| p.paste_clips(ids, index, start).map(|_| ()))
    }

    pub fn clips_effects(&mut self, ids: &[u64], effects: Vec<Effect>) -> Result<View, String> {
        self.edit("Эффекты клипов", |p| p.set_effects(ids, effects))
    }
    pub fn transitions_set(&mut self, ids: &[u64], kind: Option<&str>, duration: f64) -> Result<View, String> {
        self.edit("Переход между клипами", |p| p.set_transitions(ids, kind, duration))
    }

    pub fn clips_audio(&mut self, ids: &[u64], volume: f64, muted: bool, fade_in: f64, fade_out: f64) -> Result<View, String> {
        self.edit("Звук клипов", |p| p.set_audio(ids, volume, muted, fade_in, fade_out))
    }
    pub fn title_add(&mut self, placement: &str, ref_id: Option<u64>, at: Option<f64>, duration: f64, title: Title) -> Result<View, String> {
        self.edit("Добавление титров", |p| p.add_title(placement, ref_id, at, duration, title).map(|_| ()))
    }
    pub fn title_update(&mut self, id: u64, title: Title, duration: f64) -> Result<View, String> {
        self.edit("Изменение титров", |p| p.update_title(id, title, duration))
    }

    pub fn undo(&mut self) -> Result<View, String> {
        self.history.undo(&mut self.project.timeline).ok_or("Нечего отменять.")?;
        Ok(self.view())
    }
    pub fn redo(&mut self) -> Result<View, String> {
        self.history.redo(&mut self.project.timeline).ok_or("Нечего повторять.")?;
        Ok(self.view())
    }
}

/// Имя файла из пути в любой записи (с `\\` или `/`).
fn base_name(path: &str) -> String {
    path.rsplit(['\\', '/']).next().unwrap_or(path).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::media::{MediaItem, MediaKind};

    #[test]
    fn history_through_session() {
        let mut s = Session::new();
        let item = MediaItem { id: 0, path: "v".into(), name: "v".into(), kind: MediaKind::Video, collection_id: 0, size: 1, duration: Some(10.0),
            width: None, height: None, fps: None, video_codec: None, audio_tracks: vec![], thumb: None };
        let root = s.project.root_id();
        let m = s.project.add_media(item, root).unwrap();
        let v = s.clips_add(&[m], "video", None, None).unwrap();
        assert!(v.history.can_undo && !v.history.can_redo);
        let id = s.project.timeline.clips[0].id;
        s.clip_split(id, 4.0).unwrap();
        assert!(s.clip_split(id, 99.0).is_err(), "ошибка не портит состояние и историю");
        assert_eq!(s.project.timeline.clips.len(), 2);
        assert_eq!(s.view().history.undo_label.as_deref(), Some("Разделение клипа"));
        s.undo().unwrap();
        assert_eq!(s.project.timeline.clips.len(), 1);
        s.redo().unwrap();
        assert_eq!(s.project.timeline.clips.len(), 2);
        s.clip_trim(id, 1.0, 3.0).unwrap();
        s.undo().unwrap();
        s.undo().unwrap();
        s.undo().unwrap();
        assert!(s.project.timeline.clips.is_empty() && s.undo().is_err());
        s.redo().unwrap();
        s.media_remove(&[m]);
        assert!(!s.view().history.can_undo && s.project.timeline.clips.is_empty());
        let j = serde_json::to_value(s.view()).unwrap();
        assert!(j["file"]["dirty"].is_boolean() && j["file"]["path"].is_null());
        assert!(j["history"]["canUndo"].is_boolean() && j["timeline"]["clips"].is_array() && j["formatVersion"].is_number());
    }

    #[test]
    fn dirty_save_open_and_relink() {
        let dir = std::env::temp_dir().join(format!("mm2-sess-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("moved")).unwrap();
        let mut s = Session::new();
        assert!(!s.view().file.dirty);
        assert!(s.save(None).is_err(), "без файла «Сохранить» невозможно");
        s.collection_add(1, "Папка").unwrap();
        assert!(s.view().file.dirty);
        let file = dir.join("Фильм");
        let v = s.save(Some(file.as_path())).unwrap();
        assert!(!v.file.dirty && v.project.name == "Фильм" && v.file.path.as_deref().unwrap().ends_with("Фильм.mm2"));
        s.collection_add(1, "Ещё").unwrap();
        assert!(s.view().file.dirty);
        s.save(None).unwrap();
        assert!(!s.is_dirty());
        // миниатюры не считаются изменением
        let item = crate::media::MediaItem { id: 0, path: dir.join("a.mp4").to_string_lossy().into_owned(), name: "a.mp4".into(), kind: crate::media::MediaKind::Video, collection_id: 0, size: 1,
            duration: Some(5.0), width: None, height: None, fps: None, video_codec: None, audio_tracks: vec![], thumb: None };
        let root = s.project.root_id();
        let m = s.project.add_media(item, root).unwrap();
        s.save(None).unwrap();
        s.project.set_thumb(m, "t.jpg".into());
        assert!(!s.is_dirty());
        // открытие и потерянные файлы
        let mut s2 = Session::new();
        let v = s2.open(&dir.join("Фильм.mm2")).unwrap();
        assert!(!v.file.dirty && s2.project.collections.len() == 3);
        assert_eq!(s2.missing(), vec![m]);
        std::fs::write(dir.join("moved").join("A.MP4"), b"x").unwrap();
        let (v, n) = s2.relink_in_folder(&dir);
        assert_eq!(n, 1);
        assert!(s2.missing().is_empty() && v.file.dirty);
        assert!(s2.media_set_path(m, "Z:/nope.mp4").is_err());
        // повреждённый файл не ломает открытый проект
        std::fs::write(dir.join("bad.mm2"), "{").unwrap();
        assert!(s2.open(&dir.join("bad.mm2")).is_err() && s2.project.collections.len() == 3);
        // восстановление считается изменением
        let v = s2.restore(Project::new(), None);
        assert!(v.file.dirty);
        let _ = std::fs::remove_dir_all(dir);
    }
}
