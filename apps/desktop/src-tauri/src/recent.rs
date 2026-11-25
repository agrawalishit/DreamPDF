//! Recent files, so they can be reopened where they were left after a restart or a crash:
//! `<app data>/recent.json`, and their little pictures in `<app data>/recent-pictures.json`.
//!
//! The list lives here rather than in the page because it decides which files may be read: the
//! page can only add files the user opened (the allowlist), and reopening allows only a path
//! that is on the list. Nothing on the list is readable until it's reopened.
//!
//! A pinned entry with `stored` has a copy in DreamPDF's Bookmarks folder (bookmarks.rs): it
//! opens if the original is gone, follows the original when that is opened, and goes with the
//! pin. When it's the only one left, it only goes if asked for (`force`).
//!
//! Bookmarks became pins: see recent_store.rs, which keeps the list on disk.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::recent_list::{self, Recent, same};
use crate::recent_store::Recents;
use crate::{FilesState, OpenedFile, allow, bookmarks};

/// A picture bigger than this isn't a thumbnail.
const MAX_PICTURE: usize = 96 * 1024;

pub type RecentsState = Mutex<Recents>;

fn data(app: &AppHandle) -> Result<PathBuf, String> {
  app.path().app_data_dir().map_err(|e| e.to_string())
}

/// Something that may have to wait for a disk or a network drive, away from the window and the list.
async fn blocking<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
  tauri::async_runtime::spawn_blocking(work).await.map_err(|e| e.to_string())
}

/// An entry as it is now.
fn entry_of(app: &AppHandle, state: &State<'_, RecentsState>, link: &str) -> Result<Recent, String> {
  let mut r = state.lock().unwrap();
  r.ensure_loaded(&data(app)?)?;
  r.find(link).cloned().ok_or_else(|| "This file isn't on the recent list.".into())
}

/// DreamPDF's copy is all that's left of this file.
fn only_copy(e: &Recent) -> bool {
  e.stored.as_ref().is_some_and(|s| Path::new(s).is_file()) && !Path::new(&e.link).is_file()
}

/// The file to open for an entry: the original, else DreamPDF's copy if it has one.
fn choose(e: &Recent) -> Option<PathBuf> {
  [Some(&e.link), e.stored.as_ref()].into_iter().flatten().map(PathBuf::from).find(|p| Path::is_file(p))
}

// The commands are async so that reading and writing the list never holds up the window.

/// The list, without pictures: it's what Home is first drawn from.
#[tauri::command]
pub async fn recent_list(app: AppHandle, state: State<'_, RecentsState>) -> Result<Vec<Recent>, String> {
  let mut r = state.lock().unwrap();
  r.ensure_loaded(&data(&app)?)?;
  Ok(r.list.clone())
}

#[tauri::command]
pub async fn recent_pictures(app: AppHandle, state: State<'_, RecentsState>) -> Result<HashMap<String, String>, String> {
  let mut r = state.lock().unwrap();
  Ok(r.pictures_mut(&data(&app)?).clone())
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
  r.ensure_loaded(&data(&app)?)?;
  let mut pictures = false;
  for mut e in entries {
    let known = r.find(&e.link).is_some();
    if !known && !files.lock().unwrap().allowed.contains(&PathBuf::from(&e.link)) {
      continue;
    }
    let (sent, thumb) = (e.link.clone(), e.thumb.take());
    let opened = recent_list::put(&mut r.list, e);
    let Some(now) = r.find(&sent).cloned() else { continue };
    if opened {
      // A list that was full has dropped one: its picture goes too.
      pictures |= r.pictures.as_ref().is_some_and(|p| p.keys().any(|k| r.find(k).is_none()));
      if let Some(copy) = now.stored {
        let original = now.link.clone();
        std::thread::spawn(move || bookmarks::refresh(Path::new(&original), Path::new(&copy)));
      }
    }
    match thumb {
      Some(t) if t.is_empty() => pictures |= r.pictures_mut(&data(&app)?).remove(&now.link).is_some(),
      Some(t) if t.len() <= MAX_PICTURE && t.starts_with("data:image/") => {
        let all = r.pictures_mut(&data(&app)?);
        if all.get(&now.link) != Some(&t) {
          all.insert(now.link, t);
          pictures = true;
        }
      }
      _ => {}
    }
  }
  r.save(&data(&app)?)?;
  if pictures { r.save_pictures(&data(&app)?) } else { Ok(()) }
}

