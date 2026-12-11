#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(any(target_os = "windows", target_os = "macos"))]
fn store_secret(account: &str, secret: &str) -> Result<(), String> {
    let entry = keyring::Entry::new("SnapPart 3D", account)
        .map_err(|_| "Could not open the OS keychain.".to_string())?;
    entry
        .set_password(secret)
        .map_err(|_| "Could not store the key in the OS keychain.".to_string())
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
fn load_secret(account: &str) -> Result<String, String> {
    let entry = keyring::Entry::new("SnapPart 3D", account)
        .map_err(|_| "Could not open the OS keychain.".to_string())?;
    entry
        .get_password()
        .map_err(|_| "No key is stored in the OS keychain.".to_string())
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
fn delete_secret(account: &str) -> Result<(), String> {
    let entry = keyring::Entry::new("SnapPart 3D", account)
        .map_err(|_| "Could not open the OS keychain.".to_string())?;
    entry
        .delete_credential()
        .map_err(|_| "Could not remove the key from the OS keychain.".to_string())
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn store_secret(_account: &str, _secret: &str) -> Result<(), String> {
    Err("keychain-unavailable".to_string())
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn load_secret(_account: &str) -> Result<String, String> {
    Err("keychain-unavailable".to_string())
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn delete_secret(_account: &str) -> Result<(), String> {
    Err("keychain-unavailable".to_string())
}

fn acceptable_account(account: &str) -> bool {
    !account.is_empty() && account.len() <= 80 && account.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')
}

#[tauri::command]
fn key_set(account: String, secret: String) -> Result<(), String> {
    if !acceptable_account(&account) || secret.len() > 4096 {
        return Err("Could not store the key.".to_string());
    }
    if secret.is_empty() {
        return delete_secret(&account);
    }
    store_secret(&account, &secret)
}

#[tauri::command]
fn key_get(account: String) -> Result<String, String> {
    if !acceptable_account(&account) {
        return Err("Could not read the key.".to_string());
    }
    load_secret(&account)
}

#[tauri::command]
fn key_clear(account: String) -> Result<(), String> {
    if !acceptable_account(&account) {
        return Err("Could not remove the key.".to_string());
    }
    delete_secret(&account)
}

#[tauri::command]
fn boot_report(kind: String, message: String) -> Result<(), String> {
    let Some(path) = std::env::var_os("SNAPPART_BOOT_LOG") else {
        return Ok(());
    };
    if kind.len() > 40 || message.len() > 4000 {
        return Err("Could not write the boot log.".to_string());
    }
    let line_kind: String = kind
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric() || *ch == '-' || *ch == '_')
        .collect();
    if line_kind.is_empty() {
        return Err("Could not write the boot log.".to_string());
    }
    let flat = message.replace('\n', " ").replace('\r', " ").replace('\t', " ");
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(|_| "Could not write the boot log.".to_string())?;
    use std::io::Write;
    writeln!(file, "{line_kind}\t{flat}").map_err(|_| "Could not write the boot log.".to_string())
}

#[derive(serde::Serialize)]
struct HttpReply {
    ok: bool,
    status: u16,
    text: String,
    error: String,
}

fn http_error_text(err: &reqwest::Error) -> String {
    let mut parts = vec![err.to_string()];
    let mut source = std::error::Error::source(err);
    let mut guard = 0;
    while let Some(inner) = source {
        if guard > 6 {
            break;
        }
        parts.push(inner.to_string());
        source = std::error::Error::source(inner);
        guard += 1;
    }
    let mut text = parts.join(": ");
    if text.len() > 500 {
        text.truncate(500);
    }
    text
}

#[tauri::command]
async fn http_request(
    method: String,
    url: String,
    headers: std::collections::HashMap<String, String>,
    body: Option<String>,
) -> Result<HttpReply, String> {
    let parsed = reqwest::Url::parse(&url).map_err(|_| "That URL is not valid.".to_string())?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("Only http and https URLs are allowed.".to_string());
    }
    let verb = match method.to_ascii_uppercase().as_str() {
        "POST" => reqwest::Method::POST,
        "PUT" => reqwest::Method::PUT,
        "DELETE" => reqwest::Method::DELETE,
        _ => reqwest::Method::GET,
    };
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(8))
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|err| http_error_text(&err))?;
    let mut request = client.request(verb, parsed);
    for (name, value) in headers {
        if name.is_empty() || name.len() > 80 || value.len() > 8192 {
            continue;
        }
        request = request.header(name, value);
    }
    if let Some(payload) = body {
        request = request.body(payload);
    }
    match request.send().await {
        Ok(response) => {
            let status = response.status().as_u16();
            let text = response.text().await.unwrap_or_default();
            let mut clipped = text;
            if clipped.len() > 4_000_000 {
                clipped.truncate(4_000_000);
            }
            Ok(HttpReply {
                ok: (200..300).contains(&status),
                status,
                text: clipped,
                error: String::new(),
            })
        }
        Err(err) => Ok(HttpReply {
            ok: false,
            status: 0,
            text: String::new(),
            error: http_error_text(&err),
        }),
    }
}

#[derive(serde::Serialize)]
struct PackagedTestConfig {
    fixtures: String,
    ollama: String,
}

#[tauri::command]
fn write_export(path: String, bytes: Vec<u8>) -> Result<(), String> {
    if path.trim().is_empty() || bytes.is_empty() || bytes.len() > 200_000_000 {
        return Err("Could not write the file.".to_string());
    }
    let target = std::path::PathBuf::from(&path);
    if let Some(parent) = target.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            std::fs::create_dir_all(parent).map_err(|_| "Could not create the destination folder.".to_string())?;
        }
    }
    std::fs::write(&target, bytes).map_err(|_| "Could not write the file.".to_string())
}

#[tauri::command]
fn packaged_test_config() -> PackagedTestConfig {
    PackagedTestConfig {
        fixtures: std::env::var("SNAPPART_FIXTURES").unwrap_or_default(),
        ollama: std::env::var("SNAPPART_OLLAMA_URL").unwrap_or_default(),
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_http::init())
        .invoke_handler(tauri::generate_handler![
            key_set,
            key_get,
            key_clear,
            boot_report,
            http_request,
            packaged_test_config,
            write_export
        ])
        .run(tauri::generate_context!())
        .expect("error while running SnapPart 3D");
}
