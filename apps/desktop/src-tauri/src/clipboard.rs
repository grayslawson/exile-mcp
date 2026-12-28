use std::fmt::Write as _;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

const MAX_ITEM_BYTES: usize = 64 * 1024;
const POLL_INTERVAL: Duration = Duration::from_millis(350);
const HTTP_TIMEOUT: Duration = Duration::from_secs(12);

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

/// Starts a strictly passive, GGG ToS-safe background clipboard watcher thread.
/// Never injects keys, never hooks PoE 2, and never reads game memory.
pub fn start_clipboard_watcher(
    app: AppHandle,
    stop_flag: Arc<AtomicBool>,
    base_url: String,
    auth_token: Option<String>,
) {
    thread::Builder::new()
        .name("exile-mcp-clipboard".to_string())
        .spawn(move || {
            let agent = ureq::AgentBuilder::new().timeout(HTTP_TIMEOUT).build();
            let inspect_url = format!("{}/api/inspect", base_url.trim_end_matches('/'));
            let mut clipboard = arboard::Clipboard::new().ok();
            let mut last_hash: Option<String> = None;

            while !stop_flag.load(Ordering::Relaxed) {
                if clipboard.is_none() {
                    clipboard = arboard::Clipboard::new().ok();
                }

                if let Some(cb) = clipboard.as_mut() {
                    if let Ok(text) = cb.get_text() {
                        if looks_like_poe2_item(&text) {
                            let digest = sha256_hex(&text);
                            if last_hash.as_deref() != Some(digest.as_str()) {
                                let payload = serde_json::json!({
                                    "rawText": text,
                                    "broadcast": true,
                                    "source": "clipboard"
                                });
                                if post_json(&agent, &inspect_url, auth_token.as_deref(), payload) {
                                    last_hash = Some(digest);
                                    if let Some(window) = app.get_webview_window("main") {
                                        let _ = window.show();
                                    }
                                }
                            }
                        }
                    }
                }

                thread::sleep(POLL_INTERVAL);
            }
        })
        .expect("failed to spawn clipboard watcher thread");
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
