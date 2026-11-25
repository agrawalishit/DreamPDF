//! The recent list on disk, and how bookmarks became pins. No Tauri, so it can be tested by itself;
//! the commands are in recent.rs.
//!
//! Every bookmark in `bookmarks.json` is added once. Which ones were is noted in
//! `bookmarks-moved.json` only after the list is safely on disk, so a move that was cut short is
//! done again, and a list that got lost is made again. `bookmarks.json` itself is never written
//! any more.

use std::collections::HashMap;
use std::io::ErrorKind;
use std::path::Path;

use crate::bookmarks;
use crate::recent_list::{self, Bookmark, Recent, same};

#[derive(Default)]
pub struct Recents {
  loaded: bool,
  pub list: Vec<Recent>,
  /// Read when first needed, after the list itself.
  pub pictures: Option<HashMap<String, String>>,
  /// What was last removed, with its picture, for Undo. Never written down.
  pub removed: Vec<Recent>,
}

/// Write atomically (temp file + rename), so a crash can't leave half a file.
fn write(data: &Path, name: &str, json: serde_json::Result<Vec<u8>>) -> Result<(), String> {
  let file = data.join(name);
  std::fs::create_dir_all(data).map_err(|e| e.to_string())?;
  let tmp = file.with_extension("json.tmp");
  std::fs::write(&tmp, json.map_err(|e| e.to_string())?)
    .and_then(|()| std::fs::rename(&tmp, &file))
    .map_err(|e| format!("Could not save the recent files: {e}"))
}

/// A file's contents; nothing if it isn't there. Any other trouble is an error, so that a list
/// that couldn't be read for a moment is never taken for an empty one.
fn read(data: &Path, name: &str) -> Result<Option<Vec<u8>>, String> {
  match std::fs::read(data.join(name)) {
    Ok(raw) => Ok(Some(raw)),
    Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
    Err(e) => Err(format!("Could not read the recent files: {e}")),
  }
}

impl Recents {
  pub fn ensure_loaded(&mut self, data: &Path) -> Result<(), String> {
    if self.loaded {
      return Ok(());
    }
    let raw = read(data, "recent.json")?;
    let saved = raw.as_deref().and_then(recent_list::read);
    if raw.is_some() && saved.is_none() {
      // Unreadable: keep it aside rather than overwrite it with an empty list later.
      let file = data.join("recent.json");
      let _ = std::fs::copy(&file, file.with_extension("json.bad"));
      log::warn!("recent: could not read {}", file.display());
    }
    let start_over = saved.is_none();
    self.list = saved.unwrap_or_default();
    self.loaded = true;
    if let Err(e) = self.adopt_bookmarks(data, start_over) {
      log::warn!("recent: bookmarks not moved yet: {e}");
    }
    Ok(())
  }

  /// Make pins of the bookmarks that haven't become pins yet (see the top of this file).
  fn adopt_bookmarks(&mut self, data: &Path, start_over: bool) -> Result<(), String> {
    let Some(raw) = read(data, "bookmarks.json")? else { return Ok(()) };
    let all = recent_list::read_bookmarks(&raw).ok_or("bookmarks.json can't be read")?;
    let done: Vec<String> = match read(data, "bookmarks-moved.json")? {
      Some(raw) if !start_over => serde_json::from_slice(&raw).unwrap_or_default(),
      _ => vec![],
    };
    let mut new: Vec<Bookmark> = all.iter().filter(|b| !done.contains(&b.original)).cloned().collect();
    if new.is_empty() {
      return Ok(());
    }
    // The oldest format had no copies: make them now, where the file is still there.
    for b in new.iter_mut().filter(|b| b.stored.is_none()) {
      if self.find(&b.original).is_none_or(|e| e.stored.is_none()) && Path::new(&b.original).is_file() {
        let copy = bookmarks::folder(data).and_then(|dir| bookmarks::store(&dir, Path::new(&b.original)));
        b.stored = copy.ok().map(|p| p.to_string_lossy().into_owned());
      }
    }
    recent_list::adopt(&mut self.list, new, |b| {
      [b.stored.as_ref(), Some(&b.original)].into_iter().flatten().find_map(|p| std::fs::metadata(p).ok()).map(|m| m.len())
    });
    self.save(data)?;
    let moved: Vec<&String> = all.iter().map(|b| &b.original).collect();
    write(data, "bookmarks-moved.json", serde_json::to_vec_pretty(&moved))
  }

  pub fn save(&self, data: &Path) -> Result<(), String> {
    write(data, "recent.json", serde_json::to_vec(&self.list))
  }

  pub fn pictures_mut(&mut self, data: &Path) -> &mut HashMap<String, String> {
    self.pictures.get_or_insert_with(|| {
      read(data, "recent-pictures.json").ok().flatten().and_then(|raw| serde_json::from_slice(&raw).ok()).unwrap_or_default()
    })
  }

  /// Save the pictures, without those of files that left the list.
  pub fn save_pictures(&mut self, data: &Path) -> Result<(), String> {
    self.pictures_mut(data);
    let list = &self.list;
    let pictures = self.pictures.as_mut().unwrap();
    pictures.retain(|link, _| list.iter().any(|e| e.link == *link));
    write(data, "recent-pictures.json", serde_json::to_vec(pictures))
  }

  pub fn find(&self, link: &str) -> Option<&Recent> {
    self.list.iter().find(|e| same(&e.link, link))
  }

