use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;

pub const VIDEO_EXT: &[&str] = &["mp4", "mkv", "avi", "mov", "wmv", "mpg", "mpeg", "webm", "m4v", "flv"];
pub const IMAGE_EXT: &[&str] = &["jpg", "jpeg", "png", "bmp", "gif", "tif", "tiff", "webp"];
pub const AUDIO_EXT: &[&str] = &["mp3", "wav", "aac", "flac", "ogg", "wma", "m4a"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MediaKind {
    Video,
    Image,
    Audio,
}

pub fn kind_from_path(path: &Path) -> Option<MediaKind> {
    let ext = path.extension()?.to_str()?.to_lowercase();
    let has = |l: &[&str]| l.contains(&ext.as_str());
    if has(VIDEO_EXT) {
        Some(MediaKind::Video)
    } else if has(IMAGE_EXT) {
        Some(MediaKind::Image)
    } else if has(AUDIO_EXT) {
        Some(MediaKind::Audio)
    } else {
        None
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioTrack {
    pub codec: String,
    pub channels: u32,
    pub sample_rate: u32,
    pub language: Option<String>,
}

/// Исходный медиафайл. Сам файл проект не копирует и не изменяет.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaItem {
    pub id: u64,
    pub path: String,
    pub name: String,
    pub kind: MediaKind,
    pub collection_id: u64,
    pub size: u64,
    pub duration: Option<f64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub fps: Option<f64>,
    pub video_codec: Option<String>,
    pub audio_tracks: Vec<AudioTrack>,
    #[serde(default)]
    pub thumb: Option<String>,
}

#[derive(Debug, Default, Clone, PartialEq)]
pub struct ProbeInfo {
    pub duration: Option<f64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub fps: Option<f64>,
    pub video_codec: Option<String>,
    pub audio_tracks: Vec<AudioTrack>,
}

fn parse_rate(s: &str) -> Option<f64> {
    let (a, b) = s.split_once('/')?;
    let (a, b): (f64, f64) = (a.parse().ok()?, b.parse().ok()?);
    (b > 0.0 && a > 0.0).then(|| a / b)
}

fn num(v: &Value) -> Option<f64> {
    v.as_f64().or_else(|| v.as_str()?.parse().ok()).filter(|d| d.is_finite() && *d > 0.0)
}

/// Разбирает вывод `ffprobe -print_format json -show_format -show_streams`.
pub fn parse_probe(json: &str, kind: MediaKind) -> Result<ProbeInfo, String> {
    let v: Value = serde_json::from_str(json).map_err(|e| format!("Не удалось разобрать ответ ffprobe: {e}"))?;
    let mut info = ProbeInfo::default();
    let mut stream_dur = None;
    for s in v["streams"].as_array().map(Vec::as_slice).unwrap_or(&[]) {
        let attached = s["disposition"]["attached_pic"].as_i64() == Some(1);
        match s["codec_type"].as_str().unwrap_or("") {
            "video" if kind != MediaKind::Audio && !attached && info.width.is_none() => {
                info.width = s["width"].as_u64().map(|x| x as u32);
                info.height = s["height"].as_u64().map(|x| x as u32);
                info.video_codec = s["codec_name"].as_str().map(String::from);
                if kind == MediaKind::Video {
                    info.fps = s["avg_frame_rate"].as_str().and_then(parse_rate).or_else(|| s["r_frame_rate"].as_str().and_then(parse_rate));
                }
                stream_dur = num(&s["duration"]);
            }
            "audio" if kind != MediaKind::Image => info.audio_tracks.push(AudioTrack {
                codec: s["codec_name"].as_str().unwrap_or("?").into(),
                channels: s["channels"].as_u64().unwrap_or(0) as u32,
                sample_rate: s["sample_rate"].as_str().and_then(|x| x.parse().ok()).unwrap_or(0),
                language: s["tags"]["language"].as_str().filter(|l| *l != "und").map(String::from),
            }),
            _ => {}
        }
        if kind == MediaKind::Audio && stream_dur.is_none() {
            stream_dur = num(&s["duration"]);
        }
    }
    if kind != MediaKind::Image {
        info.duration = num(&v["format"]["duration"]).or(stream_dur);
    }
    match kind {
        MediaKind::Video | MediaKind::Image if info.width.is_none() => Err("В файле нет видеоданных.".into()),
        MediaKind::Video if info.duration.is_none() => Err("Не удалось определить длительность видео.".into()),
        MediaKind::Audio if info.audio_tracks.is_empty() => Err("В файле нет звука.".into()),
        MediaKind::Audio if info.duration.is_none() => Err("Не удалось определить длительность звука.".into()),
        _ => Ok(info),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kinds() {
        assert_eq!(kind_from_path(Path::new("a/B.MP4")), Some(MediaKind::Video));
        assert_eq!(kind_from_path(Path::new("x.webp")), Some(MediaKind::Image));
        assert_eq!(kind_from_path(Path::new("x.flac")), Some(MediaKind::Audio));
        assert_eq!(kind_from_path(Path::new("x.txt")), None);
        assert_eq!(kind_from_path(Path::new("noext")), None);
    }

    #[test]
    fn video_probe() {
        let j = r#"{"streams":[{"codec_type":"video","codec_name":"h264","width":1920,"height":1080,"avg_frame_rate":"30000/1001"},
          {"codec_type":"audio","codec_name":"aac","channels":2,"sample_rate":"48000","tags":{"language":"rus"}}],
          "format":{"duration":"12.5"}}"#;
        let i = parse_probe(j, MediaKind::Video).unwrap();
        assert_eq!((i.width, i.height), (Some(1920), Some(1080)));
        assert!((i.fps.unwrap() - 29.97).abs() < 0.01);
        assert_eq!(i.duration, Some(12.5));
        assert_eq!(i.audio_tracks[0].language.as_deref(), Some("rus"));
    }

    #[test]
    fn audio_ignores_cover_and_image_has_no_duration() {
        let a = r#"{"streams":[{"codec_type":"audio","codec_name":"mp3","channels":2,"sample_rate":"44100"},
          {"codec_type":"video","codec_name":"mjpeg","width":500,"height":500,"disposition":{"attached_pic":1}}],"format":{"duration":"200.1"}}"#;
        let i = parse_probe(a, MediaKind::Audio).unwrap();
        assert!(i.width.is_none() && i.duration == Some(200.1));
        let img = r#"{"streams":[{"codec_type":"video","codec_name":"png","width":10,"height":20,"avg_frame_rate":"0/0"}],"format":{"duration":"0.04"}}"#;
        let i = parse_probe(img, MediaKind::Image).unwrap();
        assert!(i.duration.is_none() && i.fps.is_none());
        assert!(parse_probe(a, MediaKind::Video).is_err());
        assert!(parse_probe("{", MediaKind::Video).is_err());
    }
}
