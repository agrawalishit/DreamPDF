//! Bookmarked files. Each bookmark keeps DreamPDF's own copy of the file (same name) in
//! `<app data>/Bookmarks/`, listed in `<app data>/bookmarks.json`, so a bookmark still
//! opens after a restart, a crash or Task Manager, and even if the original is moved
//! or deleted. The list is read from disk the first time it's needed (not at startup,
//! which could race the UI's first request).

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::SystemTime;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::{allow, FilesState, OpenedFile};

#[derive(Serialize, Deserialize, Clone)]
struct Entry {
  /// Where the file was when it was bookmarked.
  original: String,
  /// DreamPDF's copy, inside the Bookmarks folder.
  stored: String,
}

#[derive(Default)]
pub struct Bookmarks {
  loaded: bool,
  entries: Vec<Entry>,
}

pub type BookmarksState = Mutex<Bookmarks>;

/// What the UI shows for a bookmark.
#[derive(Serialize)]
pub struct Bookmark {
  /// The original location (the bookmark's identity).
  path: String,
  name: String,
  /// The original is still there.
  exists: bool,
  /// DreamPDF's copy is there (it can always be opened from it).
  saved: bool,
  stored: String,
  size: u64,
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
  app.path().app_data_dir().map_err(|e| e.to_string())
}

fn list_file(app: &AppHandle) -> Result<PathBuf, String> {
  Ok(data_dir(app)?.join("bookmarks.json"))
}

