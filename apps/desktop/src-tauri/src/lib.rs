mod clipboard;
mod sidecar;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, RunEvent};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

use crate::clipboard::{post_json, start_clipboard_watcher};
use crate::sidecar::{open_in_browser, spawn_sidecar, wait_and_navigate, SidecarGuard};

const DEFAULT_OVERLAY_URL: &str = "http://127.0.0.1:4320";

struct AppState {
    sidecar: Mutex<SidecarGuard>,
    click_through: AtomicBool,
    auto_hide_outside_game: AtomicBool,
    user_hidden: AtomicBool,
    watcher_stop: Arc<AtomicBool>,
    base_url: String,
    auth_token: Option<String>,
}

#[cfg(target_os = "windows")]
fn foreground_window_title() -> Option<String> {
    #[link(name = "user32")]
    extern "system" {
        fn GetForegroundWindow() -> isize;
        fn GetWindowTextW(hwnd: isize, lp_string: *mut u16, n_max_count: i32) -> i32;
    }
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd == 0 {
            return None;
        }
        let mut buf = [0u16; 256];
        let len = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
        if len <= 0 {
            return None;
        }
        Some(String::from_utf16_lossy(&buf[..len as usize]))
    }
}

#[cfg(not(target_os = "windows"))]
fn foreground_window_title() -> Option<String> {
    None
}

fn is_game_or_overlay_title(title: &str) -> bool {
    let lower = title.to_lowercase();
    lower.contains("path of exile")
        || lower.contains("geforce now")
        || lower.contains("exilemcp")
}

fn start_game_focus_watcher(app: AppHandle, stop: Arc<AtomicBool>) {
    #[cfg(target_os = "windows")]
    thread::spawn(move || {
        while !stop.load(Ordering::Relaxed) {
            thread::sleep(Duration::from_millis(400));
            let Some(state) = app.try_state::<AppState>() else {
                break;
            };
            if !state.auto_hide_outside_game.load(Ordering::Relaxed)
                || state.user_hidden.load(Ordering::Relaxed)
            {
                continue;
            }
            let Some(window) = app.get_webview_window("main") else {
                continue;
            };
            let focused_on_game = foreground_window_title()
                .map(|t| is_game_or_overlay_title(&t))
                .unwrap_or(false);
            let visible = window.is_visible().unwrap_or(false);
            if focused_on_game && !visible {
                let _ = window.show();
            } else if !focused_on_game && visible {
                let _ = window.hide();
            }
        }
    });
    #[cfg(not(target_os = "windows"))]
    let _ = (app, stop);
}

fn toggle_overlay_visibility(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let state = app.state::<AppState>();
    let is_visible = window.is_visible().unwrap_or(false);
    if is_visible {
        state.user_hidden.store(true, Ordering::Relaxed);
        let _ = window.hide();
    } else {
        state.user_hidden.store(false, Ordering::Relaxed);
        let _ = window.show();
        if !state.click_through.load(Ordering::Relaxed) {
            let _ = window.set_focus();
        }
    }
}

fn toggle_auto_hide_outside_game(app: &AppHandle, menu_item: &CheckMenuItem<tauri::Wry>) {
    let state = app.state::<AppState>();
    let next = !state.auto_hide_outside_game.load(Ordering::Relaxed);
    state.auto_hide_outside_game.store(next, Ordering::Relaxed);
    let _ = menu_item.set_checked(next);
    if !next && !state.user_hidden.load(Ordering::Relaxed) {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
        }
    }
}

fn toggle_click_through(app: &AppHandle, menu_item: &CheckMenuItem<tauri::Wry>) {
    let state = app.state::<AppState>();
    let next = !state.click_through.load(Ordering::Relaxed);
    state.click_through.store(next, Ordering::Relaxed);
    if let Some(window) = app.get_webview_window("main") {
        if let Err(err) = window.set_ignore_cursor_events(next) {
            eprintln!("[exile-mcp-desktop] set_ignore_cursor_events({next}) failed: {err}");
        }
    }
    let _ = menu_item.set_checked(next);
}

fn trigger_ai_advice(app: &AppHandle) {
    let state = app.state::<AppState>();
    let endpoint = format!("{}/api/ai/advise", state.base_url.trim_end_matches('/'));
    let auth_token = state.auth_token.clone();
    let app_handle = app.clone();

    thread::spawn(move || {
        let agent = ureq::AgentBuilder::new()
            .timeout(Duration::from_secs(20))
            .build();
        let payload = serde_json::json!({ "forceRefresh": false });
        if post_json(&agent, &endpoint, auth_token.as_deref(), payload) {
            if let Some(window) = app_handle.get_webview_window("main") {
                let _ = window.show();
            }
        }
    });
}

fn shutdown(app: &AppHandle) {
    if let Some(state) = app.try_state::<AppState>() {
        state.watcher_stop.store(true, Ordering::Relaxed);
        if let Ok(mut guard) = state.sidecar.lock() {
            guard.stop();
        }
    }
}

