// Project-file helpers that need nothing but the standard library, so they can be tested without Tauri.
// The recent list is a plain text file, one path per line, newest first.
use std::path::{Path, PathBuf};

pub const SAVE_EXTENSION: &str = "snappart";
pub const MAX_RECENT: usize = 10;
pub const MAX_PROJECT_BYTES: u64 = 400_000_000;

fn lower_extension(path: &Path) -> String {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase())
        .unwrap_or_default()
}

// A file SnapPart will open: its own .snappart files, and the older .json project files.
pub fn is_project_path(path: &Path) -> bool {
    let ext = lower_extension(path);
    ext == SAVE_EXTENSION || ext == "json"
}

// A file SnapPart will write as a project.
pub fn is_save_path(path: &Path) -> bool {
    lower_extension(path) == SAVE_EXTENSION
}

pub fn parse_recent(text: &str) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let path = PathBuf::from(trimmed);
        if !is_project_path(&path) || out.contains(&path) {
            continue;
        }
        out.push(path);
        if out.len() >= MAX_RECENT {
            break;
        }
    }
    out
}

pub fn render_recent(list: &[PathBuf]) -> String {
    list.iter()
        .map(|path| path.to_string_lossy().into_owned())
        .collect::<Vec<String>>()
        .join("\n")
}

// Newest first, no duplicates, at most MAX_RECENT entries.
pub fn push_recent(list: &mut Vec<PathBuf>, path: PathBuf) {
    list.retain(|existing| existing != &path);
    list.insert(0, path);
    list.truncate(MAX_RECENT);
}

pub fn recent_contains(list: &[PathBuf], path: &Path) -> bool {
    list.iter().any(|existing| existing.as_path() == path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn project_paths_by_extension() {
        assert!(is_project_path(Path::new("C:\\Users\\me\\bracket.snappart")));
        assert!(is_project_path(Path::new("/home/me/bracket.SNAPPART")));
        assert!(is_project_path(Path::new("old.json")));
        assert!(!is_project_path(Path::new("model.stl")));
        assert!(!is_project_path(Path::new("noextension")));
        assert!(is_save_path(Path::new("a.snappart")));
        assert!(!is_save_path(Path::new("a.json")));
        assert!(!is_save_path(Path::new("a.snappart.exe")));
    }

    #[test]
    fn recent_list_round_trips_and_dedupes() {
        let mut list: Vec<PathBuf> = Vec::new();
        for n in 0..14 {
            push_recent(&mut list, PathBuf::from(format!("/p/file{n}.snappart")));
        }
        assert_eq!(list.len(), MAX_RECENT);
        assert_eq!(list[0], PathBuf::from("/p/file13.snappart"));
        push_recent(&mut list, PathBuf::from("/p/file9.snappart"));
        assert_eq!(list[0], PathBuf::from("/p/file9.snappart"));
        assert_eq!(list.iter().filter(|p| **p == PathBuf::from("/p/file9.snappart")).count(), 1);
        let text = render_recent(&list);
        assert_eq!(parse_recent(&text), list);
    }

    #[test]
    fn parse_skips_junk_and_foreign_files() {
        let text = "\n  /a/one.snappart  \n/a/model.stl\n/a/one.snappart\n/a/two.json\n\n";
        let list = parse_recent(text);
        assert_eq!(list, vec![PathBuf::from("/a/one.snappart"), PathBuf::from("/a/two.json")]);
    }

    #[test]
    fn only_listed_paths_are_allowed() {
        let list = vec![PathBuf::from("/a/one.snappart")];
        assert!(recent_contains(&list, Path::new("/a/one.snappart")));
        assert!(!recent_contains(&list, Path::new("/a/other.snappart")));
        assert!(!recent_contains(&list, Path::new("/a/../a/one.snappart")));
    }
}
