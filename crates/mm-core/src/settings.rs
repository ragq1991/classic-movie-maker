use serde::{Deserialize, Serialize};
use std::{fs, io, path::Path};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ViewMode {
    Storyboard,
    Timeline,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LeftMode {
    Tasks,
    Collections,
}

/// Настройки интерфейса (расположение панелей и т.п.).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub left_width: u32,
    pub right_width: u32,
    pub bottom_height: u32,
    pub view_mode: ViewMode,
    pub left_mode: LeftMode,
    pub show_preview: bool,
    pub timeline_zoom: u32,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            left_width: 230,
            right_width: 360,
            bottom_height: 220,
            view_mode: ViewMode::Storyboard,
            left_mode: LeftMode::Tasks,
            show_preview: true,
            timeline_zoom: 20,
        }
    }
}

/// Читает настройки; при отсутствии или повреждении файла возвращает значения по умолчанию.
pub fn load(path: &Path) -> Settings {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn save(path: &Path, s: &Settings) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let json = serde_json::to_string_pretty(s).map_err(io::Error::other)?;
    // Запись через временный файл, чтобы не повредить настройки при сбое.
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, json)?;
    fs::rename(&tmp, path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_and_fallback() {
        let dir = std::env::temp_dir().join(format!("mm2-test-{}", std::process::id()));
        let path = dir.join("settings.json");
        assert_eq!(load(&path), Settings::default());
        let s = Settings { left_width: 300, view_mode: ViewMode::Timeline, ..Default::default() };
        save(&path, &s).unwrap();
        assert_eq!(load(&path), s);
        fs::write(&path, "{ broken").unwrap();
        assert_eq!(load(&path), Settings::default());
        fs::write(&path, r#"{"leftWidth":111}"#).unwrap();
        assert_eq!(load(&path).left_width, 111);
        let _ = fs::remove_dir_all(dir);
    }
}
