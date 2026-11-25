//! Recent files, so they can be reopened where they were left after a restart or a crash:
//! `<app data>/recent.json`, and their little pictures in `<app data>/recent-pictures.json`.
//!
//! The list lives here rather than in the page because it decides which files may be read: the
//! page can only add files the user opened (the allowlist), and reopening allows only a path
//! that is on the list. Nothing on the list is readable until it's reopened.
//!
//! Bookmarks will become pins: an entry with `pinned` and `stored` (DreamPDF's copy in the
//! Bookmarks folder) is a bookmark. Moving them over means, for each bookmark, adding an entry
//! with `link` = original, `pinned`, `stored`; `recent_open` already falls back to the copy.
//! Unpinning or removing must then delete the copy (only inside the Bookmarks folder, as
//! `bookmark_remove` does) and opening should refresh it (as `bookmark_open` does).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::{AppHandle, Manager, State};

use crate::recent_list::{self, Recent};
use crate::{FilesState, OpenedFile, allow};

/// A picture bigger than this isn't a thumbnail.
const MAX_PICTURE: usize = 96 * 1024;

#[derive(Default)]
pub struct Recents {
  loaded: bool,
  list: Vec<Recent>,
  pictures: HashMap<String, String>,
}

pub type RecentsState = Mutex<Recents>;

fn data_file(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
  Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join(name))
}

/// Write atomically (temp file + rename), so a crash can't leave half a file.
fn write(app: &AppHandle, name: &str, json: serde_json::Result<Vec<u8>>) -> Result<(), String> {
  let file = data_file(app, name)?;
  if let Some(dir) = file.parent() {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
  }
  let tmp = file.with_extension("json.tmp");
  std::fs::write(&tmp, json.map_err(|e| e.to_string())?)
    .and_then(|()| std::fs::rename(&tmp, &file))
    .map_err(|e| format!("Could not save the recent files: {e}"))
}

impl Recents {
  fn ensure_loaded(&mut self, app: &AppHandle) {
    if self.loaded {
      return;
    }
    self.loaded = true;
    if let Some((file, raw)) = data_file(app, "recent.json").ok().and_then(|f| std::fs::read(&f).ok().map(|raw| (f, raw))) {
      match recent_list::read(&raw) {
        Some(list) => self.list = list,
        None => {
          // Unreadable: keep it aside rather than overwrite it with an empty list later.
          let _ = std::fs::copy(&file, file.with_extension("json.bad"));
          log::warn!("recent: could not read {}", file.display());
        }
      }
    }
    if let Some(raw) = data_file(app, "recent-pictures.json").ok().and_then(|f| std::fs::read(f).ok()) {
      self.pictures = serde_json::from_slice(&raw).unwrap_or_default();
    }
  }

  fn save(&self, app: &AppHandle) -> Result<(), String> {
    write(app, "recent.json", serde_json::to_vec(&self.list))
  }

  /// Save the pictures, without those of files that left the list.
  fn save_pictures(&mut self, app: &AppHandle) -> Result<(), String> {
    let list = &self.list;
    self.pictures.retain(|link, _| list.iter().any(|e| e.link == *link));
    write(app, "recent-pictures.json", serde_json::to_vec(&self.pictures))
  }

  fn find(&self, link: &str) -> Option<&Recent> {
    self.list.iter().find(|e| recent_list::same(&e.link, link))
  }
}

// The commands are async so that reading and writing the list never holds up the window.

#[tauri::command]
pub async fn recent_list(app: AppHandle, state: State<'_, RecentsState>) -> Result<Vec<Recent>, String> {
  let mut r = state.lock().unwrap();
  r.ensure_loaded(&app);
  Ok(r.list.iter().map(|e| Recent { thumb: r.pictures.get(&e.link).cloned(), ..e.clone() }).collect())
}

