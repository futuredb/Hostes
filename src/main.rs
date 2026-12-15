#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod bridge;
mod catalog;
#[cfg(target_os = "macos")]
mod macos;
mod planner;
use serde::Serialize;
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager};
#[derive(Serialize)]
struct AppItem {
    browser: bool,
    pid: i32,
    name: String,
}
#[derive(Serialize)]
struct Scan {
    state: &'static str,
    rect: Option<[f64; 4]>,
    check: bool,
}
impl Scan {
    fn reason(state: &'static str) -> Self {
        Self {
            state,
            rect: None,
            check: false,
        }
    }
}
#[tauri::command]
async fn info(bridge: tauri::State<'_, bool>) -> Result<serde_json::Value, String> {
    let online = *bridge;
    tauri::async_runtime::spawn_blocking(move||{
        #[cfg(target_os="macos")]
        let (apps,ax)=(macos::apps(),macos::trusted());
        #[cfg(not(target_os="macos"))]
        let (apps,ax)=(Vec::<AppItem>::new(),false);
        serde_json::json!({"apps":apps,"ax":ax,"codex":planner::signed_in(),"bridge":online,"os":std::env::consts::OS})
    }).await.map_err(|e|e.to_string())
}
#[tauri::command]
fn apps() -> serde_json::Value {
    #[cfg(target_os = "macos")]
    let apps = macos::apps();
    #[cfg(not(target_os = "macos"))]
    let apps = Vec::<AppItem>::new();
    serde_json::json!({"apps":apps})
}
#[tauri::command]
async fn plan(request: planner::Request) -> Result<planner::Lesson, String> {
    tauri::async_runtime::spawn_blocking(move || planner::plan(request))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn scan(pid: i32, names: Vec<String>, check: String) -> Result<Scan, String> {
    #[cfg(target_os = "macos")]
    {
        tauri::async_runtime::spawn_blocking(move || macos::scan(pid, names, check))
            .await
            .map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (pid, names, check);
        Ok(Scan::reason("manual"))
    }
}
#[tauri::command]
fn ring(app: AppHandle, rect: Option<[f64; 4]>, click: Option<bool>) -> Result<(), String> {
    let w = app.get_webview_window("ring").ok_or("window")?;
    if let Some([x, y, width, height]) = rect {
        if width > 0. && height > 0. && width < 2400. && height < 1300. {
            w.eval(if click == Some(true) {
                "document.documentElement.toggleAttribute('data-click', true)"
            } else {
                "document.documentElement.toggleAttribute('data-click', false)"
            })
            .map_err(|e| e.to_string())?;
            w.set_ignore_cursor_events(true)
                .map_err(|e| e.to_string())?;
            w.set_size(LogicalSize::new(width + 14., height + 14.))
                .map_err(|e| e.to_string())?;
            w.set_position(LogicalPosition::new(x - 7., y - 7.))
                .map_err(|e| e.to_string())?;
            return w.show().map_err(|e| e.to_string());
        }
    }
    w.hide().map_err(|e| e.to_string())
}
#[tauri::command]
fn compact(app: AppHandle, lesson: bool) -> Result<(), String> {
    let w = app.get_webview_window("main").ok_or("window")?;
    let _ = ring(app.clone(), None, None);
    w.set_always_on_top(lesson).map_err(|e| e.to_string())?;
    let (width, height) = if lesson { (376., 390.) } else { (510., 657.) };
    w.set_size(LogicalSize::new(width, height))
        .map_err(|e| e.to_string())?;
    if !lesson {
        let _ = w.center();
    } else if let Ok(Some(m)) = w.current_monitor() {
        let box_ = m.work_area();
        let k = m.scale_factor();
        let x = (box_.position.x as f64 + box_.size.width as f64) / k - width - 24.;
        let y = box_.position.y as f64 / k + 32.;
        let _ = w.set_position(LogicalPosition::new(x, y));
    }
    Ok(())
}
#[tauri::command]
fn open_item(kind: String, url: Option<String>) -> Result<(), String> {
    let destination = match kind.as_str() {
        "docs" if url.as_deref().is_some_and(planner::public_doc) => url.unwrap(),
        "access" if cfg!(target_os = "macos") => {
            "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility".into()
        }
        "extension" => {
            let exe = std::env::current_exe().map_err(|e| e.to_string())?;
            let parent = exe.parent().ok_or("Папка не найдена")?;
            let dirs = [
                parent.join("../Resources/Extension"),
                parent.join("Extension"),
                parent.join("../../Extension"),
            ];
            let folder = dirs
                .iter()
                .find(|d| d.join("manifest.json").is_file())
                .ok_or("Выберите папку Extension из проекта")?;
            folder.to_string_lossy().to_string()
        }
        _ => return Err("Недоступная ссылка".into()),
    };
    #[cfg(target_os = "macos")]
    let opener = "/usr/bin/open";
    #[cfg(windows)]
    let opener = "explorer.exe";
    #[cfg(all(unix, not(target_os = "macos")))]
    let opener = "xdg-open";
    std::process::Command::new(opener)
        .arg(destination)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}
#[tauri::command]
fn client_ready(app: AppHandle) {
    if std::env::args().any(|s| s == "--smoke-test") {
        println!("Hostess WebView and native IPC ready");
        app.exit(0)
    }
}
fn main() {
    if std::env::args().any(|s| s == "--check-bridge") {
        assert!(bridge::start());
        std::thread::sleep(std::time::Duration::from_secs(300));
        return;
    }
    let smoke = std::env::args().any(|s| s == "--smoke-test");
    let mut context = tauri::generate_context!();
    if smoke {
        for win in &mut context.config_mut().app.windows {
            win.visible = false;
            win.focus = false;
        }
        std::thread::spawn(|| {
            std::thread::sleep(std::time::Duration::from_secs(18));
            std::process::exit(2)
        });
    }
    tauri::Builder::default()
        .setup(move |_app| {
            #[cfg(target_os = "macos")]
            if smoke {
                _app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            }
            Ok(())
        })
        .manage(bridge::start())
        .invoke_handler(tauri::generate_handler![
            info,
            apps,
            plan,
            scan,
            ring,
            compact,
            open_item,
            client_ready
        ])
        .on_window_event(|w, e| {
            if w.label() == "main" && matches!(e, tauri::WindowEvent::Destroyed) {
                w.app_handle().exit(0)
            }
        })
        .run(context)
        .expect("launch Hostess");
}
