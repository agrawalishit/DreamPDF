//! DreamPDF's own copies of pinned files, in `<app data>/Bookmarks/` (pins used to be called
//! bookmarks). A pinned file still opens after the original is moved or deleted. Which copy
//! belongs to which file is in the recent list (recent.rs).
//!
//! `<app data>/bookmarks.json` is the list as it was kept before pins. It is only read (to move
//! each bookmark over, once) and stays where it is as a backup.

use std::path::{Path, PathBuf};
use std::time::SystemTime;

/// The folder holding the copies (created on demand).
pub fn folder(data: &Path) -> Result<PathBuf, String> {
  let dir = data.join("Bookmarks");
  std::fs::create_dir_all(&dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
  Ok(dir)
}

/// Copy `original` into `dir` under its own name ("name (2).pdf" if that's taken).
pub fn store(dir: &Path, original: &Path) -> Result<PathBuf, String> {
  let file = original.file_name().ok_or("bad file name")?;
  let stem = Path::new(file).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
  let ext = Path::new(file).extension().map(|s| format!(".{}", s.to_string_lossy())).unwrap_or_default();
  let fail = |e: std::io::Error| format!("Could not copy {}: {e}", original.display());
  let mut target = dir.join(file);
  for n in 2.. {
    // Claims the name, so two copies made at once can't end up in one file.
    match std::fs::OpenOptions::new().write(true).create_new(true).open(&target) {
      Ok(_) => break,
      Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => target = dir.join(format!("{stem} ({n}){ext}")),
      Err(e) => return Err(fail(e)),
    }
  }
  std::fs::copy(original, &target).map(|_| target.clone()).map_err(|e| {
    let _ = std::fs::remove_file(&target);
    fail(e)
  })
}

fn modified(p: &Path) -> Option<SystemTime> {
  std::fs::metadata(p).and_then(|m| m.modified()).ok()
}

/// Bring a copy up to date if the original changed. Whole or not at all.
pub fn refresh(original: &Path, stored: &Path) {
  if modified(original) <= modified(stored) {
    return;
  }
  let mut tmp = stored.as_os_str().to_owned();
  tmp.push(".dreampdf-tmp");
  if std::fs::copy(original, &tmp).and_then(|_| std::fs::rename(&tmp, stored)).is_err() {
    let _ = std::fs::remove_file(&tmp);
  }
}

/// Delete a copy: only ever inside our own folder, never the original.
pub fn delete(dir: &Path, stored: &str) {
  if Path::new(stored).parent() == Some(dir) {
    let _ = std::fs::remove_file(stored);
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("dreampdf-copies-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(dir.join("copies")).unwrap();
    dir
  }

  #[test]
  fn copies_keep_their_name_and_never_replace_each_other() {
    let dir = scratch("names");
    let (copies, file) = (dir.join("copies"), dir.join("notes.pdf"));
    std::fs::write(&file, "one").unwrap();
    let a = store(&copies, &file).unwrap();
    std::fs::write(&file, "two").unwrap();
    let b = store(&copies, &file).unwrap();
    assert_eq!((a, b), (copies.join("notes.pdf"), copies.join("notes (2).pdf")));
    assert_eq!(std::fs::read_to_string(copies.join("notes.pdf")).unwrap(), "one");
    assert!(store(&copies, &dir.join("gone.pdf")).is_err());
    assert!(!copies.join("gone.pdf").exists(), "a copy that failed leaves nothing behind");
    let _ = std::fs::remove_dir_all(&dir);
  }

  #[test]
  fn a_copy_follows_a_newer_original_only() {
    let dir = scratch("refresh");
    let (copy, file) = (dir.join("copies").join("a.pdf"), dir.join("a.pdf"));
    std::fs::write(&copy, "old").unwrap();
    refresh(&file, &copy);
    assert_eq!(std::fs::read_to_string(&copy).unwrap(), "old", "no original: the copy is all there is");
    std::thread::sleep(std::time::Duration::from_millis(30));
    std::fs::write(&file, "new").unwrap();
    refresh(&file, &copy);
    assert_eq!(std::fs::read_to_string(&copy).unwrap(), "new");
    let _ = std::fs::remove_dir_all(&dir);
  }

  #[test]
  fn only_files_in_our_folder_are_deleted() {
    let dir = scratch("delete");
    let (mine, other) = (dir.join("copies").join("a.pdf"), dir.join("a.pdf"));
    std::fs::write(&mine, "").unwrap();
    std::fs::write(&other, "").unwrap();
    delete(&dir.join("copies"), &other.to_string_lossy());
    assert!(other.exists());
    delete(&dir.join("copies"), &mine.to_string_lossy());
    assert!(!mine.exists());
    let _ = std::fs::remove_dir_all(&dir);
  }
}
