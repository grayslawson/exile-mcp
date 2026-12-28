use std::fmt::Write as _;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::Duration;

use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

const MAX_ITEM_BYTES: usize = 64 * 1024;
#[cfg(windows)]
const POLL_INTERVAL: Duration = Duration::from_millis(60);
#[cfg(not(windows))]
const POLL_INTERVAL: Duration = Duration::from_millis(200);
const HTTP_TIMEOUT: Duration = Duration::from_secs(6);
#[cfg(windows)]
const MAX_LOCK_RETRIES: u8 = 5;

const LOCALIZED_ITEM_CLASS_LABELS: &[&str] = &[
    "item class",
    "物品类别",
    "物品種類",
    "アイテムクラス",
    "아이템 종류",
    "класс предмета",
    "ประเภทไอเทม",
    "ประเภทไอเท็ม",
    "คลาสไอเทม",
    "classe do item",
    "gegenstandsklasse",
    "classe d'objet",
    "clase de objeto",
];

const LOCALIZED_RARITY_LABELS: &[&str] = &[
    "rarity",
    "稀有度",
    "レアリティ",
    "희귀도",
    "редкость",
    "ความหายาก",
    "raridade",
    "seltenheit",
    "rareté",
    "rareza",
    "rzadkość",
];

/// Extracts and normalizes the label before `:` or `：` on a tooltip header line.
fn extract_header_label(line: &str) -> Option<String> {
    let trimmed = line.trim();
    let (raw_label, raw_value) = trimmed
        .split_once(':')
        .or_else(|| trimmed.split_once('：'))?;
    let label = raw_label.trim();
    if label.is_empty() || label.chars().count() > 48 || raw_value.trim().is_empty() {
        return None;
    }
    let normalized = label
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    Some(normalized)
}

/// Detects English and localized Path of Exile 2 item tooltips copied via Ctrl+C.
/// Matches `apps/overlay/launch-overlay.py` and `src/crafting/parser.ts`.
pub fn looks_like_poe2_item(text: &str) -> bool {
    if text.is_empty() || text.len() > MAX_ITEM_BYTES {
        return false;
    }
    let lines: Vec<&str> = text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect();
    if lines.len() < 3 {
        return false;
    }
    let Some(first_label) = extract_header_label(lines[0]) else {
        return false;
    };
    if !LOCALIZED_ITEM_CLASS_LABELS.contains(&first_label.as_str()) {
        return false;
    }
    let rarity_window_end = lines.len().min(6);
    let has_rarity = lines[1..rarity_window_end].iter().any(|line| {
        extract_header_label(line)
            .map(|label| LOCALIZED_RARITY_LABELS.contains(&label.as_str()))
            .unwrap_or(false)
    });
    let has_separator = lines[1..].iter().any(|line| line.starts_with("--------"));
    has_rarity && has_separator
}

pub fn sha256_hex(text: &str) -> String {
    let digest = Sha256::digest(text.as_bytes());
    let mut hex = String::with_capacity(64);
    for byte in digest {
        let _ = write!(&mut hex, "{byte:02x}");
    }
    hex
}

pub fn post_json(
    agent: &ureq::Agent,
    endpoint: &str,
    auth_token: Option<&str>,
    body: serde_json::Value,
) -> bool {
    let mut req = agent.post(endpoint).set("Content-Type", "application/json");
    if let Some(token) = auth_token.filter(|t| !t.is_empty()) {
        req = req.set("Authorization", &format!("Bearer {token}"));
    }
    match req.send_json(body) {
        Ok(resp) => resp.status() < 400,
        Err(err) => {
            eprintln!("[exile-mcp-desktop] POST {endpoint} failed: {err}");
            false
        }
    }
}

/// Shows the overlay window on the main thread without stealing focus from PoE 2.
pub fn show_overlay_no_activate(app: &AppHandle) {
    let app_handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let Some(window) = app_handle.get_webview_window("main") else {
            return;
        };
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
    });
}

#[cfg(windows)]
#[inline]
fn clipboard_sequence_number() -> u32 {
    unsafe { windows_sys::Win32::System::DataExchange::GetClipboardSequenceNumber() }
}

