mod commands;
mod protocol;
mod sidecar;

use commands::AppState;
use protocol::{SidecarCommand, SidecarResponse};
use sidecar::SidecarProcess;
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;
use tauri::{Emitter, Manager};

fn spawn_sidecar(
    app: &tauri::App,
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
        (
            node_exe.to_string_lossy().to_string(),
            vec![launcher.to_string_lossy().to_string()],
        )
    };

    let mut sidecar = SidecarProcess::spawn(&cmd, &args)?;

    // Forward stderr logs
    sidecar.start_stderr_logger();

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

    sidecar.start_reader(callback.clone());

    // Health check: ping/pong within 5 seconds
    let ping = SidecarCommand::Ping {
        id: "health-1".to_string(),
    };
    sidecar.send(&ping)?;

    rx.recv_timeout(Duration::from_secs(5))
        .map_err(|_| "Sidecar health check failed: no pong within 5 seconds".to_string())?;

    Ok((sidecar, callback))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .manage(AppState::new())
        .invoke_handler(tauri::generate_handler![
            commands::start_crawl,
            commands::start_screenshots,
            commands::cancel_crawl,
            commands::cancel_screenshots,
            commands::select_output_dir,
            commands::open_folder,
        ])
        .setup(|app| {
            let app_handle = app.handle().clone();

            match spawn_sidecar(app) {
                Ok((sidecar, callback)) => {
                    // Swap callback from health-check to event forwarding
                    let handle = app_handle.clone();
                    *callback.lock().unwrap() = Box::new(move |response| {
                        let _ = handle.emit("sidecar-message", &response);
                    });

                    let state = app.state::<AppState>();
                    *state.sidecar.lock().unwrap() = Some(sidecar);
                    println!("[tauri] Sidecar spawned and healthy.");
                }
                Err(e) => {
                    eprintln!("[tauri] Sidecar startup failed: {e}");
                    let handle = app_handle.clone();
                    let _ = handle.emit("sidecar-error", e);
                }
            }

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