  /// Take entries off the list, remembering them for Undo.
  pub fn take(&mut self, data: &Path, gone: impl Fn(&Recent) -> bool) -> Result<(), String> {
    self.pictures_mut(data);
    let pictures = self.pictures.as_ref().unwrap();
    let (out, kept): (Vec<Recent>, Vec<Recent>) = std::mem::take(&mut self.list).into_iter().partition(|e| gone(e));
    self.list = kept;
    self.removed = out.into_iter().map(|e| Recent { thumb: pictures.get(&e.link).cloned(), ..e }).collect();
    self.save(data)?;
    self.save_pictures(data)
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::path::PathBuf;

  fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("dreampdf-recent-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
  }
  fn load(dir: &Path) -> Recents {
    let mut r = Recents::default();
    r.ensure_loaded(dir).unwrap();
    r
  }
  fn bookmarks_json(dir: &Path, names: &[&str]) {
    let list: Vec<_> = names.iter().map(|n| serde_json::json!({ "original": format!("X:/{n}"), "stored": format!("X:/copies/{n}") })).collect();
    std::fs::write(dir.join("bookmarks.json"), serde_json::to_vec(&list).unwrap()).unwrap();
  }
  fn pins(r: &Recents) -> Vec<&str> {
    r.list.iter().filter(|e| e.pinned && e.stored.is_some()).map(|e| e.name.as_str()).collect()
  }

  #[test]
  fn bookmarks_move_once_and_the_old_list_stays() {
    let dir = scratch("once");
    bookmarks_json(&dir, &["a.pdf", "b.pdf"]);
    let before = std::fs::read(dir.join("bookmarks.json")).unwrap();
    let mut r = load(&dir);
    assert_eq!(pins(&r), ["a.pdf", "b.pdf"]);
    // Unpinned by the user: it doesn't come back.
    r.take(&dir, |e| e.name == "a.pdf").unwrap();
    assert_eq!(pins(&load(&dir)), ["b.pdf"]);
    assert_eq!(std::fs::read(dir.join("bookmarks.json")).unwrap(), before);
    // Bookmarked with an older DreamPDF since: that one is moved too.
    bookmarks_json(&dir, &["c.pdf", "a.pdf", "b.pdf"]);
    assert_eq!(pins(&load(&dir)), ["b.pdf", "c.pdf"]);
    let _ = std::fs::remove_dir_all(&dir);
  }

  #[test]
  fn a_move_that_was_cut_short_is_done_again() {
    let dir = scratch("short");
    bookmarks_json(&dir, &["a.pdf"]);
    // The list can't be written (a folder is in the way): shown, but not taken as done.
    std::fs::create_dir_all(dir.join("recent.json.tmp")).unwrap();
    assert_eq!(pins(&load(&dir)), ["a.pdf"]);
    assert!(!dir.join("bookmarks-moved.json").exists());
    std::fs::remove_dir(dir.join("recent.json.tmp")).unwrap();
    assert_eq!(pins(&load(&dir)), ["a.pdf"]);
    assert!(dir.join("bookmarks-moved.json").exists());
    // The list is on disk but the note isn't: nothing doubles.
    std::fs::remove_file(dir.join("bookmarks-moved.json")).unwrap();
    assert_eq!(load(&dir).list.len(), 1);
    let _ = std::fs::remove_dir_all(&dir);
  }

  #[test]
  fn a_lost_or_damaged_list_gets_its_pins_back() {
    let dir = scratch("lost");
    bookmarks_json(&dir, &["a.pdf"]);
    load(&dir);
    std::fs::remove_file(dir.join("recent.json")).unwrap();
    assert_eq!(pins(&load(&dir)), ["a.pdf"]);
    std::fs::write(dir.join("recent.json"), "{ half").unwrap();
    assert_eq!(pins(&load(&dir)), ["a.pdf"]);
    assert_eq!(std::fs::read_to_string(dir.join("recent.json.bad")).unwrap(), "{ half");
    let _ = std::fs::remove_dir_all(&dir);
  }

  #[test]
  fn bookmarks_that_cannot_be_read_are_left_alone() {
    let dir = scratch("unreadable");
    std::fs::write(dir.join("bookmarks.json"), "oops").unwrap();
    assert!(load(&dir).list.is_empty());
    assert_eq!(std::fs::read_to_string(dir.join("bookmarks.json")).unwrap(), "oops");
    assert!(!dir.join("bookmarks-moved.json").exists());
    bookmarks_json(&dir, &["a.pdf"]);
    assert_eq!(pins(&load(&dir)), ["a.pdf"], "read once it can be");
    let _ = std::fs::remove_dir_all(&dir);
  }

  #[test]
  fn the_oldest_bookmarks_get_their_copy() {
    let dir = scratch("oldest");
    let file = dir.join("notes.pdf");
    std::fs::write(&file, "hello").unwrap();
    let list = serde_json::json!([file.to_string_lossy(), "X:/gone.pdf"]);
    std::fs::write(dir.join("bookmarks.json"), list.to_string()).unwrap();
    let r = load(&dir);
    assert_eq!(std::fs::read_to_string(r.list[0].stored.as_ref().unwrap()).unwrap(), "hello");
    // Not there now (its drive may be out): still kept.
    assert!(r.list[1].pinned && r.list[1].stored.is_none());
    let _ = std::fs::remove_dir_all(&dir);
  }
}
