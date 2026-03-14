use std::sync::Mutex;
use tauri::State;

use crate::protocol::{CookieParam, SidecarCommand};
use crate::sidecar::SidecarProcess;

pub struct AppState {
    pub sidecar: Mutex<Option<SidecarProcess>>,
    pub request_counter: Mutex<u64>,
}

impl AppState {
    pub fn new() -> Self {
        Self {
            sidecar: Mutex::new(None),
            request_counter: Mutex::new(0),
        }
    }

    fn next_id(&self) -> String {
        let mut counter = self.request_counter.lock().unwrap();
        *counter += 1;
        format!("req-{counter}")
    }
}

#[tauri::command]
pub async fn start_crawl(
    state: State<'_, AppState>,
    url: String,
    max_depth: Option<u32>,
    max_pages: u32,
    concurrency: u32,
    cookies: Vec<CookieParam>,
    headless: bool,
    login_url: Option<String>,
    login_username: Option<String>,
    login_password: Option<String>,
) -> Result<String, String> {
    eprintln!("[tauri] start_crawl called: url={url}, max_depth={max_depth:?}, max_pages={max_pages}, concurrency={concurrency}, headless={headless}");
    let id = state.next_id();
    let cmd = SidecarCommand::Crawl {
        id: id.clone(),
        url,
        max_depth,
        max_pages,
        concurrency,
        cookies,
        headless,
        login_url,
        login_username,
        login_password,
    };

    let sidecar = state.sidecar.lock().map_err(|e| {
        eprintln!("[tauri] start_crawl lock error: {e}");
        e.to_string()
    })?;
    let sidecar = sidecar.as_ref().ok_or_else(|| {
        eprintln!("[tauri] start_crawl: sidecar not running");
        "Sidecar not running".to_string()
    })?;
    sidecar.send(&cmd).map_err(|e| {
        eprintln!("[tauri] start_crawl send error: {e}");
        e
    })?;
    eprintln!("[tauri] start_crawl: command sent successfully");
    Ok(id)
}

#[tauri::command]
pub async fn start_screenshots(
    state: State<'_, AppState>,
    urls: Vec<String>,
    output_dir: String,
    cookies: Vec<CookieParam>,
    chunk_height: Option<u32>,
    screenshot_delay: f64,
    headless: bool,
) -> Result<String, String> {
    let id = state.next_id();
    let cmd = SidecarCommand::Screenshot {
        id: id.clone(),
        urls,
        output_dir,
        cookies,
        chunk_height,
        screenshot_delay,
        headless,
    };

    let sidecar = state.sidecar.lock().map_err(|e| e.to_string())?;
    let sidecar = sidecar.as_ref().ok_or("Sidecar not running")?;
    sidecar.send(&cmd)?;
    Ok(id)
}

#[tauri::command]
pub async fn cancel_crawl(state: State<'_, AppState>) -> Result<(), String> {
    let id = state.next_id();
    let cmd = SidecarCommand::CancelCrawl { id };

    let sidecar = state.sidecar.lock().map_err(|e| e.to_string())?;
    let sidecar = sidecar.as_ref().ok_or("Sidecar not running")?;
    sidecar.send(&cmd)?;
    Ok(())
}

#[tauri::command]
pub async fn cancel_screenshots(state: State<'_, AppState>) -> Result<(), String> {
    let id = state.next_id();
    let cmd = SidecarCommand::CancelScreenshots { id };

    let sidecar = state.sidecar.lock().map_err(|e| e.to_string())?;
    let sidecar = sidecar.as_ref().ok_or("Sidecar not running")?;
    sidecar.send(&cmd)?;
    Ok(())
}

#[tauri::command]
pub async fn select_output_dir(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let dir = app
        .dialog()
        .file()
        .set_title("Select Output Folder")
        .blocking_pick_folder();
    Ok(dir.map(|p| p.to_string()))
}

#[tauri::command]
pub async fn open_folder(path: String) -> Result<(), String> {
    std::process::Command::new("explorer")
        .arg(&path)
        .spawn()
        .map_err(|e| format!("Failed to open folder: {e}"))?;
    Ok(())
}
