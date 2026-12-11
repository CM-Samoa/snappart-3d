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

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_http::init())
        .invoke_handler(tauri::generate_handler![key_set, key_get, key_clear])
        .run(tauri::generate_context!())
        .expect("error while running SnapPart 3D");
}
