mod clipboard;
mod sidecar;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::thread;
use std::time::Duration;

use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, LogicalSize, Manager, PhysicalPosition, Position, RunEvent, Size, State, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

use crate::clipboard::{post_json, show_overlay_no_activate, start_clipboard_watcher};
use crate::sidecar::{
    build_overlay_url, normalize_base_url, open_in_browser, percent_encode_query_value,
    start_sidecar_and_navigate, SidecarGuard,
};

const DEFAULT_OVERLAY_URL: &str = "http://127.0.0.1:4320";
const TABLET_GRID_LABEL: &str = "tablet-grid";
const FULL_WIDTH: f64 = 440.0;
const FULL_HEIGHT: f64 = 720.0;
const COMPACT_WIDTH: f64 = 360.0;
const COMPACT_HEIGHT: f64 = 420.0;
const DOCK_MARGIN_LOGICAL: f64 = 24.0;

#[derive(Default)]
struct BoundShortcuts {
    toggle: Option<(Shortcut, String)>,
    click_through: Option<(Shortcut, String)>,
    ai: Option<(Shortcut, String)>,
    tablet_grid: Option<(Shortcut, String)>,
    tablet_grid_interact: Option<(Shortcut, String)>,
}

struct AppState {
    sidecar: Arc<Mutex<SidecarGuard>>,
    click_through: AtomicBool,
    tablet_grid_click_through: AtomicBool,
    ai_in_flight: AtomicBool,
    watcher_stop: Arc<AtomicBool>,
    clipboard_slot: Mutex<Option<Arc<(Mutex<Option<String>>, Condvar)>>>,
    click_through_item: Mutex<Option<CheckMenuItem<tauri::Wry>>>,
    tablet_grid_interact_item: Mutex<Option<CheckMenuItem<tauri::Wry>>>,
    ai_agent: ureq::Agent,
    base_url: String,
    auth_token: Option<String>,
}

struct ResetFlagOnDrop<'a>(&'a AtomicBool);

impl Drop for ResetFlagOnDrop<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

fn format_shortcut_label(shortcut: &Shortcut) -> String {
    let mut parts: Vec<String> = Vec::new();
    let mods = shortcut.mods;
    if mods.contains(Modifiers::CONTROL) {
        parts.push("Ctrl".to_string());
    }
    if mods.contains(Modifiers::ALT) {
        parts.push("Alt".to_string());
    }
    if mods.contains(Modifiers::SHIFT) {
        parts.push("Shift".to_string());
    }
    if mods.contains(Modifiers::SUPER) {
        parts.push("Super".to_string());
    }
    let key_raw = format!("{:?}", shortcut.key);
    let key = key_raw
        .strip_prefix("Key")
        .or_else(|| key_raw.strip_prefix("Digit"))
        .unwrap_or(&key_raw);
    parts.push(key.to_string());
    parts.join("+")
}

fn build_candidates(env_var: &str, defaults: &[(Modifiers, Code)]) -> Vec<(Shortcut, String)> {
    let mut out = Vec::with_capacity(defaults.len() + 1);
    if let Ok(raw) = std::env::var(env_var) {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            match trimmed.parse::<Shortcut>() {
                Ok(sc) => {
                    let label = format_shortcut_label(&sc);
                    out.push((sc, label));
                }
                Err(err) => {
                    eprintln!(
                        "[exile-mcp-desktop] Invalid {env_var}='{trimmed}': {err}; using defaults"
                    );
                }
            }
        }
    }
    for &(mods, code) in defaults {
        let mods_opt = if mods.is_empty() { None } else { Some(mods) };
        let sc = Shortcut::new(mods_opt, code);
        let label = format_shortcut_label(&sc);
        out.push((sc, label));
    }
    out
}

fn register_first_available(
    gs: &tauri_plugin_global_shortcut::GlobalShortcut<tauri::Wry>,
    action: &str,
    candidates: Vec<(Shortcut, String)>,
    used: &mut Vec<Shortcut>,
) -> Option<(Shortcut, String)> {
    for (sc, label) in candidates {
        if used.contains(&sc) {
            continue;
        }
        match gs.register(sc) {
            Ok(()) => {
                used.push(sc);
                return Some((sc, label));
            }
            Err(err) => {
                eprintln!(
                    "[exile-mcp-desktop] Hotkey '{label}' unavailable for {action}: {err}"
                );
            }
        }
    }
    eprintln!("[exile-mcp-desktop] All hotkey candidates failed for {action}");
    None
}

