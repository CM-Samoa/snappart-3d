#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod projects;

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
    // "refused" when the connection could not be made, "timeout" when the server was reached but did not
    // finish in time, "other" for anything else, empty when there was no transport error.
    kind: String,
}

#[derive(serde::Serialize, Clone)]
struct StreamMsg {
    chunk: String,
    done: bool,
}

fn http_error_kind(err: &reqwest::Error) -> String {
    if err.is_connect() {
        "refused".to_string()
    } else if err.is_timeout() {
        "timeout".to_string()
    } else {
        "other".to_string()
    }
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
    timeout_secs: Option<u64>,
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
        .timeout(std::time::Duration::from_secs(timeout_secs.unwrap_or(60).clamp(5, 3600)))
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
                kind: String::new(),
            })
        }
        Err(err) => Ok(HttpReply {
            ok: false,
            status: 0,
            text: String::new(),
            error: http_error_text(&err),
            kind: http_error_kind(&err),
        }),
    }
}

// Same request, but the body is handed to the page as it arrives, so a slow local model shows
// progress instead of one long silence. The time limit is the whole response, set by the caller.
#[tauri::command]
async fn http_stream(
    method: String,
    url: String,
    headers: std::collections::HashMap<String, String>,
    body: Option<String>,
    timeout_secs: Option<u64>,
    on_chunk: tauri::ipc::Channel<StreamMsg>,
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
        .timeout(std::time::Duration::from_secs(timeout_secs.unwrap_or(600).clamp(30, 3600)))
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
    let mut response = match request.send().await {
        Ok(response) => response,
        Err(err) => {
            let _ = on_chunk.send(StreamMsg { chunk: String::new(), done: true });
            return Ok(HttpReply {
                ok: false,
                status: 0,
                text: String::new(),
                error: http_error_text(&err),
                kind: http_error_kind(&err),
            });
        }
    };
    let status = response.status().as_u16();
    let success = (200..300).contains(&status);
    let mut pending: Vec<u8> = Vec::new();
    let mut error_body = String::new();
    let mut failure = String::new();
    let mut kind = String::new();
    loop {
        match response.chunk().await {
            Ok(Some(bytes)) => {
                if !success {
                    if error_body.len() < 20_000 {
                        error_body.push_str(&String::from_utf8_lossy(&bytes));
                    }
                    continue;
                }
                pending.extend_from_slice(&bytes);
                // Never cut a multi-byte character in half between two chunks.
                let valid = match std::str::from_utf8(&pending) {
                    Ok(text) => text.len(),
                    Err(err) => err.valid_up_to(),
                };
                if valid > 0 {
                    let text = String::from_utf8_lossy(&pending[..valid]).to_string();
                    pending.drain(..valid);
                    let _ = on_chunk.send(StreamMsg { chunk: text, done: false });
                }
            }
            Ok(None) => break,
            Err(err) => {
                failure = http_error_text(&err);
                kind = http_error_kind(&err);
                break;
            }
        }
    }
    let _ = on_chunk.send(StreamMsg { chunk: String::new(), done: true });
    Ok(HttpReply {
        ok: success && failure.is_empty(),
        status,
        text: error_body,
        error: failure,
        kind,
    })
}

#[derive(serde::Serialize)]
struct PackagedTestConfig {
    fixtures: String,
    ollama: String,
}

// The one path the person picked in the save dialog. write_export may only write
// there, once. The page cannot name a path of its own, so a compromised page
// cannot overwrite arbitrary files.
#[derive(Default)]
struct SaveGrant {
    path: std::sync::Mutex<Option<std::path::PathBuf>>,
}

// The project file the person last opened or saved. A plain Save writes there again without asking, and only there.
#[derive(Default)]
struct ProjectState {
    last: std::sync::Mutex<Option<std::path::PathBuf>>,
}

fn recent_file(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    use tauri::Manager;
    app.path().app_data_dir().ok().map(|dir| dir.join("recent-projects.txt"))
}

fn read_recent(app: &tauri::AppHandle) -> Vec<std::path::PathBuf> {
    let Some(file) = recent_file(app) else {
        return Vec::new();
    };
    match std::fs::read_to_string(file) {
        Ok(text) => projects::parse_recent(&text),
        Err(_) => Vec::new(),
    }
}

fn write_recent(app: &tauri::AppHandle, list: &[std::path::PathBuf]) {
    let Some(file) = recent_file(app) else {
        return;
    };
    if let Some(parent) = file.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = std::fs::write(file, projects::render_recent(list));
}