/// Starts a strictly passive, GGG ToS-safe background clipboard watcher thread
/// plus a decoupled latest-wins HTTP worker thread so rapid Ctrl+C never stalls.
/// Returns the wake handle for the worker slot so shutdown can wake it immediately.
pub fn start_clipboard_watcher(
    app: AppHandle,
    stop_flag: Arc<AtomicBool>,
    base_url: String,
    auth_token: Option<String>,
) -> Arc<(Mutex<Option<String>>, Condvar)> {
    let slot: Arc<(Mutex<Option<String>>, Condvar)> = Arc::new((Mutex::new(None), Condvar::new()));

    // Dedicated HTTP dispatch worker (latest-wins).
    let worker_slot = Arc::clone(&slot);
    let worker_stop = Arc::clone(&stop_flag);
    thread::Builder::new()
        .name("exile-mcp-inspect-worker".to_string())
        .spawn(move || {
            let agent = ureq::AgentBuilder::new().timeout(HTTP_TIMEOUT).build();
            let inspect_url = format!("{}/api/inspect", base_url.trim_end_matches('/'));
            let (lock, cvar) = &*worker_slot;

            loop {
                let next_text = {
                    let mut guard = match lock.lock() {
                        Ok(g) => g,
                        Err(e) => e.into_inner(),
                    };
                    while guard.is_none() && !worker_stop.load(Ordering::Relaxed) {
                        let (g, _) = match cvar.wait_timeout(guard, Duration::from_millis(250)) {
                            Ok(res) => res,
                            Err(e) => e.into_inner(),
                        };
                        guard = g;
                    }
                    if worker_stop.load(Ordering::Relaxed) {
                        break;
                    }
                    guard.take()
                };

                if let Some(raw_text) = next_text {
                    let payload = serde_json::json!({
                        "rawText": raw_text,
                        "broadcast": true,
                        "source": "clipboard",
                        "progressive": true
                    });
                    let _ = post_json(&agent, &inspect_url, auth_token.as_deref(), payload);
                }
            }
        })
        .expect("failed to spawn inspect worker thread");

    // Fast clipboard watcher thread.
    let watcher_slot = Arc::clone(&slot);
    thread::Builder::new()
        .name("exile-mcp-clipboard".to_string())
        .spawn(move || {
            let mut clipboard: Option<arboard::Clipboard> = None;
            let mut last_hash: Option<String> = None;
            #[cfg(windows)]
            let mut last_seq: Option<u32> = None;
            #[cfg(windows)]
            let mut pending_seq: Option<(u32, u8)> = None;

            while !stop_flag.load(Ordering::Relaxed) {
                #[cfg(windows)]
                let current_seq = {
                    let seq = clipboard_sequence_number();
                    if seq == 0 || last_seq == Some(seq) {
                        thread::sleep(POLL_INTERVAL);
                        continue;
                    }
                    seq
                };

                if clipboard.is_none() {
                    clipboard = arboard::Clipboard::new().ok();
                }

                let read_result = match clipboard.as_mut() {
                    Some(cb) => cb.get_text(),
                    None => {
                        thread::sleep(POLL_INTERVAL);
                        continue;
                    }
                };

                match read_result {
                    Ok(text) => {
                        #[cfg(windows)]
                        {
                            last_seq = Some(current_seq);
                            pending_seq = None;
                        }
                        if looks_like_poe2_item(&text) {
                            let digest = sha256_hex(&text);
                            if last_hash.as_deref() != Some(digest.as_str()) {
                                // Commit hash BEFORE HTTP dispatch to prevent retry storms.
                                last_hash = Some(digest);

                                // Show overlay immediately without stealing focus from PoE 2.
                                show_overlay_no_activate(&app);

                                // Overwrite any stale pending item (latest-wins).
                                let (lock, cvar) = &*watcher_slot;
                                if let Ok(mut guard) = lock.lock() {
                                    *guard = Some(text);
                                    cvar.notify_one();
                                }
                            }
                        }
                    }
                    Err(arboard::Error::ContentNotAvailable)
                    | Err(arboard::Error::ConversionFailure) => {
                        // Non-text clipboard contents (e.g., screenshot); stop retrying this seq.
                        #[cfg(windows)]
                        {
                            last_seq = Some(current_seq);
                            pending_seq = None;
                        }
                    }
                    Err(_) => {
                        // Transient clipboard contention (e.g., PoE 2 finishing Ctrl+C).
                        // Retry briefly, then commit sequence number to avoid lock spinning.
                        #[cfg(windows)]
                        {
                            let retries = match pending_seq {
                                Some((seq, count)) if seq == current_seq => count + 1,
                                _ => 1,
                            };
                            if retries >= MAX_LOCK_RETRIES {
                                last_seq = Some(current_seq);
                                pending_seq = None;
                            } else {
                                pending_seq = Some((current_seq, retries));
                            }
                        }
                    }
                }

                thread::sleep(POLL_INTERVAL);
            }
        })
        .expect("failed to spawn clipboard watcher thread");

    slot
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_english_and_localized_poe2_tooltips() {
        let english = "\
Item Class: Bows
Rarity: Rare
Storm Bite
Recurve Bow
--------
Physical Damage: 40-80
--------
Item Level: 78";
        assert!(looks_like_poe2_item(english));

        let zh = "\
物品类别: 弓
稀有度: 稀有
风暴之咬
--------
物品等级: 80";
        assert!(looks_like_poe2_item(zh));

        let ja = "\
アイテムクラス: 弓
レアリティ: レア
嵐の牙
--------
アイテムレベル: 80";
        assert!(looks_like_poe2_item(ja));

        assert!(!looks_like_poe2_item("just some clipboard text"));
        assert!(!looks_like_poe2_item("Item Class: Bows\nRarity: Rare\nMissing sep"));
    }

    #[test]
    fn computes_sha256_hex() {
        assert_eq!(
            sha256_hex("hello"),
            "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
        );
    }
}