fn format_menu_label(base: &str, bound: Option<&(Shortcut, String)>) -> String {
    match bound {
        Some((_, label)) => format!("{base} ({label})"),
        None => format!("{base} (unavailable — use tray)"),
    }
}

fn dock_top_right(window: &tauri::WebviewWindow) {
    let monitor = window
        .primary_monitor()
        .ok()
        .flatten()
        .or_else(|| window.current_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        return;
    };
    let scale = monitor.scale_factor();
    let margin = (DOCK_MARGIN_LOGICAL * scale).round() as i32;
    let win_w = window
        .outer_size()
        .map(|s| s.width as i32)
        .unwrap_or_else(|_| (FULL_WIDTH * scale).round() as i32);
    let pos = monitor.position();
    let size = monitor.size();
    let x = pos.x + size.width as i32 - win_w - margin;
    let y = pos.y + margin;
    let _ = window.set_position(Position::Physical(PhysicalPosition::new(x, y)));
}

fn toggle_overlay_visibility(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let is_visible = window.is_visible().unwrap_or(false);
    if is_visible {
        let _ = window.hide();
    } else {
        let click_through = app
            .state::<AppState>()
            .click_through
            .load(Ordering::Relaxed);
        if click_through {
            show_overlay_no_activate(app);
        } else {
            let _ = window.show();
            let _ = window.set_focus();
        }
    }
}

fn apply_click_through(app: &AppHandle, enabled: bool) {
    let state = app.state::<AppState>();
    state.click_through.store(enabled, Ordering::Relaxed);
    if let Some(window) = app.get_webview_window("main") {
        if let Err(err) = window.set_ignore_cursor_events(enabled) {
            eprintln!("[exile-mcp-desktop] set_ignore_cursor_events({enabled}) failed: {err}");
        }
    }
    if let Ok(guard) = state.click_through_item.lock() {
        if let Some(item) = guard.as_ref() {
            let _ = item.set_checked(enabled);
        }
    };
}

fn toggle_click_through(app: &AppHandle) {
    let next = !app
        .state::<AppState>()
        .click_through
        .load(Ordering::Relaxed);
    apply_click_through(app, next);
}

fn tablet_grid_url(base_url: &str, auth_token: Option<&str>) -> String {
    let base = normalize_base_url(base_url);
    match auth_token.filter(|t| !t.is_empty()) {
        Some(tok) => format!("{base}/tablet-grid?token={}", percent_encode_query_value(tok)),
        None => format!("{base}/tablet-grid"),
    }
}

fn show_window_no_activate(window: &tauri::WebviewWindow) {
    #[cfg(windows)]
    {
        if let Ok(hwnd) = window.hwnd() {
            unsafe {
                windows_sys::Win32::UI::WindowsAndMessaging::ShowWindow(
                    hwnd.0 as windows_sys::Win32::Foundation::HWND,
                    windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNOACTIVATE,
                );
            }
            return;
        }
    }
    let _ = window.show();
}

fn ensure_tablet_grid_window(app: &AppHandle) -> Option<tauri::WebviewWindow> {
    if let Some(window) = app.get_webview_window(TABLET_GRID_LABEL) {
        return Some(window);
    }
    let state = app.state::<AppState>();
    let target = tablet_grid_url(&state.base_url, state.auth_token.as_deref());
    let parsed = match tauri::Url::parse(&target) {
        Ok(url) => url,
        Err(err) => {
            eprintln!("[exile-mcp-desktop] Invalid tablet-grid URL '{target}': {err}");
            return None;
        }
    };
    let click_through = state.tablet_grid_click_through.load(Ordering::Relaxed);
    match WebviewWindowBuilder::new(app, TABLET_GRID_LABEL, WebviewUrl::External(parsed))
        .title("ExileMCP Tablet Grid")
        .transparent(true)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .maximized(true)
        .shadow(false)
        .build()
    {
        Ok(window) => {
            if let Err(err) = window.set_ignore_cursor_events(click_through) {
                eprintln!(
                    "[exile-mcp-desktop] tablet-grid set_ignore_cursor_events({click_through}) failed: {err}"
                );
            }
            Some(window)
        }
        Err(err) => {
            eprintln!("[exile-mcp-desktop] Failed to create tablet-grid window: {err}");
            None
        }
    }
}