/// The folder holding the copies (created on demand).
pub fn folder(app: &AppHandle) -> Result<PathBuf, String> {
  let dir = data_dir(app)?.join("Bookmarks");
  std::fs::create_dir_all(&dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
  Ok(dir)
}

impl Bookmarks {
  fn ensure_loaded(&mut self, app: &AppHandle) {
    if self.loaded {
      return;
    }
    self.loaded = true;
    let Ok(file) = list_file(app) else { return };
    let Ok(raw) = std::fs::read(&file) else { return };
    // Tolerate a UTF-8 byte-order mark (e.g. the file was edited in Notepad).
    let bytes = raw.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(&raw);
    if let Ok(entries) = serde_json::from_slice::<Vec<Entry>>(bytes) {
      self.entries = entries;
    } else if let Ok(paths) = serde_json::from_slice::<Vec<String>>(bytes) {
      // Older format (paths only): make the copies now.
      for p in paths {
        if let Ok(e) = store_copy(app, Path::new(&p), &self.entries) {
          self.entries.push(e);
        }
      }
      let _ = self.save(app);
    } else {
      // Unreadable: keep it aside rather than overwrite it with an empty list later.
      let _ = std::fs::copy(&file, file.with_extension("json.bad"));
      log::warn!("bookmarks: could not read {}", file.display());
    }
    log::info!("bookmarks: loaded {} from {}", self.entries.len(), file.display());
    // Bookmarked files (and their copies) are always readable.
    let paths: Vec<PathBuf> =
      self.entries.iter().flat_map(|e| [PathBuf::from(&e.original), PathBuf::from(&e.stored)]).collect();
    allow(app, &paths);
  }

  /// Write the list atomically (temp file + rename), so a crash can't leave half a file.
  fn save(&self, app: &AppHandle) -> Result<(), String> {
    let file = list_file(app)?;
    if let Some(dir) = file.parent() {
      std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = file.with_extension("json.tmp");
    let json = serde_json::to_vec_pretty(&self.entries).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, json).map_err(|e| format!("Could not save bookmarks: {e}"))?;
    std::fs::rename(&tmp, &file).map_err(|e| format!("Could not save bookmarks: {e}"))
  }

  fn infos(&self) -> Vec<Bookmark> {
    self
      .entries
      .iter()
      .map(|e| {
        let orig = std::fs::metadata(&e.original).ok().filter(|m| m.is_file());
        let copy = std::fs::metadata(&e.stored).ok().filter(|m| m.is_file());
        Bookmark {
          path: e.original.clone(),
          name: Path::new(&e.stored).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
          exists: orig.is_some(),
          saved: copy.is_some(),
          stored: e.stored.clone(),
          size: orig.or(copy).map(|m| m.len()).unwrap_or(0),
        }
      })
      .collect()
  }
}

/// Copy `original` into the Bookmarks folder under its own name ("name (2).pdf" if another
/// bookmark already uses that name).
fn store_copy(app: &AppHandle, original: &Path, existing: &[Entry]) -> Result<Entry, String> {
  let dir = folder(app)?;
  let file = original.file_name().ok_or("bad file name")?.to_owned();
  let stem = Path::new(&file).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
  let ext = Path::new(&file).extension().map(|s| format!(".{}", s.to_string_lossy())).unwrap_or_default();
  let taken = |p: &Path| existing.iter().any(|e| Path::new(&e.stored) == p) || p.exists();
  let mut target = dir.join(&file);
  let mut n = 2;
  while taken(&target) {
    target = dir.join(format!("{stem} ({n}){ext}"));
    n += 1;
  }
  std::fs::copy(original, &target).map_err(|e| format!("Could not copy {}: {e}", original.display()))?;
  Ok(Entry { original: original.to_string_lossy().into_owned(), stored: target.to_string_lossy().into_owned() })
}

fn modified(p: &str) -> Option<SystemTime> {
  std::fs::metadata(p).and_then(|m| m.modified()).ok()
}

#[tauri::command]
pub fn bookmarks_list(app: AppHandle, state: tauri::State<'_, BookmarksState>) -> Vec<Bookmark> {
  let mut b = state.lock().unwrap();
  b.ensure_loaded(&app);
  log::info!("bookmarks: list -> {}", b.entries.len());
  b.infos()
}

/// Bookmark a file the user already opened (only those: the allowlist still applies).
#[tauri::command]
pub fn bookmark_add(
  app: AppHandle,
  path: String,
  files: tauri::State<'_, FilesState>,
  state: tauri::State<'_, BookmarksState>,
) -> Result<Vec<Bookmark>, String> {
  if !files.lock().unwrap().allowed.contains(&PathBuf::from(&path)) {
    return Err("Only files opened in DreamPDF can be bookmarked.".into());
  }
  let mut b = state.lock().unwrap();
  b.ensure_loaded(&app);
  if !b.entries.iter().any(|e| e.original == path) {
    let entry = store_copy(&app, Path::new(&path), &b.entries)?;
    allow(&app, &[PathBuf::from(&entry.stored)]);
    b.entries.insert(0, entry);
    b.save(&app)?;
  }
  Ok(b.infos())
}

/// Remove a bookmark and DreamPDF's copy (never the original).
#[tauri::command]
pub fn bookmark_remove(
  app: AppHandle,
  path: String,
  state: tauri::State<'_, BookmarksState>,
) -> Result<Vec<Bookmark>, String> {
  let mut b = state.lock().unwrap();
  b.ensure_loaded(&app);
  let dir = folder(&app)?;
  for e in b.entries.iter().filter(|e| e.original == path) {
    // Only ever delete inside our own Bookmarks folder.
    if Path::new(&e.stored).parent() == Some(dir.as_path()) {
      let _ = std::fs::remove_file(&e.stored);
    }
  }
  b.entries.retain(|e| e.original != path);
  b.save(&app)?;
  Ok(b.infos())
}

/// Which file to open for a bookmark: the original while it exists (so saving updates it;
/// the copy is refreshed if the original changed), otherwise DreamPDF's copy.
#[tauri::command]
pub fn bookmark_open(app: AppHandle, path: String, state: tauri::State<'_, BookmarksState>) -> Result<OpenedFile, String> {
  let mut b = state.lock().unwrap();
  b.ensure_loaded(&app);
  let e = b.entries.iter().find(|e| e.original == path).cloned().ok_or("Not bookmarked")?;
  let original = Path::new(&e.original);
  let chosen = if original.is_file() {
    if modified(&e.original) > modified(&e.stored) {
      let _ = std::fs::copy(original, &e.stored);
    }
    PathBuf::from(&e.original)
  } else if Path::new(&e.stored).is_file() {
    PathBuf::from(&e.stored)
  } else {
    return Err("Neither the file nor DreamPDF's saved copy could be found.".into());
  };
  allow(&app, std::slice::from_ref(&chosen));
  Ok(crate::opened(&chosen))
}

/// Show the saved copies in Explorer. Opening the Bookmarks folder by path silently fails
/// on some setups, while "select this file" (or opening the parent folder) works, so:
/// select the newest saved copy, or open DreamPDF's data folder if there are none.
#[tauri::command]
pub fn bookmarks_folder(app: AppHandle, state: tauri::State<'_, BookmarksState>) -> Result<(), String> {
  let mut b = state.lock().unwrap();
  b.ensure_loaded(&app);
  let dir = folder(&app)?;
  let first = b.entries.iter().map(|e| PathBuf::from(&e.stored)).find(|p| p.is_file());
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    let mut cmd = std::process::Command::new("explorer.exe");
    match &first {
      // raw_arg: explorer wants exactly /select,"path" (std's quoting would wrap it all).
      Some(file) => cmd.raw_arg(format!("/select,\"{}\"", file.display())),
      None => cmd.arg(dir.parent().unwrap_or(&dir)),
    };
    cmd.spawn().map_err(|e| format!("Could not open Explorer: {e}"))?;
  }
  #[cfg(not(windows))]
  let _ = (dir, first);
  Ok(())
}
