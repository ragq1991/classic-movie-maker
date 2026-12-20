//! Экспорт фильма: запуск FFmpeg с готовой командой (её строит ui/exportcmd.js), прогресс и отмена.
use super::{command, run, Tools, TOOLS_MISSING};
use serde::{Deserialize, Serialize};
use std::{
    fs, io,
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    process::Stdio,
    sync::{atomic::{AtomicBool, Ordering}, mpsc},
    thread,
    time::Duration,
};

#[derive(Debug, Clone, Deserialize)]
pub struct TextFile {
    pub name: String,
    pub content: String,
}

/// Команда экспорта. В `args` и `script` допустимы подстановки `{SCRIPT}` (файл фильтров) и `{TMP}` (временная папка).
#[derive(Debug, Clone, Deserialize)]
pub struct ExportSpec {
    pub args: Vec<String>,
    pub script: String,
    pub files: Vec<TextFile>,
    pub output: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ExportProgress {
    /// Сколько секунд фильма уже готово.
    pub seconds: f64,
    /// Скорость кодирования относительно реального времени.
    pub speed: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExportEnd {
    Done,
    Cancelled,
}

/// Возможности установленного FFmpeg (сырой вывод разбирает ui/export.js).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportCaps {
    pub encoders: String,
    pub drawtext: String,
    pub amix: String,
    pub fonts_dir: String,
    /// Вывод `ffmpeg -h long`: по нему определяется, какой опцией передавать файл фильтров.
    pub options: String,
    /// Первая строка `ffmpeg -version`.
    pub version: String,
}

pub fn export_caps(tools: &Tools) -> Result<ExportCaps, String> {
    let text = |args: &[&str]| -> Result<String, String> {
        let a: Vec<&std::ffi::OsStr> = args.iter().map(|s| std::ffi::OsStr::new(*s)).collect();
        let o = run(&tools.ffmpeg, &a)?;
        Ok(format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)))
    };
    let fonts_dir = std::env::var("WINDIR").map(|w| format!("{w}\\Fonts")).unwrap_or_else(|_| "C:\\Windows\\Fonts".to_string());
    Ok(ExportCaps {
        encoders: text(&["-hide_banner", "-encoders"])?,
        drawtext: text(&["-hide_banner", "-h", "filter=drawtext"])?,
        amix: text(&["-hide_banner", "-h", "filter=amix"])?,
        fonts_dir,
        options: text(&["-hide_banner", "-h", "long"])?,
        version: text(&["-version"])?.lines().next().unwrap_or("").to_string(),
    })
}

fn normalize(p: &Path) -> String {
    let canon = fs::canonicalize(p).ok().or_else(|| {
        let name = p.file_name()?;
        fs::canonicalize(p.parent()?).ok().map(|d| d.join(name))
    });
    canon.unwrap_or_else(|| p.to_path_buf()).to_string_lossy().to_lowercase()
}

/// Последние строки сообщения FFmpeg об ошибке.
fn tail(s: &str) -> String {
    let lines: Vec<&str> = s.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    if lines.is_empty() {
        return "FFmpeg завершился с ошибкой.".to_string();
    }
    lines[lines.len().saturating_sub(12)..].join("\n")
}

/// Выполняет экспорт. Блокирует поток до конца; `cancel` проверяется каждые 100 мс.
/// Незавершённый или отменённый файл удаляется.
pub fn run_export(tools: &Tools, spec: &ExportSpec, cancel: &AtomicBool, mut on_progress: impl FnMut(ExportProgress)) -> Result<ExportEnd, String> {
    let output = PathBuf::from(&spec.output);
    let out_key = normalize(&output);
    for w in spec.args.windows(2) {
        if w[0] == "-i" && normalize(Path::new(&w[1])) == out_key {
            return Err("Нельзя сохранять фильм поверх исходного файла.".into());
        }
    }
    if let Some(dir) = output.parent() {
        if !dir.as_os_str().is_empty() && !dir.is_dir() {
            return Err("Папка для сохранения не найдена.".into());
        }
    }
    let tmp = std::env::temp_dir().join(format!("mm2-export-{}", std::process::id()));
    let _ = fs::remove_dir_all(&tmp);
    fs::create_dir_all(&tmp).map_err(|e| format!("Не удалось создать временную папку: {e}"))?;
    let mut result = run_in(tools, spec, &output, &tmp, cancel, &mut on_progress);
    // Новые версии FFmpeg убрали -filter_complex_script (замена: -/filter_complex файл): повторяем с новой опцией.
    let retry = matches!(&result, Err(m) if m.contains("filter_complex_script")) && spec.args.iter().any(|a| a == "-filter_complex_script");
    if retry {
        let mut alt = spec.clone();
        for a in alt.args.iter_mut() {
            if *a == "-filter_complex_script" {
                *a = "-/filter_complex".to_string();
            }
        }
        result = run_in(tools, &alt, &output, &tmp, cancel, &mut on_progress);
    }
    let _ = fs::remove_dir_all(&tmp);
    result
}

