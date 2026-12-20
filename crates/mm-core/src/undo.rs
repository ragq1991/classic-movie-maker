use crate::timeline::Timeline;

const LIMIT: usize = 200;

/// История действий текущей сессии. Хранит снимки монтажа (до изменения), поэтому
/// подходит для любой операции над `Timeline` — перемещения, обрезки, удаления, эффектов, титров.
#[derive(Default)]
pub struct History {
    undo: Vec<(String, Timeline)>,
    redo: Vec<(String, Timeline)>,
}

impl History {
    pub fn new() -> Self {
        Self::default()
    }

    /// Запоминает состояние «до» новой операции; повтор очищается.
    pub fn record(&mut self, label: &str, before: Timeline) {
        self.undo.push((label.to_string(), before));
        if self.undo.len() > LIMIT {
            self.undo.remove(0);
        }
        self.redo.clear();
    }

    pub fn undo(&mut self, current: &mut Timeline) -> Option<String> {
        let (label, prev) = self.undo.pop()?;
        let cur = std::mem::replace(current, prev);
        self.redo.push((label.clone(), cur));
        Some(label)
    }

    pub fn redo(&mut self, current: &mut Timeline) -> Option<String> {
        let (label, next) = self.redo.pop()?;
        let cur = std::mem::replace(current, next);
        self.undo.push((label.clone(), cur));
        Some(label)
    }

    pub fn can_undo(&self) -> bool {
        !self.undo.is_empty()
    }
    pub fn can_redo(&self) -> bool {
        !self.redo.is_empty()
    }
    pub fn undo_label(&self) -> Option<&str> {
        self.undo.last().map(|(l, _)| l.as_str())
    }
    pub fn redo_label(&self) -> Option<&str> {
        self.redo.last().map(|(l, _)| l.as_str())
    }
    pub fn clear(&mut self) {
        self.undo.clear();
        self.redo.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::timeline::{Clip, Track};

    fn tl(n: u64) -> Timeline {
        Timeline { clips: (0..n).map(|i| Clip::new(i, 1, Track::Video, 0.0, 1.0)).collect() }
    }

    #[test]
    fn undo_redo_cycle() {
        let mut h = History::new();
        let mut cur = tl(1);
        h.record("A", cur.clone());
        cur = tl(2);
        h.record("B", cur.clone());
        cur = tl(3);
        assert_eq!(h.undo_label(), Some("B"));
        assert_eq!(h.undo(&mut cur).as_deref(), Some("B"));
        assert_eq!(cur, tl(2));
        assert_eq!(h.redo_label(), Some("B"));
        assert_eq!(h.redo(&mut cur).as_deref(), Some("B"));
        assert_eq!(cur, tl(3));
        h.undo(&mut cur);
        h.undo(&mut cur);
        assert_eq!(cur, tl(1));
        assert!(!h.can_undo());
        h.record("C", cur.clone());
        assert!(!h.can_redo(), "новая операция очищает повтор");
        assert!(h.undo(&mut tl(0)).is_some() && h.undo(&mut tl(0)).is_none());
    }
}
