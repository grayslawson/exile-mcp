use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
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

/// Normalizes `http://localhost:...` to `http://127.0.0.1:...` to avoid Windows IPv6 `::1` delays.
pub fn normalize_base_url(raw: &str) -> String {
    let trimmed = raw.trim().trim_end_matches('/');
    if let Ok(mut parsed) = tauri::Url::parse(trimmed) {
        if parsed
            .host_str()
            .is_some_and(|h| h.eq_ignore_ascii_case("localhost"))
            && parsed.set_host(Some("127.0.0.1")).is_ok()
        {
            return parsed.as_str().trim_end_matches('/').to_string();
        }
    }
    trimmed.to_string()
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

pub fn percent_encode_query_value(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for byte in raw.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            out.push(byte as char);
        } else {
            out.push('%');
            const HEX: &[u8; 16] = b"0123456789ABCDEF";
            out.push(HEX[(byte >> 4) as usize] as char);
            out.push(HEX[(byte & 0x0F) as usize] as char);
        }
    }
    out
}

pub fn build_overlay_url(base_url: &str, auth_token: Option<&str>) -> String {
    let normalized = normalize_base_url(base_url);
    match auth_token.filter(|t| !t.is_empty()) {
        Some(tok) => format!("{normalized}/?token={}", percent_encode_query_value(tok)),
        None => format!("{normalized}/"),
    }
}

pub fn is_safe_browser_url(url: &str) -> bool {
    if url.chars().any(|c| {
        c.is_control()
            || matches!(
                c,
                '"' | '\'' | '`' | '|' | ';' | '<' | '>' | '^' | '\\' | '\r' | '\n' | '\0'
            )
    }) {
        return false;
    }
    let Ok(parsed) = tauri::Url::parse(url) else {
        return false;
    };
    matches!(parsed.scheme(), "http" | "https") && parsed.host_str().is_some()
}

fn probe_endpoint(agent: &ureq::Agent, url: &str, auth_token: Option<&str>) -> Result<bool, bool> {
    let mut req = agent.get(url);
    if let Some(token) = auth_token.filter(|t| !t.is_empty()) {
        req = req.set("Authorization", &format!("Bearer {token}"));
    }
    match req.call() {
        Ok(resp) => Ok(resp.status() == 200),
        // Server responded with HTTP error (e.g. 404 on older builds); signal fallback allowed.
        Err(ureq::Error::Status(_, _)) => Err(true),
        // Transport error (connection refused / timeout); skip fallback probe.
        Err(ureq::Error::Transport(_)) => Err(false),
    }
}

/// Probes `/api/health` first (falling back to `/api/status` on HTTP status mismatch)
/// using a single reused `ureq::Agent`.
pub fn is_server_ready_with_agent(
    agent: &ureq::Agent,
    base_url: &str,
    auth_token: Option<&str>,
) -> bool {
    let normalized = normalize_base_url(base_url);
    let health_url = format!("{normalized}/api/health");
    match probe_endpoint(agent, &health_url, auth_token) {
        Ok(true) => return true,
        Ok(false) | Err(true) => {}
        Err(false) => return false,
    }
    let status_url = format!("{normalized}/api/status");
    matches!(probe_endpoint(agent, &status_url, auth_token), Ok(true))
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

fn spawn_sidecar_process(app: &AppHandle, base_url: &str, auth_token: Option<&str>) -> Option<Child> {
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

fn navigate_on_main_thread(app: &AppHandle, base_url: &str, auth_token: Option<&str>) {
    let target = build_overlay_url(base_url, auth_token);
    let Ok(parsed) = tauri::Url::parse(&target) else {
        eprintln!("[exile-mcp-desktop] Invalid overlay URL: {target}");
        return;
    };
    let app_for_nav = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(window) = app_for_nav.get_webview_window("main") {
            let _ = window.navigate(parsed);
        }
    });
}

