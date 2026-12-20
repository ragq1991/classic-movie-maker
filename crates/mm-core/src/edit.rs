//! Операции монтажа над проектом. Исходные файлы никогда не изменяются.
use crate::{
    effects::{check_transition, clean_effects, Effect, Transition, MAX_TRANSITION, MIN_TRANSITION},
    titles::{clean_title, Title},
    media::{MediaItem, MediaKind},
    project::Project,
    timeline::{Clip, Track},
};

pub const DEFAULT_IMAGE_SECS: f64 = 5.0;
pub const MAX_IMAGE_SECS: f64 = 3600.0;
pub const MIN_CLIP: f64 = 0.1;
pub const MAX_FADE: f64 = 30.0;
const EPS: f64 = 1e-6;

impl Project {
    pub fn media_by_id(&self, id: u64) -> Option<&MediaItem> {
        self.media.iter().find(|m| m.id == id)
    }

    pub fn clip_index(&self, id: u64) -> Result<usize, String> {
        self.timeline.clips.iter().position(|c| c.id == id).ok_or_else(|| "Клип не найден.".to_string())
    }

    pub fn timeline_duration(&self) -> f64 {
        self.timeline.clips.iter().map(Clip::end).fold(0.0, f64::max)
    }

    /// Пересчитывает начало клипов видеодорожки: идут подряд, а при переходе клип начинается раньше
    /// конца предыдущего на длительность перехода. Некорректные переходы (у первого клипа, длиннее
    /// половины более короткого из двух клипов) исправляются или удаляются.
    pub fn relayout(&mut self) {
        let mut end = 0.0;
        let mut prev_dur: Option<f64> = None;
        for c in self.timeline.clips.iter_mut().filter(|c| c.track == Track::Video) {
            let dur = c.duration();
            let mut overlap = 0.0;
            let mut keep = false;
            if let (Some(pd), Some(tr)) = (prev_dur, c.transition.as_mut()) {
                let max = 0.5 * pd.min(dur);
                if max + EPS >= MIN_TRANSITION {
                    tr.duration = tr.duration.max(MIN_TRANSITION).min(max);
                    overlap = tr.duration;
                    keep = true;
                }
            }
            if !keep {
                c.transition = None;
            }
            c.start = end - overlap;
            end = c.start + dur;
            prev_dur = Some(dur);
        }
    }

    /// Задаёт список эффектов выбранным видеоклипам (заменяет прежний).
    pub fn set_effects(&mut self, ids: &[u64], effects: Vec<Effect>) -> Result<(), String> {
        let list = clean_effects(effects)?;
        let mut n = 0;
        for c in self.timeline.clips.iter_mut().filter(|c| c.track == Track::Video && ids.contains(&c.id)) {
            c.effects = list.clone();
            n += 1;
        }
        if n == 0 {
            return Err("Выберите видеоклипы или изображения.".into());
        }
        Ok(())
    }

    /// Ставит (или снимает, если `kind` = None) переход перед выбранными клипами видеодорожки.
    pub fn set_transitions(&mut self, ids: &[u64], kind: Option<&str>, duration: f64) -> Result<(), String> {
        if let Some(k) = kind {
            check_transition(k)?;
        }
        if !duration.is_finite() {
            return Err("Некорректная продолжительность перехода.".into());
        }
        let d = duration.clamp(MIN_TRANSITION, MAX_TRANSITION);
        let first = self.timeline.clips.iter().find(|c| c.track == Track::Video).map(|c| c.id);
        let mut n = 0;
        for c in self.timeline.clips.iter_mut().filter(|c| c.track == Track::Video && ids.contains(&c.id) && Some(c.id) != first) {
            c.transition = kind.map(|k| Transition { kind: k.to_string(), duration: d });
            n += 1;
        }
        if n == 0 {
            return Err("Переход ставится перед клипом, у которого есть предыдущий клип.".into());
        }
        self.relayout();
        Ok(())
    }

    /// Громкость, выключение звука и плавные нарастание/затухание для выбранных клипов (кроме титров).
    pub fn set_audio(&mut self, ids: &[u64], volume: f64, muted: bool, fade_in: f64, fade_out: f64) -> Result<(), String> {
        if ![volume, fade_in, fade_out].iter().all(|v| v.is_finite()) {
            return Err("Некорректное числовое значение.".into());
        }
        let mut n = 0;
        for c in self.timeline.clips.iter_mut().filter(|c| ids.contains(&c.id) && c.title.is_none()) {
            c.volume = volume.clamp(0.0, 1.0);
            c.muted = muted;
            c.fade_in = fade_in.clamp(0.0, MAX_FADE);
            c.fade_out = fade_out.clamp(0.0, MAX_FADE);
            n += 1;
        }
        if n == 0 {
            return Err("Выберите клипы со звуком.".into());
        }
        Ok(())
    }