/// Forget a file (the file itself isn't touched) and delete DreamPDF's copy of it. False, and
/// nothing is done, if that copy is all that's left and it wasn't asked for with `force`.
#[tauri::command]
pub async fn recent_remove(app: AppHandle, link: String, force: bool, state: State<'_, RecentsState>) -> Result<bool, String> {
  let entry = entry_of(&app, &state, &link)?;
  let (e, copy) = (entry.clone(), entry.stored);
  if !force && blocking(move || only_copy(&e)).await? {
    return Ok(false);
  }
  state.lock().unwrap().take(&data(&app)?, |e| same(&e.link, &link))?;
  if let Some(copy) = copy {
    bookmarks::delete(&bookmarks::folder(&data(&app)?)?, &copy);
  }
  Ok(true)
}

/// Forget everything except pinned files.
#[tauri::command]
pub async fn recent_clear(app: AppHandle, state: State<'_, RecentsState>) -> Result<(), String> {
  let mut r = state.lock().unwrap();
  r.ensure_loaded(&data(&app)?)?;
  r.take(&data(&app)?, |e| !e.pinned)
}

/// Put back what was just removed (Undo), with a new copy if it had one.
#[tauri::command]
pub async fn recent_restore(app: AppHandle, links: Vec<String>, state: State<'_, RecentsState>) -> Result<(), String> {
  let copies: Vec<String> = {
    let mut r = state.lock().unwrap();
    r.ensure_loaded(&data(&app)?)?;
    let back: Vec<Recent> = std::mem::take(&mut r.removed).into_iter().filter(|e| links.iter().any(|l| same(l, &e.link))).collect();
    let mut copies = vec![];
    for mut e in back {
      if let Some(t) = e.thumb.take() {
        r.pictures_mut(&data(&app)?).insert(e.link.clone(), t);
      }
      if e.stored.take().is_some() {
        copies.push(e.link.clone());
      }
      recent_list::restore(&mut r.list, e);
    }
    r.save(&data(&app)?)?;
    r.save_pictures(&data(&app)?)?;
    copies
  };
  for link in copies {
    store_copy(&app, &state, &link).await?;
  }
  Ok(())
}

/// Give an entry a copy in DreamPDF's folder, if it has none. Nothing if it can't be made.
async fn store_copy(app: &AppHandle, state: &State<'_, RecentsState>, link: &str) -> Result<Option<String>, String> {
  let entry = entry_of(app, state, link)?;
  let dir = bookmarks::folder(&data(app)?)?;
  let (to, e) = (dir.clone(), entry.clone());
  let copy = blocking(move || match &e.stored {
    Some(s) if Path::new(s).is_file() => Ok(PathBuf::from(s)),
    _ => bookmarks::store(&to, Path::new(&e.link)),
  })
  .await?;
  let Ok(copy) = copy.inspect_err(|e| log::warn!("recent: {e}")) else { return Ok(None) };
  let copy = copy.to_string_lossy().into_owned();
  let mut r = state.lock().unwrap();
  // Unpinned or pinned twice meanwhile: this copy isn't needed.
  match r.list.iter_mut().find(|e| same(&e.link, link)) {
    Some(e) if e.pinned && (e.stored.is_none() || e.stored == entry.stored) => e.stored = Some(copy.clone()),
    other => {
      let kept = other.and_then(|e| e.stored.clone());
      if kept.as_ref() != Some(&copy) {
        bookmarks::delete(&dir, &copy);
      }
      return Ok(kept);
    }
  }
  r.save(&data(app)?)?;
  Ok(Some(copy))
}

#[derive(Serialize)]
pub struct Pinned {
  /// False: unpinning would delete the only copy left, and wasn't asked for with `force`.
  done: bool,
  /// DreamPDF's copy, if there is one now.
  stored: Option<String>,
}

