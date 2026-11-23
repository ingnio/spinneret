use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;

use crate::protocol::{SidecarCommand, SidecarResponse};

pub struct SidecarProcess {
    child: Child,
    stdin: Arc<Mutex<std::process::ChildStdin>>,
}

impl SidecarProcess {
    pub fn spawn(binary: &str, args: &[String]) -> Result<Self, String> {
        let mut cmd = Command::new(binary);
        cmd.args(args)
            .env("SPINNERET_SIDECAR_MAIN", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        // Prevent a visible console window from appearing on Windows
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to spawn sidecar: {e}"))?;

        let stdin = child
            .stdin
            .take()
            .ok_or("Failed to capture sidecar stdin")?;

        Ok(Self {
            child,
            stdin: Arc::new(Mutex::new(stdin)),
        })
    }

    pub fn send(&self, cmd: &SidecarCommand) -> Result<(), String> {
        let json = serde_json::to_string(cmd).map_err(|e| format!("Serialization error: {e}"))?;
        let mut stdin = self.stdin.lock().map_err(|e| format!("Lock error: {e}"))?;
        writeln!(stdin, "{json}").map_err(|e| format!("Write error: {e}"))?;
        stdin.flush().map_err(|e| format!("Flush error: {e}"))?;
        Ok(())
    }

    /// Starts a reader thread that calls `callback` for each parsed message.
    /// The callback is behind `Arc<Mutex<>>` so it can be swapped (e.g.,
    /// from a health-check handler to an event-forwarding handler).
    ///
    /// `on_exit` runs once the sidecar's output ends, which is how the app
    /// learns that the process has stopped, whatever the reason.
    pub fn start_reader(
        &mut self,
        callback: Arc<Mutex<Box<dyn Fn(SidecarResponse) + Send>>>,
        on_exit: Box<dyn FnOnce() + Send>,
    ) {
        let stdout = self.child.stdout.take().expect("stdout already taken");

        thread::spawn(move || {
            let reader = BufReader::new(stdout);
            for line in reader.lines() {
                match line {
                    Ok(text) => {
                        if text.trim().is_empty() {
                            continue;
                        }
                        match serde_json::from_str::<SidecarResponse>(&text) {
                            Ok(response) => {
                                // A poisoned lock still holds a usable callback
                                let cb = callback.lock().unwrap_or_else(|e| e.into_inner());
                                cb(response);
                            }
                            Err(e) => eprintln!(
                                "[tauri] Failed to parse sidecar message: {e} — {text}"
                            ),
                        }
                    }
                    Err(e) => {
                        eprintln!("[tauri] Sidecar stdout read error: {e}");
                        break;
                    }
                }
            }
            on_exit();
        });
    }

    pub fn start_stderr_logger(&mut self, log_fn: Option<Arc<dyn Fn(&str) + Send + Sync>>) {
        let stderr = self.child.stderr.take().expect("stderr already taken");

        thread::spawn(move || {
            let reader = BufReader::new(stderr);
            for line in reader.lines() {
                match line {
                    Ok(text) => {
                        eprintln!("[sidecar] {text}");
                        if let Some(ref log) = log_fn {
                            log(&format!("[sidecar] {text}"));
                        }
                    }
                    Err(_) => break,
                }
            }
        });
    }

    pub fn kill(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Drop for SidecarProcess {
    fn drop(&mut self) {
        self.kill();
    }
}