    /// Добавляет титры. `placement`: start | before | after | end — титровая заставка на видеодорожке
    /// (before/after — рядом с клипом `ref_id`); overlay — надпись поверх видео на дорожке титров со времени `at`.
    pub fn add_title(&mut self, placement: &str, ref_id: Option<u64>, at: Option<f64>, duration: f64, title: Title) -> Result<u64, String> {
        let title = clean_title(title)?;
        if !duration.is_finite() {
            return Err("Некорректная продолжительность.".into());
        }
        let dur = duration.clamp(MIN_CLIP, MAX_IMAGE_SECS);
        let id = self.alloc_id();
        let mut c = Clip::new(id, 0, Track::Video, 0.0, dur);
        c.title = Some(title);
        if placement == "overlay" {
            c.track = Track::Titles;
            c.start = self.free_start(Track::Titles, at.unwrap_or(0.0), dur, None);
            self.timeline.clips.push(c);
            return Ok(id);
        }
        let vids: Vec<u64> = self.timeline.clips.iter().filter(|c| c.track == Track::Video).map(|c| c.id).collect();
        let slot = match placement {
            "start" => 0,
            "end" => vids.len(),
            "before" | "after" => {
                let r = ref_id.ok_or("Выберите клип видеодорожки.")?;
                let pos = vids.iter().position(|&x| x == r).ok_or("Выберите клип видеодорожки.")?;
                if placement == "before" { pos } else { pos + 1 }
            }
            _ => return Err("Неизвестное размещение титров.".into()),
        };
        let at_pos = self.video_vec_pos(slot);
        self.timeline.clips.insert(at_pos, c);
        self.relayout();
        Ok(id)
    }

    /// Меняет текст и оформление титров и их продолжительность.
    pub fn update_title(&mut self, id: u64, title: Title, duration: f64) -> Result<(), String> {
        let title = clean_title(title)?;
        let i = self.clip_index(id)?;
        if self.timeline.clips[i].title.is_none() {
            return Err("Это не титры.".into());
        }
        self.timeline.clips[i].title = Some(title);
        self.set_trim(id, 0.0, duration)
    }

    fn video_count(&self) -> usize {
        self.timeline.clips.iter().filter(|c| c.track == Track::Video).count()
    }

    /// Позиция в общем векторе для вставки перед `slot`-м видеоклипом.
    fn video_vec_pos(&self, slot: usize) -> usize {
        let mut seen = 0;
        for (i, c) in self.timeline.clips.iter().enumerate() {
            if c.track == Track::Video {
                if seen == slot {
                    return i;
                }
                seen += 1;
            }
        }
        self.timeline.clips.len()
    }

    fn track_end(&self, track: Track) -> f64 {
        self.timeline.clips.iter().filter(|c| c.track == track).map(Clip::end).fold(0.0, f64::max)
    }

    /// Ближайшее к `desired` положение на звуковой дорожке без пересечений.
    fn free_start(&self, track: Track, desired: f64, len: f64, ignore: Option<u64>) -> f64 {
        let others: Vec<(f64, f64)> = self
            .timeline
            .clips
            .iter()
            .filter(|c| c.track == track && Some(c.id) != ignore)
            .map(|c| (c.start, c.end()))
            .collect();
        let fits = |s: f64| s >= -EPS && others.iter().all(|&(a, b)| s + len <= a + EPS || s >= b - EPS);
        let desired = desired.max(0.0);
        if fits(desired) {
            return desired;
        }
        let mut cands = vec![0.0];
        for &(a, b) in &others {
            cands.push(b);
            cands.push(a - len);
        }
        cands
            .into_iter()
            .filter(|&s| fits(s))
            .min_by(|x, y| (x - desired).abs().total_cmp(&(y - desired).abs()))
            .unwrap_or(desired)
            .max(0.0)
    }

