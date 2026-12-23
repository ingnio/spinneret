mod commands;
mod protocol;
mod sidecar;

use commands::AppState;
use protocol::{SidecarCommand, SidecarResponse};
use sidecar::SidecarProcess;
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;
use tauri::{Emitter, Manager};

/// Write a startup log file to %LOCALAPPDATA%/Spinneret/spinneret-startup.log
/// (writable even when the app is installed under Program Files).
fn log_to_file(msg: &str) {
    use std::io::Write;
    let base = std::env::var("LOCALAPPDATA")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_else(|_| ".".to_string());
    let dir = std::path::PathBuf::from(base).join("Spinneret");
    let _ = std::fs::create_dir_all(&dir);
    let log_path = dir.join("spinneret-startup.log");
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&log_path) {
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let _ = writeln!(f, "[{ts}] {msg}");
    }
}

/// Strip the Windows extended-length path prefix (`\\?\`) that Tauri's
/// resource_dir() returns.  Node.js cannot resolve modules through this prefix
/// and crashes with EISDIR when it tries to lstat `C:` instead of the full path.
fn strip_unc_prefix(p: &std::path::Path) -> String {
    let s = p.to_string_lossy();
    s.strip_prefix(r"\\?\").unwrap_or(&s).to_string()
}

/// Starts the sidecar, waits for it to answer, and wires its messages to the
/// window. Used at launch and again if the sidecar ever stops.
pub(crate) fn start_sidecar(app: &tauri::AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    let generation = {
        let mut current = state.generation.lock().unwrap_or_else(|e| e.into_inner());
        *current += 1;
        *current
    };

    let result = spawn_sidecar(app, generation);
    match result {
        Ok((sidecar, callback)) => {
            // Swap callback from health-check to event forwarding
            let handle = app.clone();
            *callback.lock().unwrap_or_else(|e| e.into_inner()) = Box::new(move |response| {
                let _ = handle.emit("sidecar-message", &response);
            });
            *state.sidecar.lock().map_err(|e| e.to_string())? = Some(sidecar);
            if let Ok(mut error) = state.startup_error.lock() {
                *error = None;
            }
            log_to_file("Sidecar spawned and healthy");
            Ok(())
        }
        Err(e) => {
            // This attempt is over: its process ending is not news
            if let Ok(mut current) = state.generation.lock() {
                *current += 1;
            }
            let msg = format!("Sidecar startup failed: {e}");
            log_to_file(&msg);
            if let Ok(mut error) = state.startup_error.lock() {
                *error = Some(e.clone());
            }
            Err(e)
        }
    }
}

fn spawn_sidecar(
    app: &tauri::AppHandle,
    generation: u64,
) -> Result<(SidecarProcess, Arc<Mutex<Box<dyn Fn(SidecarResponse) + Send>>>), String> {
    // In development, run via tsx from project root; in production, use bundled binary
    let (cmd, args) = if cfg!(debug_assertions) {
        // Tauri runs from src-tauri/, so use ../ to reach project root
        // On Windows, npx is a .cmd script — must invoke via cmd.exe
        if cfg!(windows) {
            (
                "cmd".to_string(),
                vec![
                    "/C".to_string(),
                    "npx".to_string(),
                    "tsx".to_string(),
                    "../sidecar/src/index.ts".to_string(),
                ],
            )
        } else {
            (
                "npx".to_string(),
                vec![
                    "tsx".to_string(),
                    "../sidecar/src/index.ts".to_string(),
                ],
            )
        }
    } else {
        let resource_dir = app
            .path()
            .resource_dir()
            .map_err(|e| format!("Failed to get resource dir: {e}"))?;
        let sidecar_dir = resource_dir.join("sidecar");
        let node_exe = sidecar_dir.join("node.exe");
        let launcher = sidecar_dir.join("launcher.mjs");

        let node_str = strip_unc_prefix(&node_exe);
        let launcher_str = strip_unc_prefix(&launcher);
        log_to_file(&format!("spawn_sidecar: node={node_str} exists={}", node_exe.exists()));
        log_to_file(&format!("spawn_sidecar: launcher={launcher_str} exists={}", launcher.exists()));

        (node_str, vec![launcher_str])
    };

    let mut sidecar = SidecarProcess::spawn(&cmd, &args)?;

    // Forward stderr logs to both eprintln and the startup log file
    sidecar.start_stderr_logger(Some(Arc::new(|msg: &str| log_to_file(msg))));

    // Set up a swappable callback — starts as health check, then switches to event forwarding
    let (tx, rx) = mpsc::channel();
    let tx = Mutex::new(Some(tx));
    let callback: Arc<Mutex<Box<dyn Fn(SidecarResponse) + Send>>> =
        Arc::new(Mutex::new(Box::new(move |response| {
            if matches!(&response, SidecarResponse::Pong { .. }) {
                if let Some(tx) = tx.lock().unwrap().take() {
                    let _ = tx.send(());
                }
            }
        })));

    // When the sidecar's output ends the process is gone. Forget it and tell
    // the window, unless a newer sidecar has already replaced this one.
    let exit_app = app.clone();
    sidecar.start_reader(
        callback.clone(),
        Box::new(move || {
            let state = exit_app.state::<AppState>();
            let current = *state.generation.lock().unwrap_or_else(|e| e.into_inner());
            if current != generation {
                return;
            }
            if let Ok(mut guard) = state.sidecar.lock() {
                *guard = None;
            }
            log_to_file("Sidecar stopped unexpectedly");
            let _ = exit_app.emit("sidecar-error", "The capture engine stopped unexpectedly.");
        }),
    );

    // Health check: ping/pong within 30 seconds. The sidecar answers as soon
    // as it has started; the browser is prepared afterwards, on request.
    let ping = SidecarCommand::Ping {
        id: "health-1".to_string(),
    };
    sidecar.send(&ping)?;

    rx.recv_timeout(Duration::from_secs(30))
        .map_err(|_| "Sidecar health check failed: no pong within 30 seconds".to_string())?;

    Ok((sidecar, callback))
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        // Finds and installs new versions. The address it asks and the key it
        // checks downloads against are in tauri.conf.json.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(AppState::new())
        .invoke_handler(tauri::generate_handler![
            commands::prepare_engine,
            commands::stop_engine,
            commands::start_crawl,
            commands::start_screenshots,
            commands::cancel_crawl,
            commands::cancel_screenshots,
            commands::list_runs,
            commands::compare_runs,
            commands::select_output_dir,
            commands::open_folder,
        ])
        .setup(|app| {
            let app_handle = app.handle().clone();
            log_to_file("=== Spinneret starting ===");

            // Log resource directory for debugging path issues
            match app.path().resource_dir() {
                Ok(d) => log_to_file(&format!("Resource dir: {}", d.display())),
                Err(e) => log_to_file(&format!("Resource dir error: {e}")),
            }

            // A failure here is not fatal: the window still opens, shows what
            // went wrong, and its "Try Again" starts the sidecar afresh
            match start_sidecar(&app_handle) {
                Ok(()) => println!("[tauri] Sidecar spawned and healthy."),
                Err(e) => {
                    eprintln!("[tauri] Sidecar startup failed: {e}");
                    let _ = app_handle.emit("sidecar-error", format!("The capture engine could not be started: {e}"));
                }
            }

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
