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
    /// Counts sidecar starts, so a late notice that an old process ended is
    /// not mistaken for the current one stopping.
    pub generation: Mutex<u64>,
}

impl AppState {
    pub fn new() -> Self {
        Self {
            sidecar: Mutex::new(None),
            request_counter: Mutex::new(0),
            startup_error: Mutex::new(None),
            generation: Mutex::new(0),
        }
    }

    pub fn sidecar_or_err(&self) -> Result<std::sync::MutexGuard<'_, Option<SidecarProcess>>, String> {
        let guard = self.sidecar.lock().map_err(|e| e.to_string())?;
        if guard.is_none() {
            let reason = self.startup_error.lock().ok().and_then(|e| e.clone());
            return Err(match reason {
                Some(reason) => format!("The capture engine is not running: {reason}"),
                None => "The capture engine is not running.".to_string(),
            });
        }
        Ok(guard)
    }

    fn next_id(&self) -> String {
        let mut counter = self.request_counter.lock().unwrap_or_else(|e| e.into_inner());
        *counter += 1;
        format!("req-{counter}")
    }
}

/// Gets the browser ready, downloading it on a first run. Progress and the
/// result arrive as sidecar messages whose id starts with "prepare-".
#[tauri::command]
pub async fn prepare_engine(app: tauri::AppHandle, state: State<'_, AppState>, headless: bool) -> Result<String, String> {
    // If the engine has stopped (or never started), start it again first, so
    // "Try Again" in the app recovers without restarting Spinneret
    let stopped = state.sidecar.lock().map_err(|e| e.to_string())?.is_none();
    if stopped {
        let handle = app.clone();
        tauri::async_runtime::spawn_blocking(move || crate::start_sidecar(&handle))
            .await
            .map_err(|e| format!("The capture engine could not be started: {e}"))??;
    }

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

/// Stops the capture engine so that an update can replace its files. Nothing
/// is reported to the window: this stop was asked for. `prepare_engine`
/// starts the engine again if the update does not go ahead.
#[tauri::command]
pub async fn stop_engine(state: State<'_, AppState>) -> Result<(), String> {
    // A new generation, so the old process ending is not taken for a failure
    *state.generation.lock().map_err(|e| e.to_string())? += 1;
    let stopped = state.sidecar.lock().map_err(|e| e.to_string())?.take();
    // Dropping the process ends it and waits until it has gone
    drop(stopped);
    Ok(())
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

/// Lists the capture runs kept in a folder. The answer arrives as a "runs" message.
#[tauri::command]
pub async fn list_runs(state: State<'_, AppState>, dir: String) -> Result<String, String> {
    let id = format!("runs-{}", state.next_id());
    let cmd = SidecarCommand::ListRuns { id: id.clone(), dir };

    let sidecar = state.sidecar_or_err()?;
    let sidecar = sidecar.as_ref().unwrap();
    sidecar.send(&cmd)?;
    Ok(id)
}

/// Compares two runs. Progress and the result arrive as "diff-progress" and
/// "diff-complete" messages; a failure as an error whose id starts with "diff-".
#[tauri::command]
pub async fn compare_runs(state: State<'_, AppState>, old_dir: String, new_dir: String) -> Result<String, String> {
    let id = format!("diff-{}", state.next_id());
    let cmd = SidecarCommand::Diff { id: id.clone(), old_dir, new_dir };

    let sidecar = state.sidecar_or_err()?;
    let sidecar = sidecar.as_ref().unwrap();
    sidecar.send(&cmd)?;
    Ok(id)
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
    // Explorer opens Documents when given a path that is not there, which
    // looks like success; say what happened instead
    if !std::path::Path::new(&path).exists() {
        return Err(format!("This no longer exists: {path}"));
    }
    std::process::Command::new("explorer")
        .arg(&path)
        .spawn()
        .map_err(|e| format!("Could not open {path}: {e}"))?;
    Ok(())
}