    fn new_clip(&mut self, media_id: u64, track: Track) -> Result<Clip, String> {
        let m = self.media_by_id(media_id).ok_or("Материал не найден.")?;
        let ok = matches!(
            (track, m.kind),
            (Track::Video, MediaKind::Video | MediaKind::Image) | (Track::Audio | Track::Audio2, MediaKind::Audio)
        );
        if !ok {
            return Err("Видео и изображения добавляются на видеодорожку, звук — на звуковые дорожки.".into());
        }
        let out = if m.kind == MediaKind::Image { DEFAULT_IMAGE_SECS } else { m.duration.unwrap_or(0.0) };
        if out < MIN_CLIP {
            return Err(format!("Файл «{}» слишком короткий.", m.name));
        }
        let id = self.alloc_id();
        Ok(Clip::new(id, media_id, track, 0.0, out))
    }

    /// Добавляет клипы. Видео: в позицию `index` (по умолчанию в конец). Звук: с времени `start` (по умолчанию в конец дорожки).
    pub fn add_clips(&mut self, media_ids: &[u64], track: Track, index: Option<usize>, start: Option<f64>) -> Result<Vec<u64>, String> {
        let mut clips = Vec::new();
        for &m in media_ids {
            clips.push(self.new_clip(m, track)?);
        }
        if clips.is_empty() {
            return Err("Нечего добавлять.".into());
        }
        let ids: Vec<u64> = clips.iter().map(|c| c.id).collect();
        if track == Track::Video {
            let mut slot = index.unwrap_or(usize::MAX).min(self.video_count());
            for c in clips {
                let pos = self.video_vec_pos(slot);
                self.timeline.clips.insert(pos, c);
                slot += 1;
            }
            self.relayout();
        } else {
            let mut t = start.unwrap_or_else(|| self.track_end(track)).max(0.0);
            for mut c in clips {
                c.start = self.free_start(track, t, c.duration(), None);
                t = c.end();
                self.timeline.clips.push(c);
            }
        }
        Ok(ids)
    }

    /// Переставляет клипы видеодорожки перед позицией `slot` (в исходном порядке).
    pub fn move_video(&mut self, ids: &[u64], slot: usize) -> Result<(), String> {
        let vids: Vec<u64> = self.timeline.clips.iter().filter(|c| c.track == Track::Video).map(|c| c.id).collect();
        let moving: Vec<u64> = vids.iter().copied().filter(|i| ids.contains(i)).collect();
        if moving.is_empty() {
            return Err("Не выбраны клипы видеодорожки.".into());
        }
        let slot = slot.min(vids.len());
        let target = slot - vids[..slot].iter().filter(|i| moving.contains(i)).count();
        let mut taken = Vec::new();
        for id in &moving {
            let pos = self.clip_index(*id)?;
            taken.push(self.timeline.clips.remove(pos));
        }
        let mut pos = self.video_vec_pos(target);
        for c in taken {
            self.timeline.clips.insert(pos, c);
            pos += 1;
        }
        self.relayout();
        Ok(())
    }

    /// Перемещает звуковой клип (в том числе на другую звуковую дорожку).
    pub fn place_audio(&mut self, id: u64, track: Track, start: f64) -> Result<(), String> {
        let i = self.clip_index(id)?;
        if track == Track::Video || self.timeline.clips[i].track == Track::Video {
            return Err("Видеоклипы переставляются только по порядку.".into());
        }
        if (track == Track::Titles) != self.timeline.clips[i].title.is_some() {
            return Err("Титры размещаются только на дорожке титров, звук — на звуковых дорожках.".into());
        }
        if !start.is_finite() {
            return Err("Некорректное время.".into());
        }
        let len = self.timeline.clips[i].duration();
        let s = self.free_start(track, start, len, Some(id));
        let c = &mut self.timeline.clips[i];
        c.track = track;
        c.start = s;
        Ok(())
    }

