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

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_http::init())
        .invoke_handler(tauri::generate_handler![key_set, key_get, key_clear, boot_report])
        .run(tauri::generate_context!())
        .expect("error while running SnapPart 3D");
}