fn run_in(tools: &Tools, spec: &ExportSpec, output: &Path, tmp: &Path, cancel: &AtomicBool, on_progress: &mut dyn FnMut(ExportProgress)) -> Result<ExportEnd, String> {
    for f in &spec.files {
        if f.name.is_empty() || f.name.contains(|c: char| c == '/' || c == '\\') || f.name.contains("..") {
            return Err("Недопустимое имя вспомогательного файла.".into());
        }
        fs::write(tmp.join(&f.name), &f.content).map_err(|e| e.to_string())?;
    }
    let tmp_str = tmp.to_string_lossy().replace('\\', "/").replace(':', "\\:");
    let script_path = tmp.join("filter.txt");
    fs::write(&script_path, spec.script.replace("{TMP}", &tmp_str)).map_err(|e| e.to_string())?;
    let script_arg = script_path.to_string_lossy().into_owned();

    let mut cmd = command(&tools.ffmpeg);
    cmd.args(["-hide_banner", "-y", "-nostdin", "-v", "error", "-progress", "pipe:1", "-nostats"]);
    for a in &spec.args {
        cmd.arg(a.replace("{SCRIPT}", &script_arg));
    }
    cmd.arg(output);
    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| {
        if e.kind() == io::ErrorKind::NotFound { TOOLS_MISSING.to_string() } else { format!("Не удалось запустить FFmpeg: {e}") }
    })?;
    let stdout = child.stdout.take().ok_or("Нет вывода FFmpeg.")?;
    let mut stderr = child.stderr.take().ok_or("Нет вывода FFmpeg.")?;

    let (tx, rx) = mpsc::channel::<String>();
    let reader = thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if tx.send(line).is_err() {
                break;
            }
        }
    });
    let err_reader = thread::spawn(move || {
        let mut s = String::new();
        let _ = stderr.read_to_string(&mut s);
        s
    });

    let (mut seconds, mut speed) = (0.0_f64, 0.0_f64);
    let mut cancelled = false;
    loop {
        if cancel.load(Ordering::SeqCst) {
            cancelled = true;
            let _ = child.kill();
            break;
        }
        match rx.recv_timeout(Duration::from_millis(100)) {
            Ok(line) => {
                if let Some(v) = line.strip_prefix("out_time_us=") {
                    if let Ok(us) = v.trim().parse::<i64>() {
                        seconds = us.max(0) as f64 / 1_000_000.0;
                    }
                } else if let Some(v) = line.strip_prefix("speed=") {
                    if let Ok(x) = v.trim().trim_end_matches('x').trim().parse::<f64>() {
                        speed = x;
                    }
                } else if line.starts_with("progress=") {
                    on_progress(ExportProgress { seconds, speed });
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    let _ = reader.join();
    let err_text = err_reader.join().unwrap_or_default();
    if cancelled {
        let _ = fs::remove_file(output);
        return Ok(ExportEnd::Cancelled);
    }
    if !status.success() {
        let _ = fs::remove_file(output);
        return Err(tail(&err_text));
    }
    Ok(ExportEnd::Done)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tail_keeps_last_lines() {
        assert_eq!(tail(""), "FFmpeg завершился с ошибкой.");
        let long: String = (1..=30).map(|i| format!("строка {i}\n")).collect();
        let t = tail(&long);
        assert_eq!(t.lines().count(), 12);
        assert!(t.ends_with("строка 30"));
    }

    #[test]
    fn refuses_to_overwrite_input() {
        let dir = std::env::temp_dir().join("mm2-export-test");
        let _ = fs::create_dir_all(&dir);
        let src = dir.join("src.mp4");
        fs::write(&src, b"x").unwrap();
        let spec = ExportSpec {
            args: vec!["-i".into(), src.to_string_lossy().into_owned()],
            script: String::new(),
            files: vec![],
            output: src.to_string_lossy().into_owned(),
        };
        let tools = Tools { ffmpeg: PathBuf::from("ffmpeg"), ffprobe: PathBuf::from("ffprobe") };
        let err = run_export(&tools, &spec, &AtomicBool::new(false), |_| {}).unwrap_err();
        assert!(err.contains("поверх исходного"));
        assert!(src.is_file(), "исходник не тронут");
        let _ = fs::remove_dir_all(&dir);
    }
}