    /// Обрезка: устанавливает точки начала и конца (значения приводятся к допустимым).
    pub fn set_trim(&mut self, id: u64, new_in: f64, new_out: f64) -> Result<(), String> {
        if !new_in.is_finite() || !new_out.is_finite() {
            return Err("Некорректное время.".into());
        }
        let i = self.clip_index(id)?;
        let c = self.timeline.clips[i].clone();
        let (image, max_out) = if c.title.is_some() {
            (true, MAX_IMAGE_SECS)
        } else {
            let m = self.media_by_id(c.media_id).ok_or("Материал не найден.")?;
            let image = m.kind == MediaKind::Image;
            (image, if image { MAX_IMAGE_SECS } else { m.duration.unwrap_or(0.0) })
        };
        let mut tout = new_out.min(max_out).max(MIN_CLIP);
        let mut tin = if image { 0.0 } else { new_in }.max(0.0).min(tout - MIN_CLIP).max(0.0);
        let mut start = c.start;
        if c.track != Track::Video {
            start = c.start + (tin - c.in_point);
            let others = || self.timeline.clips.iter().filter(|o| o.track == c.track && o.id != id);
            let prev_end = others().filter(|o| o.end() <= c.start + EPS).map(Clip::end).fold(0.0, f64::max);
            let next_start = others().filter(|o| o.start >= c.end() - EPS).map(|o| o.start).fold(f64::INFINITY, f64::min);
            if start < prev_end {
                tin += prev_end - start;
                start = prev_end;
            }
            tin = tin.min(tout - MIN_CLIP).max(0.0);
            if start + (tout - tin) > next_start {
                tout = (tin + (next_start - start)).max(tin + MIN_CLIP);
            }
        }
        let c = &mut self.timeline.clips[i];
        c.in_point = tin;
        c.out_point = tout;
        c.start = start;
        self.relayout();
        Ok(())
    }

    /// Разделяет клип в момент `at` (время на шкале). Возвращает id нового (правого) клипа.
    pub fn split_clip(&mut self, id: u64, at: f64) -> Result<u64, String> {
        let i = self.clip_index(id)?;
        let c = self.timeline.clips[i].clone();
        if !(at > c.start + MIN_CLIP && at < c.end() - MIN_CLIP) {
            return Err("Указатель должен находиться внутри клипа, не ближе 0,1 с от краёв.".into());
        }
        let image = c.title.is_some() || self.media_by_id(c.media_id).is_some_and(|m| m.kind == MediaKind::Image);
        let src = c.in_point + (at - c.start);
        let mut n = c.clone();
        n.id = self.alloc_id();
        n.start = at;
        n.transition = None;
        n.effects.retain(|e| e.kind != "fadein");
        n.fade_in = 0.0;
        if image {
            n.in_point = 0.0;
            n.out_point = c.out_point - src;
        } else {
            n.in_point = src;
        }
        self.timeline.clips[i].out_point = src;
        self.timeline.clips[i].effects.retain(|e| e.kind != "fadeout");
        self.timeline.clips[i].fade_out = 0.0;
        self.timeline.clips.insert(i + 1, n.clone());
        self.relayout();
        Ok(n.id)
    }

    /// Удаляет клипы с дорожек; видеодорожка смыкается.
    pub fn delete_clips(&mut self, ids: &[u64]) -> Result<(), String> {
        let before = self.timeline.clips.len();
        self.timeline.clips.retain(|c| !ids.contains(&c.id));
        if self.timeline.clips.len() == before {
            return Err("Клипы не найдены.".into());
        }
        self.relayout();
        Ok(())
    }

