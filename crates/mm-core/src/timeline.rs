use crate::{
    effects::{Effect, Transition},
    titles::Title,
};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Track {
    Video,
    Audio,
    Audio2,
    Titles,
}

impl Track {
    pub fn parse(s: &str) -> Result<Track, String> {
        match s {
            "video" => Ok(Track::Video),
            "audio" => Ok(Track::Audio),
            "audio2" => Ok(Track::Audio2),
            "titles" => Ok(Track::Titles),
            _ => Err("Неизвестная дорожка.".into()),
        }
    }
}

/// Клип — неразрушающая ссылка на фрагмент [in_point, out_point) исходного материала.
/// На видеодорожке клипы идут подряд без промежутков (`start` вычисляется),
/// на звуковых дорожках положение `start` свободное.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Clip {
    pub id: u64,
    pub media_id: u64,
    pub track: Track,
    pub start: f64,
    pub in_point: f64,
    pub out_point: f64,
    /// Видеоэффекты по порядку применения (только видеодорожка).
    #[serde(default)]
    pub effects: Vec<Effect>,
    /// Переход от предыдущего клипа видеодорожки; клипы перекрываются на его длительность.
    #[serde(default)]
    pub transition: Option<Transition>,
    /// Громкость звука клипа 0..1.
    #[serde(default = "default_volume")]
    pub volume: f64,
    #[serde(default)]
    pub muted: bool,
    /// Плавное нарастание и затухание звука, с.
    #[serde(default)]
    pub fade_in: f64,
    #[serde(default)]
    pub fade_out: f64,
    /// Титры (тогда `media_id` = 0, материала нет).
    #[serde(default)]
    pub title: Option<Title>,
}

fn default_volume() -> f64 {
    1.0
}

impl Clip {
    pub fn new(id: u64, media_id: u64, track: Track, in_point: f64, out_point: f64) -> Clip {
        Clip {
            id,
            media_id,
            track,
            start: 0.0,
            in_point,
            out_point,
            effects: Vec::new(),
            transition: None,
            volume: 1.0,
            muted: false,
            fade_in: 0.0,
            fade_out: 0.0,
            title: None,
        }
    }
    pub fn duration(&self) -> f64 {
        self.out_point - self.in_point
    }
    pub fn end(&self) -> f64 {
        self.start + self.duration()
    }
}

/// Всё, что относится к монтажу и подлежит отмене/повтору.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Timeline {
    pub clips: Vec<Clip>,
}
