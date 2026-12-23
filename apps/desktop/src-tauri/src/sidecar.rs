use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Owns the spawned `exile-mcp overlay` Node sidecar child process and kills it on exit.
pub struct SidecarGuard {
    child: Option<Child>,
}

impl SidecarGuard {
    pub fn empty() -> Self {
        Self { child: None }
    }

    pub fn set_child(&mut self, child: Child) {
        self.stop();
        self.child = Some(child);
    }

    pub fn stop(&mut self) {
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

impl Drop for SidecarGuard {
    fn drop(&mut self) {
        self.stop();
    }
}

fn configure_hidden(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let _ = cmd;
}

fn find_cli_js(app: &AppHandle) -> Option<PathBuf> {
    if let Ok(explicit) = std::env::var("EXILE_MCP_CLI_PATH") {
        let path = PathBuf::from(explicit);
        if path.is_file() {
            return Some(path);
        }
    }

    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Ok(resource_dir) = app.path().resource_dir() {
        candidates.push(resource_dir.join("dist/mcp/cli.js"));
        candidates.push(resource_dir.join("resources/dist/mcp/cli.js"));
    }

    if let Ok(exe_path) = std::env::current_exe() {
        for ancestor in exe_path.ancestors().skip(1).take(6) {
            candidates.push(ancestor.join("dist/mcp/cli.js"));
        }
    }

    if let Ok(cwd) = std::env::current_dir() {
        for ancestor in cwd.ancestors().take(4) {
            candidates.push(ancestor.join("dist/mcp/cli.js"));
        }
    }

    #[cfg(debug_assertions)]
    {
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        for ancestor in manifest_dir.ancestors().take(4) {
            candidates.push(ancestor.join("dist/mcp/cli.js"));
        }
    }

    candidates.into_iter().find(|p| p.is_file())
}

pub fn is_server_ready(base_url: &str, auth_token: Option<&str>) -> bool {
    let status_url = format!("{}/api/status", base_url.trim_end_matches('/'));
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_millis(600))
        .build();
    let mut req = agent.get(&status_url);
    if let Some(token) = auth_token.filter(|t| !t.is_empty()) {
        req = req.set("Authorization", &format!("Bearer {token}"));
    }
    matches!(req.call(), Ok(resp) if resp.status() < 500)
}

fn port_from_url(base_url: &str) -> String {
    base_url
        .split("://")
        .nth(1)
        .unwrap_or(base_url)
        .split('/')
        .next()
        .unwrap_or("")
        .rsplit_once(':')
        .map(|(_, port)| port.to_string())
        .filter(|p| p.chars().all(|c| c.is_ascii_digit()) && !p.is_empty())
        .unwrap_or_else(|| "4320".to_string())
}

/// Spawns `node <cli.js> overlay --no-open` or falls back to `npx -y exile-mcp@latest`.
/// Returns `None` if an overlay server is already running or if spawning fails.
pub fn spawn_sidecar(app: &AppHandle, base_url: &str, auth_token: Option<&str>) -> Option<Child> {
    if is_server_ready(base_url, auth_token) {
        eprintln!("[exile-mcp-desktop] Existing overlay server detected at {base_url}");
        return None;
    }

    let port = port_from_url(base_url);
    let mut cmd = if let Some(cli_js) = find_cli_js(app) {
        eprintln!(
            "[exile-mcp-desktop] Starting local sidecar via node {}",
            cli_js.display()
        );
        let mut c = Command::new("node");
        c.arg(cli_js)
            .arg("overlay")
            .arg("--port")
            .arg(&port)
            .arg("--host")
            .arg("127.0.0.1")
            .arg("--no-open");
        c
    } else {
        eprintln!("[exile-mcp-desktop] Local dist/mcp/cli.js not found; falling back to npx");
        let npx_bin = if cfg!(windows) { "npx.cmd" } else { "npx" };
        let mut c = Command::new(npx_bin);
        c.arg("-y")
            .arg("exile-mcp@latest")
            .arg("overlay")
            .arg("--port")
            .arg(&port)
            .arg("--host")
            .arg("127.0.0.1")
            .arg("--no-open");
        c
    };

    if let Some(token) = auth_token.filter(|t| !t.is_empty()) {
        cmd.arg("--token").arg(token);
    }

    cmd.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::inherit());
    configure_hidden(&mut cmd);

    match cmd.spawn() {
        Ok(child) => Some(child),
        Err(err) => {
            eprintln!("[exile-mcp-desktop] Failed to spawn overlay sidecar: {err}");
            None
        }
    }
}

/// Waits for the local companion server to accept connections, then navigates the main webview.
pub fn wait_and_navigate(app: AppHandle, base_url: String, auth_token: Option<String>) {
    thread::Builder::new()
        .name("exile-mcp-connect".to_string())
        .spawn(move || {
            let deadline = Instant::now() + Duration::from_secs(20);
            while Instant::now() < deadline {
                if is_server_ready(&base_url, auth_token.as_deref()) {
                    let target = match auth_token.as_deref().filter(|t| !t.is_empty()) {
                        Some(tok) => format!("{}/?token={tok}", base_url.trim_end_matches('/')),
                        None => format!("{}/", base_url.trim_end_matches('/')),
                    };
                    if let (Ok(parsed), Some(window)) = (
                        tauri::Url::parse(&target),
                        app.get_webview_window("main"),
                    ) {
                        let _ = window.navigate(parsed);
                    }
                    return;
                }
                thread::sleep(Duration::from_millis(200));
            }
            eprintln!("[exile-mcp-desktop] Timed out waiting for overlay server at {base_url}");
        })
        .expect("failed to spawn overlay connect thread");
}

pub fn open_in_browser(url: &str) {
    #[cfg(target_os = "windows")]
    {
        let mut cmd = Command::new("cmd");
        cmd.args(["/C", "start", "", url]);
        configure_hidden(&mut cmd);
        let _ = cmd.spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = Command::new("open").arg(url).spawn();
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = Command::new("xdg-open").arg(url).spawn();
    }
}
