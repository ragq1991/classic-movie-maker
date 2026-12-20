//! Тестовый стенд: принимает JSON-команды (как команды Tauri) из stdin и отвечает JSON в stdout.
//! Нужен только для проверки интерфейса и логики вне Tauri; в программу не входит.
use mm_core::session::Session;
use mm_media::{import_files, make_thumbnails, thumbs_for, Tools};
use serde_json::{json, Value};
use std::{io::BufRead, path::PathBuf, sync::Mutex};

fn ids(a: &Value, k: &str) -> Vec<u64> {
    a[k].as_array().map(|v| v.iter().filter_map(Value::as_u64).collect()).unwrap_or_default()
}
fn u(a: &Value, k: &str) -> Result<u64, String> {
    a[k].as_u64().ok_or_else(|| format!("нет параметра {k}"))
}
fn f(a: &Value, k: &str) -> Result<f64, String> {
    a[k].as_f64().ok_or_else(|| format!("нет параметра {k}"))
}
fn s<'a>(a: &'a Value, k: &str) -> Result<&'a str, String> {
    a[k].as_str().ok_or_else(|| format!("нет параметра {k}"))
}
fn view<T: serde::Serialize>(r: Result<T, String>) -> Result<Value, String> {
    r.map(|v| serde_json::to_value(v).unwrap())
}

fn run(ses: &Mutex<Session>, tools: &Tools, cmd: &str, a: &Value) -> Result<Value, String> {
    let g = || ses.lock().unwrap();
    match cmd {
        "get_project" => view(Ok(g().view())),
        "new_project" => view(Ok(g().new_project())),
        "set_video_settings" => view(g().set_video(u(a, "width")? as u32, u(a, "height")? as u32, f(a, "fps")?)),
        "collection_add" => view(g().collection_add(u(a, "parent")?, s(a, "name")?)),
        "collection_rename" => view(g().collection_rename(u(a, "id")?, s(a, "name")?)),
        "collection_delete" => view(g().collection_delete(u(a, "id")?)),
        "media_move" => view(g().media_move(&ids(a, "ids"), u(a, "target")?)),
        "media_remove" => view(Ok(g().media_remove(&ids(a, "ids")))),
        "clips_add" => view(g().clips_add(&ids(a, "mediaIds"), s(a, "track")?, a["index"].as_u64().map(|x| x as usize), a["start"].as_f64())),
        "clips_move_video" => view(g().clips_move_video(&ids(a, "ids"), u(a, "slot")? as usize)),
        "clip_place_audio" => view(g().clip_place_audio(u(a, "id")?, s(a, "track")?, f(a, "start")?)),
        "clip_trim" => view(g().clip_trim(u(a, "id")?, f(a, "inPoint")?, f(a, "outPoint")?)),
        "clip_split" => view(g().clip_split(u(a, "id")?, f(a, "at")?)),
        "clips_delete" => view(g().clips_delete(&ids(a, "ids"))),
        "clips_paste" => view(g().clips_paste(&ids(a, "ids"), a["index"].as_u64().map(|x| x as usize), a["start"].as_f64())),
        "clips_effects" => {
            let fx: Vec<mm_core::effects::Effect> = serde_json::from_value(a["effects"].clone()).map_err(|e| e.to_string())?;
            view(g().clips_effects(&ids(a, "ids"), fx))
        }
        "transitions_set" => view(g().transitions_set(&ids(a, "ids"), a["kind"].as_str(), f(a, "duration")?)),
        "clips_audio" => view(g().clips_audio(&ids(a, "ids"), f(a, "volume")?, a["muted"].as_bool().unwrap_or(false), f(a, "fadeIn")?, f(a, "fadeOut")?)),
        "title_add" => {
            let t: mm_core::titles::Title = serde_json::from_value(a["title"].clone()).map_err(|e| e.to_string())?;
            view(g().title_add(a["placement"].as_str().unwrap_or(""), a["refId"].as_u64(), a["at"].as_f64(), f(a, "duration")?, t))
        }
        "title_update" => {
            let t: mm_core::titles::Title = serde_json::from_value(a["title"].clone()).map_err(|e| e.to_string())?;
            view(g().title_update(u(a, "id")?, t, f(a, "duration")?))
        }
        "media_waveform" => Ok(Value::String(mm_media::waveform_for(ses, tools, u(a, "id")?, &std::env::temp_dir().join("mm2-harness-wave"))?)),
        "export_caps" => serde_json::to_value(mm_media::export_caps(tools)?).map_err(|e| e.to_string()),
        "export_run" => {
            let spec: mm_media::ExportSpec = serde_json::from_value(a["spec"].clone()).map_err(|e| e.to_string())?;
            let end = mm_media::run_export(tools, &spec, &std::sync::atomic::AtomicBool::new(false), |_| {})?;
            Ok(Value::String(if end == mm_media::ExportEnd::Cancelled { "cancelled" } else { "done" }.to_string()))
        }
        "undo" => view(g().undo()),
        "redo" => view(g().redo()),
        "tool_status" => {
            let (ffmpeg, ffprobe) = tools.status();
            Ok(json!({"ffmpeg": ffmpeg, "ffprobe": ffprobe}))
        }
        "get_thumbs" => Ok(serde_json::to_value(thumbs_for(ses, &ids(a, "ids"))?).unwrap()),
        "media_proxy" => Ok(Value::String(mm_media::proxy_for(ses, tools, u(a, "id")?, &std::env::temp_dir().join("mm2-harness-proxy"))?)),
        "media_import" => {
            let files = mm_media::expand_paths(a["paths"].as_array().unwrap().iter().map(|p| PathBuf::from(p.as_str().unwrap())).collect());
            let (failed, added) = import_files(ses, tools, files, u(a, "collection")?, &|_, _, _| {})?;
            make_thumbnails(ses, tools, added, &std::env::temp_dir().join("mm2-harness-thumbs"), &|_, _| {});
            Ok(json!({"project": serde_json::to_value(ses.lock().unwrap().view()).unwrap(), "failed": failed}))
        }
        "save_settings" => Ok(Value::Null),
        _ => Err(format!("неизвестная команда: {cmd}")),
    }
}

fn main() {
    let ses = Mutex::new(Session::new());
    let tools = Tools::locate();
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        let req: Value = serde_json::from_str(&line).unwrap();
        let out = match run(&ses, &tools, req["cmd"].as_str().unwrap_or(""), &req["args"]) {
            Ok(v) => json!({"ok": v}),
            Err(e) => json!({"err": e}),
        };
        println!("{out}");
    }
}
