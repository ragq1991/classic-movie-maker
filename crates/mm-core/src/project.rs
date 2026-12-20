use crate::{media::MediaItem, timeline::Timeline};
use serde::{Deserialize, Serialize};

pub const FORMAT_VERSION: u32 = 1;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VideoSettings {
    pub width: u32,
    pub height: u32,
    pub fps: f64,
}

impl Default for VideoSettings {
    fn default() -> Self {
        Self { width: 1920, height: 1080, fps: 30.0 }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Collection {
    pub id: u64,
    pub name: String,
    /// `None` только у корневой коллекции.
    #[serde(default)]
    pub parent: Option<u64>,
}

/// Проект (.mm2). Формат пока содержит только каркас; поля добавляются по этапам.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub format_version: u32,
    pub name: String,
    pub video: VideoSettings,
    pub collections: Vec<Collection>,
    #[serde(default)]
    pub media: Vec<MediaItem>,
    #[serde(default)]
    pub timeline: Timeline,
    pub next_id: u64,
}

impl Project {
    pub fn new() -> Self {
        Self {
            format_version: FORMAT_VERSION,
            name: "Без имени".into(),
            video: VideoSettings::default(),
            collections: vec![Collection { id: 1, name: "Коллекции".into(), parent: None }],
            media: Vec::new(),
            timeline: Timeline::default(),
            next_id: 2,
        }
    }

    pub fn root_id(&self) -> u64 {
        self.collections.iter().find(|c| c.parent.is_none()).map_or(1, |c| c.id)
    }

    pub fn has_collection(&self, id: u64) -> bool {
        self.collections.iter().any(|c| c.id == id)
    }

    pub(crate) fn alloc_id(&mut self) -> u64 {
        let id = self.next_id;
        self.next_id += 1;
        id
    }

    fn checked_name(&self, parent: Option<u64>, name: &str, except: Option<u64>) -> Result<String, String> {
        let name = name.trim();
        if name.is_empty() {
            return Err("Введите имя коллекции.".into());
        }
        if name.chars().count() > 100 {
            return Err("Имя коллекции слишком длинное.".into());
        }
        let low = name.to_lowercase();
        let dup = self.collections.iter().any(|c| c.parent == parent && Some(c.id) != except && c.name.to_lowercase() == low);
        if dup { Err("Коллекция с таким именем уже существует.".into()) } else { Ok(name.to_string()) }
    }

    pub fn add_collection(&mut self, parent: u64, name: &str) -> Result<u64, String> {
        if !self.has_collection(parent) {
            return Err("Родительская коллекция не найдена.".into());
        }
        let name = self.checked_name(Some(parent), name, None)?;
        let id = self.alloc_id();
        self.collections.push(Collection { id, name, parent: Some(parent) });
        Ok(id)
    }

    pub fn rename_collection(&mut self, id: u64, name: &str) -> Result<(), String> {
        let parent = self.collections.iter().find(|c| c.id == id).ok_or("Коллекция не найдена.")?.parent;
        if parent.is_none() {
            return Err("Корневую коллекцию нельзя переименовать.".into());
        }
        let name = self.checked_name(parent, name, Some(id))?;
        if let Some(c) = self.collections.iter_mut().find(|c| c.id == id) {
            c.name = name;
        }
        Ok(())
    }

    /// Удаляет коллекцию; вложенные коллекции и материалы переходят к родителю.
    pub fn delete_collection(&mut self, id: u64) -> Result<(), String> {
        let parent = self.collections.iter().find(|c| c.id == id).ok_or("Коллекция не найдена.")?.parent;
        let parent = parent.ok_or("Корневую коллекцию нельзя удалить.")?;
        for c in self.collections.iter_mut().filter(|c| c.parent == Some(id)) {
            c.parent = Some(parent);
        }
        for m in self.media.iter_mut().filter(|m| m.collection_id == id) {
            m.collection_id = parent;
        }
        self.collections.retain(|c| c.id != id);
        Ok(())
    }

    pub fn has_path(&self, path: &str) -> bool {
        self.media.iter().any(|m| m.path == path)
    }

    pub fn add_media(&mut self, mut item: MediaItem, collection: u64) -> Result<u64, String> {
        if !self.has_collection(collection) {
            return Err("Коллекция не найдена.".into());
        }
        item.id = self.alloc_id();
        item.collection_id = collection;
        let id = item.id;
        self.media.push(item);
        Ok(id)
    }

    pub fn move_media(&mut self, ids: &[u64], target: u64) -> Result<(), String> {
        if !self.has_collection(target) {
            return Err("Коллекция не найдена.".into());
        }
        for m in self.media.iter_mut().filter(|m| ids.contains(&m.id)) {
            m.collection_id = target;
        }
        Ok(())
    }

    /// Убирает материалы из проекта; файлы на диске не затрагиваются.
    /// Вместе с материалами удаляет их клипы; возвращает число удалённых клипов.
    pub fn remove_media(&mut self, ids: &[u64]) -> usize {
        self.media.retain(|m| !ids.contains(&m.id));
        let before = self.timeline.clips.len();
        self.timeline.clips.retain(|c| !ids.contains(&c.media_id));
        self.relayout();
        before - self.timeline.clips.len()
    }

    pub fn set_thumb(&mut self, id: u64, thumb: String) {
        if let Some(m) = self.media.iter_mut().find(|m| m.id == id) {
            m.thumb = Some(thumb);
        }
    }

    pub fn to_json(&self) -> serde_json::Result<String> {
        serde_json::to_string_pretty(self)
    }

    pub fn from_json(s: &str) -> serde_json::Result<Self> {
        serde_json::from_str(s)
    }
}

impl Default for Project {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn json_roundtrip() {
        let p = Project::new();
        assert_eq!(Project::from_json(&p.to_json().unwrap()).unwrap(), p);
    }

    fn item(name: &str) -> MediaItem {
        MediaItem { id: 0, path: name.into(), name: name.into(), kind: crate::media::MediaKind::Video, collection_id: 0, size: 1,
            duration: Some(1.0), width: None, height: None, fps: None, video_codec: None, audio_tracks: vec![], thumb: None }
    }

    #[test]
    fn collections_and_media() {
        let mut p = Project::new();
        let root = p.root_id();
        let a = p.add_collection(root, "Отпуск").unwrap();
        assert!(p.add_collection(root, " отпуск ").is_err(), "дубликат имени");
        assert!(p.add_collection(root, "  ").is_err());
        let b = p.add_collection(a, "День 1").unwrap();
        let m = p.add_media(item("x.mp4"), b).unwrap();
        assert!(p.rename_collection(root, "Z").is_err());
        p.rename_collection(a, "Море").unwrap();
        p.delete_collection(a).unwrap();
        assert_eq!(p.collections.iter().find(|c| c.id == b).unwrap().parent, Some(root));
        p.move_media(&[m], root).unwrap();
        assert_eq!(p.media[0].collection_id, root);
        assert!(p.delete_collection(root).is_err());
        assert!(p.has_path("x.mp4"));
        p.remove_media(&[m]);
        assert!(p.media.is_empty());
    }
}