fn toggle_tablet_grid_visibility(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(TABLET_GRID_LABEL) {
        let is_visible = window.is_visible().unwrap_or(false);
        if is_visible {
            let _ = window.hide();
        } else {
            let click_through = app
                .state::<AppState>()
                .tablet_grid_click_through
                .load(Ordering::Relaxed);
            if click_through {
                show_window_no_activate(&window);
            } else {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }
        return;
    }
    if let Some(window) = ensure_tablet_grid_window(app) {
        let click_through = app
            .state::<AppState>()
            .tablet_grid_click_through
            .load(Ordering::Relaxed);
        if click_through {
            show_window_no_activate(&window);
        } else {
            let _ = window.show();
            let _ = window.set_focus();
        }
    }
}

fn toggle_tablet_grid_interact(app: &AppHandle) {
    let state = app.state::<AppState>();
    let next_click_through = !state.tablet_grid_click_through.load(Ordering::Relaxed);
    state
        .tablet_grid_click_through
        .store(next_click_through, Ordering::Relaxed);
    let interactive = !next_click_through;

    let window = app.get_webview_window(TABLET_GRID_LABEL).or_else(|| {
        if interactive {
            ensure_tablet_grid_window(app)
        } else {
            None
        }
    });

    if let Some(win) = window {
        if let Err(err) = win.set_ignore_cursor_events(next_click_through) {
            eprintln!(
                "[exile-mcp-desktop] tablet-grid set_ignore_cursor_events({next_click_through}) failed: {err}"
            );
        }
        if interactive {
            let _ = win.show();
            let _ = win.set_focus();
        }
    }
    if let Ok(guard) = state.tablet_grid_interact_item.lock() {
        if let Some(item) = guard.as_ref() {
            let _ = item.set_checked(interactive);
        }
    };
}

fn trigger_ai_advice(app: &AppHandle) {
    let state = app.state::<AppState>();
    if state
        .ai_in_flight
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return;
    }

    let endpoint = format!("{}/api/ai/advise", state.base_url.trim_end_matches('/'));
    let auth_token = state.auth_token.clone();
    let agent = state.ai_agent.clone();
    let app_handle = app.clone();

    thread::spawn(move || {
        let state = app_handle.state::<AppState>();
        let _reset = ResetFlagOnDrop(&state.ai_in_flight);
        let payload = serde_json::json!({ "forceRefresh": false });
        if post_json(&agent, &endpoint, auth_token.as_deref(), payload) {
            show_overlay_no_activate(&app_handle);
        }
    });
}

#[tauri::command]
fn hide_overlay(app: AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
}

#[tauri::command]
fn set_click_through(app: AppHandle, state: State<'_, AppState>, enabled: bool) {
    let _ = &state;
    apply_click_through(&app, enabled);
}

#[tauri::command]
fn set_compact_mode(app: AppHandle, compact: bool) {
    if let Some(window) = app.get_webview_window("main") {
        let (w, h) = if compact {
            (COMPACT_WIDTH, COMPACT_HEIGHT)
        } else {
            (FULL_WIDTH, FULL_HEIGHT)
        };
        let _ = window.set_size(Size::Logical(LogicalSize::new(w, h)));
    }
}

fn shutdown(app: &AppHandle) {
    if let Some(state) = app.try_state::<AppState>() {
        state.watcher_stop.store(true, Ordering::Relaxed);
        if let Ok(guard) = state.clipboard_slot.lock() {
            if let Some(slot) = guard.as_ref() {
                slot.1.notify_all();
            }
        }
        if let Ok(mut guard) = state.sidecar.lock() {
            guard.stop();
        }
    }
}

