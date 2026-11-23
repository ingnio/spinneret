use std::sync::Mutex;
use tauri::State;

use crate::protocol::{CookieParam, SidecarCommand};
use crate::sidecar::SidecarProcess;

pub struct AppState {
    pub sidecar: Mutex<Option<SidecarProcess>>,
    pub request_counter: Mutex<u64>,
    /// Stores the reason the sidecar failed to start, so commands can surface
    /// the real error instead of a generic "Sidecar not running" message.
    pub startup_error: Mutex<Option<String>>,
}

impl AppState {
    pub fn new() -> Self {
        Self {
            sidecar: Mutex::new(None),
            request_counter: Mutex::new(0),
            startup_error: Mutex::new(None),
        }
    }

    pub fn sidecar_or_err(&self) -> Result<std::sync::MutexGuard<'_, Option<SidecarProcess>>, String> {
        let guard = self.sidecar.lock().map_err(|e| e.to_string())?;
        if guard.is_none() {
            let reason = self.startup_error.lock().ok()
                .and_then(|e| e.clone())
                .unwrap_or_else(|| "unknown reason".to_string());
            return Err(format!("Sidecar not running: {reason}"));
        }
        Ok(guard)
    }

    fn next_id(&self) -> String {
        let mut counter = self.request_counter.lock().unwrap();
        *counter += 1;
        format!("req-{counter}")
    }
}

/// Gets the browser ready, downloading it on a first run. Progress and the
/// result arrive as sidecar messages whose id starts with "prepare-".
#[tauri::command]
pub async fn prepare_engine(state: State<'_, AppState>, headless: bool) -> Result<String, String> {
    let id = format!("prepare-{}", state.next_id());
    let cmd = SidecarCommand::Prepare {
        id: id.clone(),
        headless,
    };

    let sidecar = state.sidecar_or_err()?;
    let sidecar = sidecar.as_ref().unwrap();
    sidecar.send(&cmd)?;
    Ok(id)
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
    request_delay_ms: u32,
    max_retries: u32,
    respect_robots: bool,
    use_sitemap: bool,
    include_subdomains: bool,
    include_patterns: Vec<String>,
    exclude_patterns: Vec<String>,
) -> Result<String, String> {
    eprintln!("[tauri] start_crawl called: url={url}, max_depth={max_depth:?}, max_pages={max_pages}, concurrency={concurrency}, headless={headless}, request_delay_ms={request_delay_ms}, max_retries={max_retries}");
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
        request_delay_ms,
        max_retries,
        respect_robots,
        use_sitemap,
        include_subdomains,
        include_patterns,
        exclude_patterns,
    };

    let sidecar = state.sidecar_or_err()?;
    let sidecar = sidecar.as_ref().unwrap();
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
    viewports: Vec<u32>,
    export_pdf: bool,
    headless: bool,
    request_delay_ms: u32,
    max_retries: u32,
    scroll_video: bool,
    scroll_video_speed: String,
    html_report: bool,
    scroll_before_capture: bool,
    hide_cookie_banners: bool,
    hide_selectors: Vec<String>,
) -> Result<String, String> {
    let id = state.next_id();
    let cmd = SidecarCommand::Screenshot {
        id: id.clone(),
        urls,
        output_dir,
        cookies,
        chunk_height,
        screenshot_delay,
        viewports,
        export_pdf,
        headless,
        request_delay_ms,
        max_retries,
        scroll_video,
        scroll_video_speed,
        html_report,
        scroll_before_capture,
        hide_cookie_banners,
        hide_selectors,
    };

    let sidecar = state.sidecar_or_err()?;
    let sidecar = sidecar.as_ref().unwrap();
    sidecar.send(&cmd)?;
    Ok(id)
}

#[tauri::command]
pub async fn cancel_crawl(state: State<'_, AppState>) -> Result<(), String> {
    let id = state.next_id();
    let cmd = SidecarCommand::CancelCrawl { id };

    let sidecar = state.sidecar_or_err()?;
    let sidecar = sidecar.as_ref().unwrap();
    sidecar.send(&cmd)?;
    Ok(())
}

#[tauri::command]
pub async fn cancel_screenshots(state: State<'_, AppState>) -> Result<(), String> {
    let id = state.next_id();
    let cmd = SidecarCommand::CancelScreenshots { id };

    let sidecar = state.sidecar_or_err()?;
    let sidecar = sidecar.as_ref().unwrap();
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