    /// Вставляет копии клипов. Видео — перед позицией `index`, звук — со времени `start`.
    pub fn paste_clips(&mut self, ids: &[u64], index: Option<usize>, start: Option<f64>) -> Result<Vec<u64>, String> {
        let src: Vec<Clip> = self.timeline.clips.iter().filter(|c| ids.contains(&c.id)).cloned().collect();
        if src.is_empty() {
            return Err("Нечего вставлять.".into());
        }
        let mut new_ids = Vec::new();
        let mut slot = index.unwrap_or(usize::MAX).min(self.video_count());
        for c in src.iter().filter(|c| c.track == Track::Video) {
            let mut n = c.clone();
            n.id = self.alloc_id();
            n.transition = None;
            let pos = self.video_vec_pos(slot);
            new_ids.push(n.id);
            self.timeline.clips.insert(pos, n);
            slot += 1;
        }
        let audio: Vec<&Clip> = src.iter().filter(|c| c.track != Track::Video).collect();
        if !audio.is_empty() {
            let base = audio.iter().map(|c| c.start).fold(f64::INFINITY, f64::min);
            let at = start.unwrap_or_else(|| audio.iter().map(|c| c.end()).fold(0.0, f64::max));
            for c in audio {
                let mut n = c.clone();
                n.id = self.alloc_id();
                n.start = self.free_start(c.track, at + (c.start - base), c.duration(), None);
                new_ids.push(n.id);
                self.timeline.clips.push(n);
            }
        }
        self.relayout();
        Ok(new_ids)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::media::{AudioTrack, MediaKind};

    fn media(p: &mut Project, name: &str, kind: MediaKind, dur: Option<f64>) -> u64 {
        let item = MediaItem {
            id: 0, path: name.into(), name: name.into(), kind, collection_id: 0, size: 1, duration: dur, width: None, height: None, fps: None,
            video_codec: None, thumb: None,
            audio_tracks: vec![AudioTrack { codec: "aac".into(), channels: 2, sample_rate: 48000, language: None }],
        };
        let root = p.root_id();
        p.add_media(item, root).unwrap()
    }

    fn setup() -> (Project, u64, u64, u64) {
        let mut p = Project::new();
        let v = media(&mut p, "v.mp4", MediaKind::Video, Some(10.0));
        let i = media(&mut p, "i.png", MediaKind::Image, None);
        let a = media(&mut p, "a.mp3", MediaKind::Audio, Some(30.0));
        (p, v, i, a)
    }

    fn order(p: &Project) -> Vec<(u64, f64, f64)> {
        p.timeline.clips.iter().filter(|c| c.track == Track::Video).map(|c| (c.media_id, c.start, c.duration())).collect()
    }

    #[test]
    fn add_and_layout() {
        let (mut p, v, i, a) = setup();
        p.add_clips(&[v, i, v], Track::Video, None, None).unwrap();
        assert_eq!(order(&p), vec![(v, 0.0, 10.0), (i, 10.0, 5.0), (v, 15.0, 10.0)]);
        p.add_clips(&[v], Track::Video, Some(1), None).unwrap();
        assert_eq!(p.timeline.clips.iter().filter(|c| c.track == Track::Video).nth(1).unwrap().media_id, v);
        assert!(p.add_clips(&[a], Track::Video, None, None).is_err());
        assert!(p.add_clips(&[v], Track::Audio, None, None).is_err());
        assert!(p.add_clips(&[999], Track::Video, None, None).is_err());
        assert_eq!(p.timeline_duration(), 35.0);
    }

    #[test]
    fn audio_never_overlaps() {
        let (mut p, _, _, a) = setup();
        let ids = p.add_clips(&[a, a], Track::Audio, None, Some(0.0)).unwrap();
        assert_eq!(p.timeline.clips[1].start, 30.0);
        p.place_audio(ids[1], Track::Audio, 10.0).unwrap(); // пересекается с первым — отодвигается
        assert!(p.timeline.clips[1].start == 30.0 || p.timeline.clips[1].end() <= 0.0 + 1e-9);
        p.place_audio(ids[1], Track::Audio2, 5.0).unwrap();
        assert_eq!((p.timeline.clips[1].track, p.timeline.clips[1].start), (Track::Audio2, 5.0));
        assert!(p.place_audio(ids[0], Track::Video, 0.0).is_err());
    }

    #[test]
    fn reorder_video() {
        let (mut p, v, i, _) = setup();
        let ids = p.add_clips(&[v, i, v], Track::Video, None, None).unwrap();
        p.move_video(&[ids[2]], 0).unwrap();
        assert_eq!(order(&p)[0], (v, 0.0, 10.0));
        let id_of = |p: &Project, k: usize| p.timeline.clips.iter().filter(|c| c.track == Track::Video).nth(k).unwrap().id;
        assert_eq!(id_of(&p, 0), ids[2]);
        p.move_video(&[ids[2]], 3).unwrap(); // в конец
        assert_eq!(id_of(&p, 2), ids[2]);
        p.move_video(&[ids[0], ids[1]], 3).unwrap();
        assert_eq!((id_of(&p, 0), id_of(&p, 1), id_of(&p, 2)), (ids[2], ids[0], ids[1]));
        p.move_video(&[ids[2]], 2).unwrap(); // перед 3-м, т.е. после 2-го: остаётся на месте среди оставшихся
        assert!(p.move_video(&[12345], 0).is_err());
    }

    #[test]
    fn trim_video_and_image() {
        let (mut p, v, i, _) = setup();
        let ids = p.add_clips(&[v, i], Track::Video, None, None).unwrap();
        p.set_trim(ids[0], 2.0, 7.0).unwrap();
        assert_eq!(order(&p), vec![(v, 0.0, 5.0), (i, 5.0, 5.0)]);
        p.set_trim(ids[0], -5.0, 99.0).unwrap(); // приводится к исходнику
        assert_eq!(order(&p)[0].2, 10.0);
        p.set_trim(ids[1], 3.0, 8.0).unwrap(); // у изображения начало всегда 0
        assert_eq!(p.timeline.clips[1].in_point, 0.0);
        assert_eq!(p.timeline.clips[1].out_point, 8.0);
        p.set_trim(ids[0], 5.0, 5.0).unwrap(); // не короче минимума
        assert!(order(&p)[0].2 >= MIN_CLIP - 1e-9);
        assert!(p.set_trim(ids[0], f64::NAN, 1.0).is_err());
    }

    #[test]
    fn trim_audio_respects_neighbours() {
        let (mut p, _, _, a) = setup();
        let ids = p.add_clips(&[a], Track::Audio, None, Some(10.0)).unwrap();
        p.add_clips(&[a], Track::Audio, None, Some(45.0)).unwrap();
        p.set_trim(ids[0], 5.0, 30.0).unwrap(); // левая обрезка сдвигает начало вправо
        let c = &p.timeline.clips[0];
        assert_eq!((c.start, c.in_point, c.out_point), (15.0, 5.0, 30.0));
        p.set_trim(ids[0], 0.0, 30.0).unwrap(); // расширение влево: 15 - 5 = 10 (а было 10)
        assert_eq!(p.timeline.clips[0].start, 10.0);
        let c = &p.timeline.clips[0];
        assert!(c.end() <= 45.0 + 1e-9, "правый сосед не затронут: {}", c.end());
    }

    #[test]
    fn split_and_delete() {
        let (mut p, v, i, _) = setup();
        let ids = p.add_clips(&[v, i], Track::Video, None, None).unwrap();
        let right = p.split_clip(ids[0], 4.0).unwrap();
        assert_eq!(order(&p), vec![(v, 0.0, 4.0), (v, 4.0, 6.0), (i, 10.0, 5.0)]);
        let r = p.timeline.clips.iter().find(|c| c.id == right).unwrap();
        assert_eq!((r.in_point, r.out_point), (4.0, 10.0));
        assert!(p.split_clip(ids[0], 0.05).is_err() && p.split_clip(ids[0], 99.0).is_err());
        p.split_clip(ids[1], 12.0).unwrap(); // изображение: 2 с и 3 с
        assert_eq!(order(&p)[2].2 + order(&p)[3].2, 5.0);
        assert_eq!(p.timeline.clips.iter().filter(|c| c.media_id == i).all(|c| c.in_point == 0.0), true);
        p.delete_clips(&[ids[0]]).unwrap();
        assert_eq!(order(&p)[0].1, 0.0, "дорожка смыкается");
        assert!(p.delete_clips(&[ids[0]]).is_err());
    }

    #[test]
    fn paste_copies() {
        let (mut p, v, _, a) = setup();
        let vi = p.add_clips(&[v], Track::Video, None, None).unwrap();
        let ai = p.add_clips(&[a], Track::Audio, None, Some(2.0)).unwrap();
        let n = p.paste_clips(&[vi[0], ai[0]], Some(1), Some(40.0)).unwrap();
        assert_eq!(n.len(), 2);
        assert_eq!(order(&p).len(), 2);
        let copy = p.timeline.clips.iter().find(|c| c.id == n[1]).unwrap();
        assert_eq!(copy.start, 40.0);
        assert!(p.paste_clips(&[999], None, None).is_err());
    }

    #[test]
    fn transitions_overlap_and_clamp() {
        let (mut p, v, i, _) = setup();
        let ids = p.add_clips(&[v, i, v], Track::Video, None, None).unwrap(); // 10, 5, 10 с
        assert!(p.set_transitions(&[ids[0]], Some("fade"), 1.0).is_err(), "перед первым клипом перехода нет");
        assert!(p.set_transitions(&[ids[1]], Some("nope"), 1.0).is_err());
        p.set_transitions(&[ids[1]], Some("fade"), 1.0).unwrap();
        assert_eq!(order(&p), vec![(v, 0.0, 10.0), (i, 9.0, 5.0), (v, 14.0, 10.0)]);
        p.set_transitions(&[ids[2]], Some("circleopen"), 9.0).unwrap(); // не больше половины более короткого клипа
        assert_eq!(p.timeline.clips[2].transition.as_ref().unwrap().duration, 2.5);
        assert_eq!(order(&p)[2].1, 11.5);
        assert_eq!(p.timeline_duration(), 21.5);
        p.set_transitions(&[ids[1]], None, 1.0).unwrap();
        assert!(p.timeline.clips[1].transition.is_none());
        assert_eq!(order(&p)[1].1, 10.0);
        p.delete_clips(&[ids[1]]).unwrap(); // после удаления первого клипа переход у нового первого исчезает
        p.delete_clips(&[ids[0]]).unwrap();
        assert!(p.timeline.clips[0].transition.is_none());
        assert_eq!(order(&p)[0].1, 0.0);
    }

    #[test]
    fn transition_survives_trim_and_split() {
        let (mut p, v, _, _) = setup();
        let ids = p.add_clips(&[v, v], Track::Video, None, None).unwrap();
        p.set_transitions(&[ids[1]], Some("fade"), 4.0).unwrap();
        assert_eq!(p.timeline.clips[1].transition.as_ref().unwrap().duration, 4.0);
        p.set_trim(ids[0], 0.0, 4.0).unwrap(); // первый клип стал 4 с: переход ограничен 2 с
        assert_eq!(p.timeline.clips[1].transition.as_ref().unwrap().duration, 2.0);
        assert_eq!(order(&p)[1].1, 2.0);
        let right = p.split_clip(ids[1], 6.0).unwrap();
        let r = p.timeline.clips.iter().find(|c| c.id == right).unwrap();
        assert!(r.transition.is_none(), "правая часть без перехода");
        assert!(p.timeline.clips[1].transition.is_some());
    }

    #[test]
    fn effects_validation_and_split() {
        let (mut p, v, _, a) = setup();
        let ids = p.add_clips(&[v], Track::Video, None, None).unwrap();
        let aid = p.add_clips(&[a], Track::Audio, None, Some(0.0)).unwrap();
        let fx = |k: &str, x: f64| Effect { kind: k.into(), amount: x };
        p.set_effects(&ids, vec![fx("sepia", 150.0), fx("rotate", 100.0)]).unwrap();
        assert_eq!(p.timeline.clips[0].effects[0].amount, 100.0);
        assert_eq!(p.timeline.clips[0].effects[1].amount, 90.0);
        assert!(p.set_effects(&ids, vec![fx("nope", 1.0)]).is_err());
        assert!(p.set_effects(&ids, vec![fx("blur", 1.0), fx("blur", 2.0)]).is_err());
        assert!(p.set_effects(&ids, vec![fx("blur", f64::NAN)]).is_err());
        assert!(p.set_effects(&aid, vec![fx("blur", 1.0)]).is_err(), "звуковым клипам видеоэффекты не нужны");
        p.set_effects(&ids, vec![fx("fadein", 1.0), fx("fadeout", 2.0), fx("sepia", 50.0)]).unwrap();
        let right = p.split_clip(ids[0], 4.0).unwrap();
        let l = &p.timeline.clips[0];
        let r = p.timeline.clips.iter().find(|c| c.id == right).unwrap();
        assert!(l.effects.iter().any(|e| e.kind == "fadein") && l.effects.iter().all(|e| e.kind != "fadeout"));
        assert!(r.effects.iter().any(|e| e.kind == "fadeout") && r.effects.iter().all(|e| e.kind != "fadein"));
        assert!(l.effects.iter().any(|e| e.kind == "sepia") && r.effects.iter().any(|e| e.kind == "sepia"));
    }

    fn sample_title(text: &str) -> Title {
        Title {
            text: text.into(),
            font: "Arial".into(),
            size: 10.0,
            color: "#ffffff".into(),
            bold: true,
            italic: false,
            align: "center".into(),
            v_pos: "middle".into(),
            bg_color: "#000000".into(),
            bg_opacity: 1.0,
            anim_in: "fade".into(),
            anim_out: "fade".into(),
            anim_dur: 0.5,
            scroll: false,
        }
    }

    #[test]
    fn audio_props_clamp_and_split() {
        let (mut p, v, i, a) = setup();
        let vid = p.add_clips(&[v], Track::Video, None, None).unwrap();
        let img = p.add_clips(&[i], Track::Video, None, None).unwrap();
        let aud = p.add_clips(&[a], Track::Audio, None, Some(0.0)).unwrap();
        p.set_audio(&[vid[0], aud[0]], 1.7, true, 2.0, 100.0).unwrap();
        let c = &p.timeline.clips[0];
        assert_eq!((c.volume, c.muted, c.fade_in, c.fade_out), (1.0, true, 2.0, MAX_FADE));
        assert!(p.set_audio(&aud, f64::NAN, false, 0.0, 0.0).is_err());
        assert!(p.set_audio(&[9999], 0.5, false, 0.0, 0.0).is_err());
        p.set_audio(&vid, 0.4, false, 1.0, 2.0).unwrap();
        let right = p.split_clip(vid[0], 4.0).unwrap();
        let l = p.timeline.clips.iter().find(|c| c.id == vid[0]).unwrap();
        let r = p.timeline.clips.iter().find(|c| c.id == right).unwrap();
        assert_eq!((l.fade_in, l.fade_out, r.fade_in, r.fade_out), (1.0, 0.0, 0.0, 2.0));
        assert_eq!((l.volume, r.volume), (0.4, 0.4));
        let _ = img;
    }

    #[test]
    fn titles_on_video_and_overlay() {
        let (mut p, v, _, a) = setup();
        let ids = p.add_clips(&[v, v], Track::Video, None, None).unwrap(); // 10, 10 с
        let t0 = p.add_title("start", None, None, 3.0, sample_title("Начало")).unwrap();
        let t1 = p.add_title("after", Some(ids[0]), None, 2.0, sample_title("Между")).unwrap();
        let t2 = p.add_title("end", None, None, 4.0, sample_title("Конец")).unwrap();
        let t3 = p.add_title("before", Some(ids[1]), None, 1.0, sample_title("Перед")).unwrap();
        let starts: Vec<(u64, f64)> = p.timeline.clips.iter().filter(|c| c.track == Track::Video).map(|c| (c.id, c.start)).collect();
        assert_eq!(starts, vec![(t0, 0.0), (ids[0], 3.0), (t1, 13.0), (t3, 15.0), (ids[1], 16.0), (t2, 26.0)]);
        assert_eq!(p.timeline_duration(), 30.0);
        let ov = p.add_title("overlay", None, Some(5.0), 2.0, sample_title("Поверх")).unwrap();
        let o = p.timeline.clips.iter().find(|c| c.id == ov).unwrap();
        assert_eq!((o.track, o.start), (Track::Titles, 5.0));
        let ov2 = p.add_title("overlay", None, Some(5.5), 2.0, sample_title("Ещё")).unwrap();
        assert_eq!(p.timeline.clips.iter().find(|c| c.id == ov2).unwrap().start, 7.0, "надписи не пересекаются");
        assert!(p.add_title("after", Some(9999), None, 2.0, sample_title("x")).is_err());
        assert!(p.add_title("start", None, None, 2.0, sample_title("  ")).is_err());
        let mut bad = sample_title("x");
        bad.bg_color = "red".into();
        assert!(p.add_title("start", None, None, 2.0, bad).is_err());
        // правка и обрезка
        p.update_title(t0, sample_title("Новое"), 6.0).unwrap();
        let c = p.timeline.clips.iter().find(|c| c.id == t0).unwrap();
        assert_eq!(c.duration(), 6.0);
        assert_eq!(c.title.as_ref().unwrap().text, "Новое");
        assert_eq!(p.timeline.clips.iter().find(|c| c.id == ids[0]).unwrap().start, 6.0, "видеодорожка сместилась");
        assert!(p.update_title(ids[0], sample_title("x"), 2.0).is_err(), "обычный клип — не титры");
        // перемещение: титры только на дорожке титров
        let au = p.add_clips(&[a], Track::Audio, None, Some(0.0)).unwrap();
        assert!(p.place_audio(ov, Track::Audio, 0.0).is_err());
        assert!(p.place_audio(au[0], Track::Titles, 0.0).is_err());
        p.place_audio(ov, Track::Titles, 20.0).unwrap();
        assert_eq!(p.timeline.clips.iter().find(|c| c.id == ov).unwrap().start, 20.0);
        // разделение и удаление
        let right = p.split_clip(ov, 21.0).unwrap();
        assert!(p.timeline.clips.iter().find(|c| c.id == right).unwrap().title.is_some());
        p.delete_clips(&[t1]).unwrap();
        assert_eq!(p.timeline_duration(), 31.0);
    }

    #[test]
    fn remove_media_drops_clips() {
        let (mut p, v, i, _) = setup();
        p.add_clips(&[v, i], Track::Video, None, None).unwrap();
        assert_eq!(p.remove_media(&[v]), 1);
        assert_eq!(order(&p), vec![(i, 0.0, 5.0)]);
    }
}
