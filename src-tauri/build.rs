use std::{env, fs, path::Path, process::Command};

/// Релизная сборка под Windows: кладёт ffmpeg.exe и ffprobe.exe в `src-tauri/ffmpeg`, откуда они попадают в установщик
/// (см. `bundle.resources` в tauri.conf.json). Если файлы уже на месте — ничего не делает.
/// `MM_SKIP_FFMPEG=1` отключает скачивание (тогда программа ищет FFmpeg в PATH).
fn bundle_ffmpeg() {
    let manifest = env::var("CARGO_MANIFEST_DIR").unwrap_or_default();
    let dir = Path::new(&manifest).join("ffmpeg");
    let _ = fs::create_dir_all(&dir); // папка должна существовать, иначе сборка ресурсов упадёт
    println!("cargo:rerun-if-env-changed=MM_SKIP_FFMPEG");
    println!("cargo:rerun-if-changed=ffmpeg");
    let release = env::var("PROFILE").map(|p| p == "release").unwrap_or(false);
    let windows = env::var("CARGO_CFG_TARGET_OS").map(|t| t == "windows").unwrap_or(false);
    if !release || !windows || env::var_os("MM_SKIP_FFMPEG").is_some() {
        return;
    }
    if dir.join("ffmpeg.exe").is_file() && dir.join("ffprobe.exe").is_file() {
        return;
    }
    let script = Path::new(&manifest).join("..").join("scripts").join("get-ffmpeg.ps1");
    let ok = Command::new("powershell")
        .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"])
        .arg(&script)
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    if !ok {
        println!("cargo:warning=Не удалось скачать FFmpeg: установщик будет собран без него. Выполните scripts\\get-ffmpeg.ps1 вручную и повторите сборку.");
    }
}

fn main() {
    bundle_ffmpeg();
    tauri_build::build()
}