/// Probes/spawns the local companion server entirely off the main thread, waits until
/// it accepts requests, and navigates the main webview on the main thread.
pub fn start_sidecar_and_navigate(
    app: AppHandle,
    sidecar: Arc<Mutex<SidecarGuard>>,
    stop_flag: Arc<AtomicBool>,
    base_url: String,
    auth_token: Option<String>,
) {
    let normalized = normalize_base_url(&base_url);
    thread::Builder::new()
        .name("exile-mcp-connect".to_string())
        .spawn(move || {
            let agent = ureq::AgentBuilder::new()
                .timeout(Duration::from_millis(600))
                .build();

            if is_server_ready_with_agent(&agent, &normalized, auth_token.as_deref()) {
                eprintln!("[exile-mcp-desktop] Existing overlay server detected at {normalized}");
                navigate_on_main_thread(&app, &normalized, auth_token.as_deref());
                return;
            }

            if stop_flag.load(Ordering::Relaxed) {
                return;
            }

            if let Some(mut child) = spawn_sidecar_process(&app, &normalized, auth_token.as_deref())
            {
                if stop_flag.load(Ordering::Relaxed) {
                    let _ = child.kill();
                    let _ = child.wait();
                    return;
                }
                if let Ok(mut guard) = sidecar.lock() {
                    guard.set_child(child);
                }
            }

            let deadline = Instant::now() + Duration::from_secs(20);
            while Instant::now() < deadline && !stop_flag.load(Ordering::Relaxed) {
                if is_server_ready_with_agent(&agent, &normalized, auth_token.as_deref()) {
                    navigate_on_main_thread(&app, &normalized, auth_token.as_deref());
                    return;
                }
                thread::sleep(Duration::from_millis(150));
            }
            if !stop_flag.load(Ordering::Relaxed) {
                eprintln!(
                    "[exile-mcp-desktop] Timed out waiting for overlay server at {normalized}"
                );
            }
        })
        .expect("failed to spawn overlay connect thread");
}

pub fn open_in_browser(url: &str) {
    if !is_safe_browser_url(url) {
        eprintln!("[exile-mcp-desktop] Refusing to open unsafe URL in browser");
        return;
    }
    let Ok(parsed) = tauri::Url::parse(url) else {
        eprintln!("[exile-mcp-desktop] Refusing to open unparseable URL in browser");
        return;
    };
    let safe_url = parsed.as_str();
    #[cfg(target_os = "windows")]
    {
        let mut cmd = Command::new("rundll32.exe");
        cmd.args(["url.dll,FileProtocolHandler", safe_url]);
        configure_hidden(&mut cmd);
        let _ = cmd.spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = Command::new("open").arg(safe_url).spawn();
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = Command::new("xdg-open").arg(safe_url).spawn();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_localhost_to_ipv4_loopback() {
        assert_eq!(
            normalize_base_url("http://localhost:4320/"),
            "http://127.0.0.1:4320"
        );
        assert_eq!(
            normalize_base_url("http://LOCALHOST:5000"),
            "http://127.0.0.1:5000"
        );
        assert_eq!(
            normalize_base_url("http://127.0.0.1:4320/"),
            "http://127.0.0.1:4320"
        );
    }

    #[test]
    fn percent_encodes_query_values() {
        assert_eq!(percent_encode_query_value("abc-123_456.789~"), "abc-123_456.789~");
        assert_eq!(
            percent_encode_query_value("tok&next=1 space/slash%20"),
            "tok%26next%3D1%20space%2Fslash%2520"
        );
    }

    #[test]
    fn builds_overlay_url_with_encoded_token() {
        assert_eq!(
            build_overlay_url("http://127.0.0.1:4320/", None),
            "http://127.0.0.1:4320/"
        );
        assert_eq!(
            build_overlay_url("http://localhost:4320", Some("a&b=c")),
            "http://127.0.0.1:4320/?token=a%26b%3Dc"
        );
    }

    #[test]
    fn validates_safe_browser_urls() {
        assert!(is_safe_browser_url("http://127.0.0.1:4320/"));
        assert!(is_safe_browser_url("http://127.0.0.1:4320/?token=a%26b%3Dc"));
        assert!(is_safe_browser_url("https://example.com/path?a=1&b=2"));

        assert!(!is_safe_browser_url("file:///C:/Windows/System32/calc.exe"));
        assert!(!is_safe_browser_url("javascript:alert(1)"));
        assert!(!is_safe_browser_url("http://127.0.0.1:4320/?x=\"calc\""));
        assert!(!is_safe_browser_url("http://127.0.0.1:4320/?x=1|calc"));
        assert!(!is_safe_browser_url("http://127.0.0.1:4320/?x=1^&calc"));
        assert!(!is_safe_browser_url("http://127.0.0.1:4320/?x=1;ls"));
        assert!(!is_safe_browser_url("not-a-url"));
    }
}