fn remember_project(app: &tauri::AppHandle, state: &ProjectState, path: std::path::PathBuf) {
    let mut list = read_recent(app);
    projects::push_recent(&mut list, path.clone());
    write_recent(app, &list);
    if let Ok(mut last) = state.last.lock() {
        *last = Some(path);
    }
}

// Only paths that came out of a dialog (saved or opened) are in this list, so the page cannot ask for any other file.
#[tauri::command]
fn recent_projects(app: tauri::AppHandle) -> Vec<String> {
    read_recent(&app)
        .into_iter()
        .filter(|path| path.is_file())
        .map(|path| path.to_string_lossy().into_owned())
        .collect()
}

#[tauri::command]
fn last_project_path(state: tauri::State<'_, ProjectState>) -> Option<String> {
    let last: Option<std::path::PathBuf> = match state.last.lock() {
        Ok(guard) => guard.clone(),
        Err(_) => None,
    };
    last.map(|path| path.to_string_lossy().into_owned())
}

#[tauri::command]
fn forget_project(state: tauri::State<'_, ProjectState>) {
    if let Ok(mut last) = state.last.lock() {
        *last = None;
    }
}

// Save again to the project file the person already chose. It lets write_export write once to that path.
#[tauri::command]
fn reuse_saved_path(
    project: tauri::State<'_, ProjectState>,
    grant: tauri::State<'_, SaveGrant>,
) -> Result<Option<String>, String> {
    let last: Option<std::path::PathBuf> = match project.last.lock() {
        Ok(guard) => guard.clone(),
        Err(_) => return Err("Could not prepare the file.".to_string()),
    };
    let Some(path) = last else {
        return Ok(None);
    };
    if !projects::is_save_path(&path) {
        return Ok(None);
    }
    let folder_ok = match path.parent() {
        Some(parent) => parent.as_os_str().is_empty() || parent.is_dir(),
        None => false,
    };
    if !folder_ok {
        return Ok(None);
    }
    let mut slot = grant.path.lock().map_err(|_| "Could not prepare the file.".to_string())?;
    *slot = Some(path.clone());
    Ok(Some(path.to_string_lossy().into_owned()))
}

// Open a project. With no path it shows the open dialog; with a path it only opens a file from the recent list.
// The file's bytes come back as the raw reply. An empty reply means the dialog was cancelled.
#[tauri::command]
async fn open_project(
    app: tauri::AppHandle,
    state: tauri::State<'_, ProjectState>,
    path: Option<String>,
) -> Result<tauri::ipc::Response, String> {
    use tauri_plugin_dialog::DialogExt;

    let chosen: Option<std::path::PathBuf> = match path {
        Some(requested) => {
            let wanted = std::path::PathBuf::from(requested);
            let list = read_recent(&app);
            if !projects::recent_contains(&list, &wanted) {
                return Err("That file is not in the recent list. Use Open and pick it.".to_string());
            }
            Some(wanted)
        }
        None => {
            let dialog_app = app.clone();
            let picked = tauri::async_runtime::spawn_blocking(move || {
                dialog_app
                    .dialog()
                    .file()
                    .set_title("Open SnapPart project")
                    .add_filter("SnapPart project", &["snappart", "json"])
                    .blocking_pick_file()
            })
            .await
            .map_err(|_| "The open dialog failed.".to_string())?;
            match picked {
                Some(file) => Some(file.into_path().map_err(|_| "That location can't be used.".to_string())?),
                None => None,
            }
        }
    };
    let Some(file_path) = chosen else {
        return Ok(tauri::ipc::Response::new(Vec::<u8>::new()));
    };
    if !projects::is_project_path(&file_path) {
        return Err("Choose a .snappart project file.".to_string());
    }
    let size = std::fs::metadata(&file_path)
        .map_err(|_| "Could not read that file.".to_string())?
        .len();
    if size == 0 || size > projects::MAX_PROJECT_BYTES {
        return Err("That project file is empty or too large.".to_string());
    }
    let bytes = std::fs::read(&file_path).map_err(|_| "Could not read that file.".to_string())?;
    remember_project(&app, &state, file_path);
    Ok(tauri::ipc::Response::new(bytes))
}