/// Add or update entries: only for files the user opened, or ones already on the list.
#[tauri::command]
pub async fn recent_put(
  app: AppHandle,
  entries: Vec<Recent>,
  files: State<'_, FilesState>,
  state: State<'_, RecentsState>,
) -> Result<(), String> {
  let mut r = state.lock().unwrap();
  r.ensure_loaded(&app);
  let mut pictures = false;
  for mut e in entries {
    let known = r.find(&e.link).is_some();
    if !known && !files.lock().unwrap().allowed.contains(&PathBuf::from(&e.link)) {
      continue;
    }
    let (sent, thumb) = (e.link.clone(), e.thumb.take());
    if recent_list::put(&mut r.list, e) {
      pictures |= r.pictures.keys().any(|k| r.find(k).is_none());
    }
    let Some(link) = r.find(&sent).map(|e| e.link.clone()) else { continue };
    match thumb {
      Some(t) if t.is_empty() => pictures |= r.pictures.remove(&link).is_some(),
      Some(t) if t.len() <= MAX_PICTURE && t.starts_with("data:image/") => {
        if r.pictures.get(&link) != Some(&t) {
          r.pictures.insert(link, t);
          pictures = true;
        }
      }
      _ => {}
    }
  }
  r.save(&app)?;
  if pictures { r.save_pictures(&app) } else { Ok(()) }
}

/// Forget a file (the file itself isn't touched).
#[tauri::command]
pub async fn recent_remove(app: AppHandle, link: String, state: State<'_, RecentsState>) -> Result<(), String> {
  let mut r = state.lock().unwrap();
  r.ensure_loaded(&app);
  r.list.retain(|e| !recent_list::same(&e.link, &link));
  r.save(&app)?;
  r.save_pictures(&app)
}

#[tauri::command]
pub async fn recent_pin(app: AppHandle, link: String, pinned: bool, state: State<'_, RecentsState>) -> Result<(), String> {
  let mut r = state.lock().unwrap();
  r.ensure_loaded(&app);
  recent_list::pin(&mut r.list, &link, pinned);
  r.save(&app)
}

/// Forget everything except pinned files.
#[tauri::command]
pub async fn recent_clear(app: AppHandle, state: State<'_, RecentsState>) -> Result<(), String> {
  let mut r = state.lock().unwrap();
  r.ensure_loaded(&app);
  r.list.retain(|e| e.pinned);
  r.save(&app)?;
  r.save_pictures(&app)
}

/// The files that aren't there any more. A drive that doesn't answer can take a while, so this
/// runs apart from everything else and doesn't hold the list.
#[tauri::command]
pub async fn recent_missing(app: AppHandle, state: State<'_, RecentsState>) -> Result<Vec<String>, String> {
  let list = {
    let mut r = state.lock().unwrap();
    r.ensure_loaded(&app);
    r.list.clone()
  };
  tauri::async_runtime::spawn_blocking(move || list.into_iter().filter(|e| choose(e).is_none()).map(|e| e.link).collect())
    .await
    .map_err(|e| e.to_string())
}

/// The file to open for an entry: the original, else DreamPDF's copy if it has one.
fn choose(e: &Recent) -> Option<PathBuf> {
  [Some(&e.link), e.stored.as_ref()].into_iter().flatten().map(PathBuf::from).find(|p| Path::is_file(p))
}

/// Allow a file on the list to be read again. Nothing if it's gone.
#[tauri::command]
pub async fn recent_open(app: AppHandle, link: String, state: State<'_, RecentsState>) -> Result<Option<OpenedFile>, String> {
  let entry = {
    let mut r = state.lock().unwrap();
    r.ensure_loaded(&app);
    r.find(&link).cloned().ok_or("This file isn't on the recent list.")?
  };
  let chosen = tauri::async_runtime::spawn_blocking(move || choose(&entry)).await.map_err(|e| e.to_string())?;
  Ok(chosen.map(|p| {
    allow(&app, std::slice::from_ref(&p));
    crate::opened(&p)
  }))
}