/// Pin a file, keeping a copy of it, or unpin it, deleting that copy (never the original).
#[tauri::command]
pub async fn recent_pin(app: AppHandle, link: String, pinned: bool, force: bool, state: State<'_, RecentsState>) -> Result<Pinned, String> {
  let entry = entry_of(&app, &state, &link)?;
  let e = entry.clone();
  if !pinned && !force && blocking(move || only_copy(&e)).await? {
    return Ok(Pinned { done: false, stored: entry.stored });
  }
  {
    let mut r = state.lock().unwrap();
    for e in r.list.iter_mut().filter(|e| same(&e.link, &link) && !pinned) {
      e.stored = None;
    }
    recent_list::pin(&mut r.list, &link, pinned);
    r.save(&data(&app)?)?;
  }
  if pinned {
    return Ok(Pinned { done: true, stored: store_copy(&app, &state, &link).await? });
  }
  if let Some(copy) = entry.stored {
    bookmarks::delete(&bookmarks::folder(&data(&app)?)?, &copy);
  }
  Ok(Pinned { done: true, stored: None })
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Missing {
  /// Not there any more.
  gone: Vec<String>,
  /// Not there any more, but DreamPDF's copy is.
  copy_only: Vec<String>,
}

/// The files that aren't there any more. A drive that doesn't answer can take a while, so this
/// runs apart from everything else and doesn't hold the list.
#[tauri::command]
pub async fn recent_missing(app: AppHandle, state: State<'_, RecentsState>) -> Result<Missing, String> {
  let list = {
    let mut r = state.lock().unwrap();
    r.ensure_loaded(&data(&app)?)?;
    r.list.clone()
  };
  blocking(move || {
    let mut out = Missing::default();
    for e in list {
      match choose(&e) {
        None => out.gone.push(e.link),
        Some(p) if p != Path::new(&e.link) => out.copy_only.push(e.link),
        _ => {}
      }
    }
    out
  })
  .await
}

/// Allow a file on the list to be read again. Nothing if it's gone.
#[tauri::command]
pub async fn recent_open(app: AppHandle, link: String, state: State<'_, RecentsState>) -> Result<Option<OpenedFile>, String> {
  let entry = entry_of(&app, &state, &link)?;
  let chosen = blocking(move || choose(&entry)).await?;
  Ok(chosen.map(|p| {
    allow(&app, std::slice::from_ref(&p));
    crate::opened(&p)
  }))
}

/// The user found a missing file: its entry goes on at the new place. Only for a file they opened.
#[tauri::command]
pub async fn recent_relink(
  app: AppHandle,
  link: String,
  to: String,
  files: State<'_, FilesState>,
  state: State<'_, RecentsState>,
) -> Result<(), String> {
  if !files.lock().unwrap().allowed.contains(&PathBuf::from(&to)) {
    return Err("This file wasn't opened through DreamPDF.".into());
  }
  let name = Path::new(&to).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
  let mut r = state.lock().unwrap();
  r.ensure_loaded(&data(&app)?)?;
  let was = r.find(&link).map(|e| e.link.clone());
  if let Some(t) = match was {
    Some(l) => r.pictures_mut(&data(&app)?).remove(&l),
    None => None,
  } {
    r.pictures_mut(&data(&app)?).insert(to.clone(), t);
  }
  let spare = recent_list::relink(&mut r.list, &link, &to, &name);
  r.save(&data(&app)?)?;
  r.save_pictures(&data(&app)?)?;
  if let Some(copy) = spare {
    bookmarks::delete(&bookmarks::folder(&data(&app)?)?, &copy);
  }
  Ok(())
}

/// Show a file on the list (or DreamPDF's copy of it) in Explorer.
#[tauri::command]
pub async fn recent_reveal(app: AppHandle, link: String, state: State<'_, RecentsState>) -> Result<(), String> {
  let entry = entry_of(&app, &state, &link)?;
  let chosen = blocking(move || choose(&entry)).await?;
  crate::reveal(&chosen.ok_or_else(|| format!("{link} is no longer there."))?)
}

/// Show the copies of pinned files in Explorer. Opening the folder by path silently fails on
/// some setups, while "select this file" works.
#[tauri::command]
pub async fn recent_show_copies(app: AppHandle, state: State<'_, RecentsState>) -> Result<(), String> {
  let copies: Vec<PathBuf> = {
    let mut r = state.lock().unwrap();
    r.ensure_loaded(&data(&app)?)?;
    r.list.iter().filter_map(|e| e.stored.as_ref().map(PathBuf::from)).collect()
  };
  let first = copies.into_iter().find(|p| p.is_file()).ok_or("There are no copies yet. Pin a file to keep one.")?;
  crate::reveal(&first)
}
