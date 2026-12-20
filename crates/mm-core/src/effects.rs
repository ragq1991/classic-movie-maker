//! Видеоэффекты клипа и переходы между клипами. Здесь только данные и проверка;
//! к изображению они применяются при предпросмотре (ui/fx.js) и при экспорте.
use serde::{Deserialize, Serialize};

pub const MIN_TRANSITION: f64 = 0.1;
pub const MAX_TRANSITION: f64 = 10.0;
pub const DEFAULT_TRANSITION: f64 = 1.0;

/// Эффект: `kind` из списка `EFFECTS`, `amount` — интенсивность (смысл зависит от эффекта).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Effect {
    pub kind: String,
    pub amount: f64,
}

/// Переход от предыдущего клипа видеодорожки к клипу, которому он принадлежит.
/// Клипы перекрываются на `duration` секунд.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Transition {
    pub kind: String,
    pub duration: f64,
}

/// (id, минимум, максимум). Те же id и диапазоны в ui/fx.js.
const EFFECTS: &[(&str, f64, f64)] = &[
    ("grayscale", 0.0, 100.0),
    ("sepia", 0.0, 100.0),
    ("blur", 0.0, 100.0),
    ("sharpen", 0.0, 100.0),
    ("brightness", -100.0, 100.0),
    ("contrast", -100.0, 100.0),
    ("saturation", -100.0, 100.0),
    ("hue", -180.0, 180.0),
    ("mirror", 1.0, 1.0),
    ("flip", 1.0, 1.0),
    ("rotate", 90.0, 270.0),
    ("darken", 0.0, 100.0),
    ("lighten", 0.0, 100.0),
    ("fadein", 0.2, 10.0),
    ("fadeout", 0.2, 10.0),
];

/// id переходов совпадают с именами фильтра xfade в FFmpeg.
pub const TRANSITIONS: &[&str] = &[
    "fade", "fadeblack", "fadewhite", "wiperight", "wipeleft", "wipedown", "wipeup", "circleopen", "circleclose",
    "horzopen", "horzclose", "vertopen", "vertclose", "diagtl", "slideleft", "slideright", "slideup", "slidedown",
];

/// Проверяет список эффектов (порядок значим, каждый эффект не более одного раза), приводит значения к диапазону.
pub fn clean_effects(list: Vec<Effect>) -> Result<Vec<Effect>, String> {
    let mut out: Vec<Effect> = Vec::new();
    for e in list {
        let &(_, lo, hi) = EFFECTS.iter().find(|s| s.0 == e.kind).ok_or("Неизвестный эффект.")?;
        if !e.amount.is_finite() {
            return Err("Некорректное значение эффекта.".into());
        }
        if out.iter().any(|o| o.kind == e.kind) {
            return Err("Каждый эффект можно применить только один раз.".into());
        }
        let mut amount = e.amount.clamp(lo, hi);
        if e.kind == "rotate" {
            amount = (amount / 90.0).round().clamp(1.0, 3.0) * 90.0;
        }
        out.push(Effect { kind: e.kind, amount });
    }
    Ok(out)
}

pub fn check_transition(kind: &str) -> Result<(), String> {
    if TRANSITIONS.contains(&kind) { Ok(()) } else { Err("Неизвестный переход.".into()) }
}