pub fn run() {
    let base_url = std::env::var("EXILE_MCP_OVERLAY_URL")
        .ok()
        .map(|s| normalize_base_url(&s))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| DEFAULT_OVERLAY_URL.to_string());
    let auth_token = std::env::var("EXILE_MCP_OVERLAY_TOKEN")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let bound_shortcuts = Arc::new(OnceLock::<BoundShortcuts>::new());
    let handler_shortcuts = Arc::clone(&bound_shortcuts);

    let sidecar = Arc::new(Mutex::new(SidecarGuard::empty()));
    let watcher_stop = Arc::new(AtomicBool::new(false));
    let ai_agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(20))
        .build();

    let app_state = AppState {
        sidecar: Arc::clone(&sidecar),
        click_through: AtomicBool::new(false),
        tablet_grid_click_through: AtomicBool::new(true),
        ai_in_flight: AtomicBool::new(false),
        watcher_stop: Arc::clone(&watcher_stop),
        clipboard_slot: Mutex::new(None),
        click_through_item: Mutex::new(None),
        tablet_grid_interact_item: Mutex::new(None),
        ai_agent,
        base_url: base_url.clone(),
        auth_token: auth_token.clone(),
    };

    let app = tauri::Builder::default()
        .manage(app_state)
        .invoke_handler(tauri::generate_handler![
            hide_overlay,
            set_click_through,
            set_compact_mode
        ])
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    let Some(bound) = handler_shortcuts.get() else {
                        return;
                    };
                    if bound.toggle.as_ref().is_some_and(|(sc, _)| sc == shortcut) {
                        toggle_overlay_visibility(app);
                    } else if bound
                        .click_through
                        .as_ref()
                        .is_some_and(|(sc, _)| sc == shortcut)
                    {
                        toggle_click_through(app);
                    } else if bound.ai.as_ref().is_some_and(|(sc, _)| sc == shortcut) {
                        trigger_ai_advice(app);
                    } else if bound
                        .tablet_grid
                        .as_ref()
                        .is_some_and(|(sc, _)| sc == shortcut)
                    {
                        toggle_tablet_grid_visibility(app);
                    } else if bound
                        .tablet_grid_interact
                        .as_ref()
                        .is_some_and(|(sc, _)| sc == shortcut)
                    {
                        toggle_tablet_grid_interact(app);
                    }
                })
                .build(),
        )
        .setup(move |app| {
            let handle = app.handle().clone();

            // Dock overlay near top-right edge of the primary monitor (24px margin).
            if let Some(window) = app.get_webview_window("main") {
                dock_top_right(&window);
            }

            // Register native global hotkeys using ordered fallback chains + env overrides.
            let gs = app.global_shortcut();
            let mut used: Vec<Shortcut> = Vec::new();
            let toggle = register_first_available(
                gs,
                "toggle overlay",
                build_candidates(
                    "EXILE_MCP_TOGGLE_HOTKEY",
                    &[
                        (Modifiers::ALT | Modifiers::SHIFT, Code::KeyE),
                        (Modifiers::CONTROL | Modifiers::ALT, Code::KeyO),
                        (Modifiers::CONTROL | Modifiers::SHIFT, Code::KeyO),
                        (Modifiers::empty(), Code::F9),
                    ],
                ),
                &mut used,
            );
            let click_through = register_first_available(
                gs,
                "click-through mini-HUD",
                build_candidates(
                    "EXILE_MCP_CLICKTHROUGH_HOTKEY",
                    &[
                        (Modifiers::ALT | Modifiers::SHIFT, Code::KeyL),
                        (Modifiers::CONTROL | Modifiers::ALT, Code::KeyL),
                    ],
                ),
                &mut used,
            );
            let ai = register_first_available(
                gs,
                "AI advice",
                build_candidates(
                    "EXILE_MCP_AI_HOTKEY",
                    &[
                        (Modifiers::ALT | Modifiers::SHIFT, Code::KeyA),
                        (Modifiers::CONTROL | Modifiers::ALT, Code::KeyA),
                        (Modifiers::CONTROL | Modifiers::SHIFT, Code::KeyA),
                    ],
                ),
                &mut used,
            );
            let tablet_grid = register_first_available(
                gs,
                "tablet grid overlay",
                build_candidates(
                    "EXILE_MCP_TABLET_GRID_HOTKEY",
                    &[
                        (Modifiers::CONTROL | Modifiers::SHIFT, Code::KeyT),
                        (Modifiers::ALT | Modifiers::SHIFT, Code::KeyT),
                        (Modifiers::CONTROL | Modifiers::ALT, Code::KeyT),
                    ],
                ),
                &mut used,
            );
            let tablet_grid_interact = register_first_available(
                gs,
                "tablet grid calibrate/interact",
                build_candidates(
                    "EXILE_MCP_TABLET_CALIBRATE_HOTKEY",
                    &[
                        (Modifiers::CONTROL | Modifiers::SHIFT, Code::KeyG),
                        (Modifiers::ALT | Modifiers::SHIFT, Code::KeyG),
                        (Modifiers::CONTROL | Modifiers::ALT, Code::KeyG),
                    ],
                ),
                &mut used,
            );

            let bound = BoundShortcuts {
                toggle,
                click_through,
                ai,
                tablet_grid,
                tablet_grid_interact,
            };

            let toggle_label = format_menu_label("Toggle Overlay", bound.toggle.as_ref());
            let click_through_label = format_menu_label(
                "Toggle Click-Through Mini-HUD",
                bound.click_through.as_ref(),
            );
            let tablet_grid_label =
                format_menu_label("Toggle Tablet Grid", bound.tablet_grid.as_ref());
            let tablet_grid_interact_label = format_menu_label(
                "Calibrate / Interact Tablet Grid",
                bound.tablet_grid_interact.as_ref(),
            );
            let ai_label = format_menu_label("Trigger AI Advice", bound.ai.as_ref());
            let tooltip = match bound.toggle.as_ref() {
                Some((_, label)) => format!("ExileMCP Overlay ({label})"),
                None => "ExileMCP Overlay (hotkey unavailable — use tray)".to_string(),
            };

            let _ = bound_shortcuts.set(bound);

            // Build native System Tray menu.
            let toggle_item =
                MenuItem::with_id(app, "toggle_overlay", toggle_label, true, None::<&str>)?;
            let click_through_item = CheckMenuItem::with_id(
                app,
                "toggle_click_through",
                click_through_label,
                true,
                false,
                None::<&str>,
            )?;
            let tablet_grid_item = MenuItem::with_id(
                app,
                "toggle_tablet_grid",
                tablet_grid_label,
                true,
                None::<&str>,
            )?;
            let tablet_grid_interact_item = CheckMenuItem::with_id(
                app,
                "toggle_tablet_grid_interact",
                tablet_grid_interact_label,
                true,
                false,
                None::<&str>,
            )?;
            let ai_item = MenuItem::with_id(app, "trigger_ai", ai_label, true, None::<&str>)?;
            let open_browser_item = MenuItem::with_id(
                app,
                "open_browser",
                "Open in Browser (GFN/Local)",
                true,
                None::<&str>,
            )?;
            let separator = PredefinedMenuItem::separator(app)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;

            if let Ok(mut guard) = app.state::<AppState>().click_through_item.lock() {
                *guard = Some(click_through_item.clone());
            }
            if let Ok(mut guard) = app.state::<AppState>().tablet_grid_interact_item.lock() {
                *guard = Some(tablet_grid_interact_item.clone());
            }

            let tray_menu = Menu::with_items(
                app,
                &[
                    &toggle_item,
                    &click_through_item,
                    &tablet_grid_item,
                    &tablet_grid_interact_item,
                    &ai_item,
                    &open_browser_item,
                    &separator,
                    &quit_item,
                ],
            )?;

            let mut tray_builder = TrayIconBuilder::with_id("exile-mcp-tray")
                .menu(&tray_menu)
                .tooltip(tooltip)
                .show_menu_on_left_click(false)
                .on_menu_event(move |app, event| match event.id().as_ref() {
                    "toggle_overlay" => toggle_overlay_visibility(app),
                    "toggle_click_through" => toggle_click_through(app),
                    "toggle_tablet_grid" => toggle_tablet_grid_visibility(app),
                    "toggle_tablet_grid_interact" => toggle_tablet_grid_interact(app),
                    "trigger_ai" => trigger_ai_advice(app),
                    "open_browser" => {
                        let state = app.state::<AppState>();
                        let url = build_overlay_url(&state.base_url, state.auth_token.as_deref());
                        open_in_browser(&url);
                    }
                    "quit" => {
                        shutdown(app);
                        app.exit(0);
                    }
                    _ => {}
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

            // Probe/spawn sidecar and navigate off the main thread for instant startup.
            start_sidecar_and_navigate(
                handle.clone(),
                Arc::clone(&sidecar),
                Arc::clone(&watcher_stop),
                base_url.clone(),
                auth_token.clone(),
            );

            // Start passive ToS-safe Ctrl+C clipboard watcher (sequence-gated + latest-wins worker).
            let slot = start_clipboard_watcher(handle, Arc::clone(&watcher_stop), base_url, auth_token);
            if let Ok(mut guard) = app.state::<AppState>().clipboard_slot.lock() {
                *guard = Some(slot);
            }

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building ExileMCP desktop application");

    app.run(|app_handle, event| {
        if matches!(event, RunEvent::Exit) {
            shutdown(app_handle);
        }
    });
}