pub fn run() {
    let base_url = std::env::var("EXILE_MCP_OVERLAY_URL")
        .ok()
        .map(|s| s.trim().trim_end_matches('/').to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| DEFAULT_OVERLAY_URL.to_string());
    let auth_token = std::env::var("EXILE_MCP_OVERLAY_TOKEN")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let toggle_shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyO);
    let toggle_fallback_1 = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyO);
    let toggle_fallback_2 = Shortcut::new(None, Code::F9);
    let ai_shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyA);

    let watcher_stop = Arc::new(AtomicBool::new(false));
    let app_state = AppState {
        sidecar: Mutex::new(SidecarGuard::empty()),
        click_through: AtomicBool::new(false),
        auto_hide_outside_game: AtomicBool::new(true),
        user_hidden: AtomicBool::new(false),
        watcher_stop: Arc::clone(&watcher_stop),
        base_url: base_url.clone(),
        auth_token: auth_token.clone(),
    };

    let app = tauri::Builder::default()
        .manage(app_state)
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    if shortcut == &toggle_shortcut
                        || shortcut == &toggle_fallback_1
                        || shortcut == &toggle_fallback_2
                    {
                        toggle_overlay_visibility(app);
                    } else if shortcut == &ai_shortcut {
                        trigger_ai_advice(app);
                    }
                })
                .build(),
        )
        .setup(move |app| {
            let handle = app.handle().clone();

            // Register native global hotkeys with automatic fallback if Ctrl+Shift+O is claimed (e.g. NVIDIA/GFN).
            let gs = app.global_shortcut();
            let toggle_label = if gs.register(toggle_shortcut).is_ok() {
                "Toggle Overlay (Ctrl+Shift+O)"
            } else if gs.register(toggle_fallback_1).is_ok() {
                eprintln!("[exile-mcp-desktop] Ctrl+Shift+O claimed; bound fallback Ctrl+Alt+O");
                "Toggle Overlay (Ctrl+Alt+O)"
            } else if gs.register(toggle_fallback_2).is_ok() {
                eprintln!("[exile-mcp-desktop] Ctrl+Shift+O & Ctrl+Alt+O claimed; bound fallback F9");
                "Toggle Overlay (F9)"
            } else {
                eprintln!("[exile-mcp-desktop] Could not bind toggle hotkey; use tray icon.");
                "Toggle Overlay"
            };
            if let Err(err) = gs.register(ai_shortcut) {
                eprintln!("[exile-mcp-desktop] Failed to register AI hotkey {ai_shortcut:?}: {err}");
            }

            // Build native System Tray menu.
            let toggle_item =
                MenuItem::with_id(app, "toggle_overlay", toggle_label, true, None::<&str>)?;
            let auto_hide_item = CheckMenuItem::with_id(
                app,
                "toggle_auto_hide",
                "Auto-Hide Outside Game",
                true,
                true,
                None::<&str>,
            )?;
            let click_through_item = CheckMenuItem::with_id(
                app,
                "toggle_click_through",
                "Toggle Click-Through Mini-HUD",
                true,
                false,
                None::<&str>,
            )?;
            let ai_item =
                MenuItem::with_id(app, "trigger_ai", "Trigger AI Advice (Ctrl+Shift+A)", true, None::<&str>)?;
            let open_browser_item =
                MenuItem::with_id(app, "open_browser", "Open in Browser (GFN/Local)", true, None::<&str>)?;
            let separator = PredefinedMenuItem::separator(app)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;

            let tray_menu = Menu::with_items(
                app,
                &[
                    &toggle_item,
                    &auto_hide_item,
                    &click_through_item,
                    &ai_item,
                    &open_browser_item,
                    &separator,
                    &quit_item,
                ],
            )?;

            let mut tray_builder = TrayIconBuilder::with_id("exile-mcp-tray")
                .menu(&tray_menu)
                .tooltip("ExileMCP Overlay")
                .show_menu_on_left_click(false)
                .on_menu_event({
                    let click_through_item = click_through_item.clone();
                    let auto_hide_item = auto_hide_item.clone();
                    move |app, event| match event.id().as_ref() {
                        "toggle_overlay" => toggle_overlay_visibility(app),
                        "toggle_auto_hide" => toggle_auto_hide_outside_game(app, &auto_hide_item),
                        "toggle_click_through" => toggle_click_through(app, &click_through_item),
                        "trigger_ai" => trigger_ai_advice(app),
                        "open_browser" => {
                            let state = app.state::<AppState>();
                            let url = match state.auth_token.as_deref() {
                                Some(tok) => format!("{}/?token={tok}", state.base_url),
                                None => state.base_url.clone(),
                            };
                            open_in_browser(&url);
                        }
                        "quit" => {
                            shutdown(app);
                            app.exit(0);
                        }
                        _ => {}
                    }
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        toggle_overlay_visibility(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            tray_builder.build(app)?;

            // Start local `exile-mcp overlay` Node sidecar if port 4320 is not already serving.
            if let Some(child) = spawn_sidecar(&handle, &base_url, auth_token.as_deref()) {
                if let Ok(mut guard) = app.state::<AppState>().sidecar.lock() {
                    guard.set_child(child);
                }
            }

            // Navigate the overlay webview to the live companion server once reachable.
            wait_and_navigate(handle.clone(), base_url.clone(), auth_token.clone());

            // Start passive ToS-safe Ctrl+C clipboard watcher (350ms, SHA-256 dedup).
            start_clipboard_watcher(handle.clone(), Arc::clone(&watcher_stop), base_url, auth_token);

            // Auto-hide overlay when neither Path of Exile 2, GeForce NOW, nor ExileMCP is focused.
            start_game_focus_watcher(handle, Arc::clone(&watcher_stop));

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building ExileMCP desktop application");

    app.run(|app_handle, event| {
        if matches!(event, RunEvent::Exit | RunEvent::ExitRequested { .. }) {
            shutdown(app_handle);
        }
    });
}
