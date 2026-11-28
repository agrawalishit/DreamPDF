//! Recovery copies: while a file has unsaved changes, the page sends a copy of it every half
//! minute or so, kept in `<app data>/Recovery/<id>.pdf` with a list (`Recovery/list.json`) of
//! which file each copy is of. A copy goes when its file is saved or closed without saving; any
//! still there at the next start are what DreamPDF lost by closing unexpectedly.
//!
//! Only DreamPDF's own folder is ever written or deleted: the original file is never touched.
//! Restoring allows the original's path, so the restored file can be saved over it.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::ipc::{Request, Response};
use tauri::{AppHandle, Manager, State};

use crate::allow;

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
pub struct Copy {
  /// Also the copy's file name: letters, digits, `-` and `_` only.
  pub id: String,
  /// The file it's a copy of, if it had one.
  pub path: Option<String>,
  pub name: String,
  /// When it was last written (ms since 1970).
  pub at: u64,
}

/// The list, kept in memory once read; writes to it are one at a time.
#[derive(Default)]
pub struct Recovery {
  list: Option<Vec<Copy>>,
}
pub type RecoveryState = Mutex<Recovery>;

fn folder(app: &AppHandle) -> Result<PathBuf, String> {
  let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("Recovery");
  std::fs::create_dir_all(&dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
  Ok(dir)
}

/// A safe id: never a path, so a copy can't land outside the folder.
pub fn valid_id(id: &str) -> bool {
  !id.is_empty() && id.len() <= 80 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn file_of(dir: &Path, id: &str) -> PathBuf {
  dir.join(format!("{id}.pdf"))
}

/// Write whole or not at all.
fn write_atomic(target: &Path, bytes: &[u8]) -> Result<(), String> {
  let mut tmp = target.as_os_str().to_owned();
  tmp.push(".tmp");
  let tmp = PathBuf::from(tmp);
  std::fs::write(&tmp, bytes).and_then(|_| std::fs::rename(&tmp, target)).map_err(|e| {
    let _ = std::fs::remove_file(&tmp);
    format!("Could not keep a recovery copy: {e}")
  })
}

/// The list as it is on disk; entries whose copy is gone are left out.
pub fn read_list(dir: &Path) -> Vec<Copy> {
  let text = std::fs::read_to_string(dir.join("list.json")).unwrap_or_default();
  let list: Vec<Copy> = serde_json::from_str(&text).unwrap_or_default();
  list.into_iter().filter(|c| valid_id(&c.id) && file_of(dir, &c.id).is_file()).collect()
}

/// Put an entry in (replacing the one with its id), newest last.
pub fn with_copy(mut list: Vec<Copy>, copy: Copy) -> Vec<Copy> {
  list.retain(|c| c.id != copy.id);
  list.push(copy);
  list
}

impl Recovery {
  fn list(&mut self, dir: &Path) -> &mut Vec<Copy> {
    self.list.get_or_insert_with(|| read_list(dir))
  }
  fn save(&mut self, dir: &Path) -> Result<(), String> {
    let text = serde_json::to_string(self.list(dir)).map_err(|e| e.to_string())?;
    write_atomic(&dir.join("list.json"), text.as_bytes())
  }
}

fn now_ms() -> u64 {
  std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn header(request: &Request<'_>, name: &str) -> Option<String> {
  request.headers().get(name).and_then(|v| v.to_str().ok()).map(crate::percent_decode)
}

/// Keep (or refresh) a copy: headers `x-id`, `x-name`, optional `x-path`; raw body = the PDF.
#[tauri::command]
pub fn recovery_put(app: AppHandle, request: Request<'_>, state: State<'_, RecoveryState>) -> Result<(), String> {
  let id = header(&request, "x-id").ok_or("missing x-id")?;
  if !valid_id(&id) {
    return Err("bad id".into());
  }
  let name = header(&request, "x-name").unwrap_or_default();
  let path = header(&request, "x-path").filter(|p| !p.is_empty());
  let bytes = crate::body(&request)?;
  if bytes.is_empty() {
    return Err("Nothing to keep.".into());
  }
  let dir = folder(&app)?;
  write_atomic(&file_of(&dir, &id), &bytes)?;
  let mut r = state.lock().unwrap();
  let list = std::mem::take(r.list(&dir));
  *r.list(&dir) = with_copy(list, Copy { id, path, name, at: now_ms() });
  r.save(&dir)
}

/// Forget a copy (its file was saved, or closed without saving, or the user discarded it).
#[tauri::command]
pub fn recovery_drop(app: AppHandle, id: String, state: State<'_, RecoveryState>) -> Result<(), String> {
  if !valid_id(&id) {
    return Err("bad id".into());
  }
  let dir = folder(&app)?;
  let _ = std::fs::remove_file(file_of(&dir, &id));
  let mut r = state.lock().unwrap();
  let before = r.list(&dir).len();
  r.list(&dir).retain(|c| c.id != id);
  if r.list(&dir).len() != before { r.save(&dir) } else { Ok(()) }
}

/// The copies there are now.
#[tauri::command]
pub fn recovery_list(app: AppHandle, state: State<'_, RecoveryState>) -> Result<Vec<Copy>, String> {
  let dir = folder(&app)?;
  Ok(state.lock().unwrap().list(&dir).clone())
}

/// A copy's bytes, to open it again. Its original may then be saved over.
#[tauri::command]
pub fn recovery_open(app: AppHandle, id: String, state: State<'_, RecoveryState>) -> Result<Response, String> {
  if !valid_id(&id) {
    return Err("bad id".into());
  }
  let dir = folder(&app)?;
  let copy = state.lock().unwrap().list(&dir).iter().find(|c| c.id == id).cloned().ok_or("This copy is no longer there.")?;
  let bytes = std::fs::read(file_of(&dir, &id)).map_err(|e| format!("Could not read the copy: {e}"))?;
  if let Some(p) = &copy.path {
    allow(&app, &[PathBuf::from(p)]);
  }
  Ok(Response::new(bytes))
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn ids_cannot_leave_the_folder() {
    assert!(valid_id("s1a2-doc_5_f90b2c78"));
    assert!(!valid_id(""));
    assert!(!valid_id("../x"));
    assert!(!valid_id("a/b"));
    assert!(!valid_id("C:x"));
    assert!(!valid_id(&"a".repeat(81)));
  }

  #[test]
  fn a_copy_replaces_its_old_entry() {
    let c = |id: &str, at| Copy { id: id.into(), path: None, name: "a.pdf".into(), at };
    let list = with_copy(vec![c("a", 1), c("b", 2)], c("a", 3));
    assert_eq!(list, vec![c("b", 2), c("a", 3)]);
  }

  #[test]
  fn entries_without_a_copy_are_left_out() {
    let dir = std::env::temp_dir().join(format!("dreampdf-recovery-test-{}", now_ms()));
    std::fs::create_dir_all(&dir).unwrap();
    let c = |id: &str| Copy { id: id.into(), path: Some("C:\\x.pdf".into()), name: "x.pdf".into(), at: 1 };
    std::fs::write(dir.join("list.json"), serde_json::to_string(&vec![c("here"), c("gone"), c("../bad")]).unwrap()).unwrap();
    std::fs::write(file_of(&dir, "here"), b"%PDF").unwrap();
    assert_eq!(read_list(&dir), vec![c("here")]);
    let _ = std::fs::remove_dir_all(&dir);
  }
}
