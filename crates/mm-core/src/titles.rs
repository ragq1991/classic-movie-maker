//! Титры: текст с оформлением и анимацией. Титры — обычные клипы без материала (`media_id` = 0):
//! на видеодорожке это титровая заставка (занимает время фильма), на дорожке титров — надпись поверх видео.
use serde::{Deserialize, Serialize};

pub const MAX_TEXT: usize = 2000;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Title {
    pub text: String,
    pub font: String,
    /// Размер шрифта в процентах высоты кадра.
    pub size: f64,
    /// Цвета в виде `#rrggbb`.
    pub color: String,
    pub bold: bool,
    pub italic: bool,
    /// left | center | right
    pub align: String,
    /// top | middle | bottom
    pub v_pos: String,
    pub bg_color: String,
    /// Непрозрачность фона 0..1.
    pub bg_opacity: f64,
    /// none | fade | slideup | slidedown | slideleft | slideright | zoom | typewriter (только появление)
    pub anim_in: String,
    /// none | fade | slideup | slidedown | slideleft | slideright | zoom
    pub anim_out: String,
    /// Длительность анимации, с.
    pub anim_dur: f64,
    /// Прокрутка снизу вверх на всю длительность (финальные титры).
    pub scroll: bool,
}

const ALIGN: &[&str] = &["left", "center", "right"];
const VPOS: &[&str] = &["top", "middle", "bottom"];
const ANIM_IN: &[&str] = &["none", "fade", "slideup", "slidedown", "slideleft", "slideright", "zoom", "typewriter"];
const ANIM_OUT: &[&str] = &["none", "fade", "slideup", "slidedown", "slideleft", "slideright", "zoom"];

fn is_color(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s[1..].chars().all(|c| c.is_ascii_hexdigit())
}

fn pick(list: &[&str], v: &str, what: &str) -> Result<(), String> {
    if list.contains(&v) { Ok(()) } else { Err(format!("Недопустимое значение: {what}.")) }
}

/// Проверяет титры и приводит числа к допустимым диапазонам.
pub fn clean_title(mut t: Title) -> Result<Title, String> {
    if t.text.trim().is_empty() {
        return Err("Введите текст титров.".into());
    }
    if t.text.chars().count() > MAX_TEXT {
        return Err(format!("Текст титров длиннее {MAX_TEXT} символов."));
    }
    let font = t.font.trim();
    if font.is_empty() || font.chars().count() > 60 || font.chars().any(|c| c.is_control() || c == '"' || c == '\\') {
        return Err("Недопустимое название шрифта.".into());
    }
    t.font = font.to_string();
    if !is_color(&t.color) || !is_color(&t.bg_color) {
        return Err("Цвет должен быть в формате #rrggbb.".into());
    }
    pick(ALIGN, &t.align, "выравнивание")?;
    pick(VPOS, &t.v_pos, "положение")?;
    pick(ANIM_IN, &t.anim_in, "анимация появления")?;
    pick(ANIM_OUT, &t.anim_out, "анимация исчезновения")?;
    if ![t.size, t.bg_opacity, t.anim_dur].iter().all(|v| v.is_finite()) {
        return Err("Некорректное числовое значение.".into());
    }
    t.size = t.size.clamp(2.0, 40.0);
    t.bg_opacity = t.bg_opacity.clamp(0.0, 1.0);
    t.anim_dur = t.anim_dur.clamp(0.1, 3.0);
    Ok(t)
}