// CI-only: `--snappart-test-export-dir <dir>` (or SNAPPART_TEST_EXPORT_DIR) lets the packaged-app test finish a
// save when its helper cancels the real dialog after taking a screenshot of it.
// It only applies when the dialog was cancelled, and it only writes inside <dir>.
fn test_export_dir() -> Option<std::path::PathBuf> {
    if let Some(dir) = std::env::var_os("SNAPPART_TEST_EXPORT_DIR") {
        if !dir.is_empty() {
            return Some(std::path::PathBuf::from(dir));
        }
    }
    let mut args = std::env::args();
    while let Some(arg) = args.next() {
        if arg == "--snappart-test-export-dir" {
            return args.next().map(std::path::PathBuf::from);
        }
    }
    None
}

fn plain_file_name(name: &str) -> String {
    let last = name.rsplit(|ch: char| ch == '/' || ch == '\\').next().unwrap_or("");
    let cleaned: String = last
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric() || *ch == '.' || *ch == '_' || *ch == '-' || *ch == ' ')
        .collect();
    let trimmed = cleaned.trim().trim_start_matches('.').to_string();
    if trimmed.is_empty() {
        "SnapPart3D_Export".to_string()
    } else {
        trimmed.chars().take(120).collect()
    }
}

#[tauri::command]
async fn pick_export_path(
    app: tauri::AppHandle,
    state: tauri::State<'_, SaveGrant>,
    project: tauri::State<'_, ProjectState>,
    default_name: String,
    filter_name: String,
    extensions: Vec<String>,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;

    let allowed: Vec<String> = extensions
        .iter()
        .map(|ext| ext.trim().trim_start_matches('.').to_ascii_lowercase())
        .filter(|ext| !ext.is_empty() && ext.len() <= 8 && ext.chars().all(|ch| ch.is_ascii_alphanumeric()))
        .collect();
    if allowed.is_empty() {
        return Err("Could not open the save dialog.".to_string());
    }
    let name = plain_file_name(&default_name);
    let dialog_name = name.clone();
    let dialog_exts = allowed.clone();
    let dialog_app = app.clone();
    let label = if filter_name.trim().is_empty() { "Files".to_string() } else { filter_name };
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let refs: Vec<&str> = dialog_exts.iter().map(|ext| ext.as_str()).collect();
        dialog_app
            .dialog()
            .file()
            .set_title("SnapPart Export")
            .set_file_name(dialog_name)
            .add_filter(label, &refs)
            .blocking_save_file()
    })
    .await
    .map_err(|_| "The save dialog failed.".to_string())?;

    let chosen: Option<std::path::PathBuf> = match picked {
        Some(file) => Some(file.into_path().map_err(|_| "That location can't be used.".to_string())?),
        None => test_export_dir().map(|dir| dir.join(&name)),
    };
    let Some(mut path) = chosen else {
        return Ok(None);
    };
    let current = path
        .extension()
        .map(|ext| ext.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    if current.is_empty() {
        path.set_extension(&allowed[0]);
    } else if !allowed.contains(&current) {
        return Err(format!("Save this file as .{}.", allowed[0]));
    }
    if path.file_name().is_none() {
        return Err("That location can't be used.".to_string());
    }
    {
        let mut grant = state.path.lock().map_err(|_| "Could not prepare the file.".to_string())?;
        *grant = Some(path.clone());
    }
    if projects::is_save_path(&path) {
        remember_project(&app, &project, path.clone());
    }
    Ok(Some(path.to_string_lossy().into_owned()))
}

// The file bytes arrive as the raw request body, not a JSON number array, so a
// large export does not balloon into megabytes of text on the way in.
#[tauri::command]
fn write_export(state: tauri::State<'_, SaveGrant>, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let target = {
        let mut grant = state.path.lock().map_err(|_| "Could not write the file.".to_string())?;
        grant.take()
    };
    let Some(target) = target else {
        return Err("Choose where to save the file first.".to_string());
    };
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Could not write the file.".to_string());
    };
    if bytes.is_empty() || bytes.len() > 200_000_000 {
        return Err("Could not write the file.".to_string());
    }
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
        .manage(SaveGrant::default())
        .manage(ProjectState::default())
        .invoke_handler(tauri::generate_handler![
            key_set,
            key_get,
            key_clear,
            boot_report,
            http_request,
            http_stream,
            packaged_test_config,
            pick_export_path,
            write_export,
            recent_projects,
            last_project_path,
            forget_project,
            reuse_saved_path,
            open_project
        ])
        .run(tauri::generate_context!())
        .expect("error while running SnapPart 3D");
}
