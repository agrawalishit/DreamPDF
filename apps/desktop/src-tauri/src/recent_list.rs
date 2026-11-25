//! The recent-files list itself: what an entry holds and the rules for keeping it. No files, no
//! Tauri, so it can be tested by itself.

use serde::{Deserialize, Serialize};

/// How many files are remembered, besides pinned ones.
pub const MAX: usize = 40;

/// Where on the page the file was left (fractions, so it doesn't depend on the zoom).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Place {
  pub top: u32,
  pub fy: f64,
  pub fx: f64,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub fit_page: Option<u32>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Recent {
  /// The file's path: what an entry is known by.
  pub link: String,
  pub name: String,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub size: Option<u64>,
  #[serde(default)]
  pub pages: u32,
  #[serde(default)]
  pub page: u32,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub place: Option<Place>,
  #[serde(default = "one")]
  pub zoom: f64,
  /// "page", "width" or nothing.
  #[serde(default)]
  pub fit: Option<String>,
  /// Last opened (ms since 1970).
  #[serde(default)]
  pub at: f64,
  #[serde(default)]
  pub pinned: bool,
  /// DreamPDF's own copy, opened if the original is gone (bookmarks, once they become pins).
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub stored: Option<String>,
  /// First page, small, as a data URL. Kept in a file of its own, so noting a page doesn't
  /// rewrite every picture.
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub thumb: Option<String>,
}

fn one() -> f64 {
  1.0
}

/// Windows doesn't tell "Notes.pdf" and "notes.pdf" apart.
pub fn same(a: &str, b: &str) -> bool {
  a == b || (cfg!(windows) && a.to_lowercase() == b.to_lowercase())
}

/// What was saved, as entries: one that can't be read is left out without losing the rest.
/// `None` if it isn't a list at all.
pub fn read(raw: &[u8]) -> Option<Vec<Recent>> {
  // Tolerate a UTF-8 byte-order mark (e.g. the file was edited in Notepad).
  let bytes = raw.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(raw);
  let list: Vec<serde_json::Value> = serde_json::from_slice(bytes).ok()?;
  Some(list.into_iter().filter_map(|v| serde_json::from_value(v).ok()).collect())
}

/// Add or update an entry. Its pin and saved copy stay as they were: only DreamPDF's own
/// commands change those. Returns whether the file was opened afresh (rather than read on).
pub fn put(list: &mut Vec<Recent>, mut entry: Recent) -> bool {
  entry.thumb = None;
  let old = list.iter().position(|e| same(&e.link, &entry.link));
  if let Some(i) = old {
    // However the path was written this time, the one that was allowed when it was added stays.
    entry.link = list[i].link.clone();
    entry.pinned = list[i].pinned;
    entry.stored = list[i].stored.clone();
    if entry.at == list[i].at {
      list[i] = entry;
      return false;
    }
    list.remove(i);
  } else {
    entry.pinned = false;
    entry.stored = None;
  }
  list.insert(0, entry);
  cap(list);
  true
}

/// Newest first; the oldest ones that aren't pinned go.
pub fn cap(list: &mut Vec<Recent>) {
  let mut room = MAX;
  list.retain(|e| {
    if e.pinned {
      return true;
    }
    let keep = room > 0;
    room = room.saturating_sub(1);
    keep
  });
}

pub fn pin(list: &mut Vec<Recent>, link: &str, pinned: bool) {
  for e in list.iter_mut().filter(|e| same(&e.link, link)) {
    e.pinned = pinned;
  }
  cap(list);
}

#[cfg(test)]
mod tests {
  use super::*;

  fn entry(link: &str, at: f64) -> Recent {
    serde_json::from_value(serde_json::json!({ "link": link, "name": "n", "at": at })).unwrap()
  }

  #[test]
  fn newest_first_and_at_most_forty() {
    let mut list = vec![];
    for i in 0..50 {
      put(&mut list, entry(&format!("C:\\{i}.pdf"), i as f64));
    }
    assert_eq!(list.len(), MAX);
    assert_eq!(list[0].link, "C:\\49.pdf");
    assert_eq!(list[39].link, "C:\\10.pdf");
  }

  #[test]
  fn pinned_files_are_never_pushed_out() {
    let mut list = vec![];
    put(&mut list, entry("C:\\keep.pdf", 0.0));
    pin(&mut list, "C:\\keep.pdf", true);
    for i in 1..60 {
      put(&mut list, entry(&format!("C:\\{i}.pdf"), i as f64));
    }
    assert_eq!(list.len(), MAX + 1);
    assert!(list.last().unwrap().pinned);
    pin(&mut list, "C:\\keep.pdf", false);
    assert_eq!(list.len(), MAX);
  }

  #[test]
  fn reading_on_updates_in_place_and_opening_moves_to_the_top() {
    let mut list = vec![];
    put(&mut list, entry("C:\\a.pdf", 1.0));
    put(&mut list, entry("C:\\b.pdf", 2.0));
    let mut a = entry("C:\\a.pdf", 1.0);
    a.page = 7;
    assert!(!put(&mut list, a));
    assert_eq!(list[1].page, 7);
    assert!(put(&mut list, entry("C:\\a.pdf", 3.0)));
    assert_eq!(list[0].link, "C:\\a.pdf");
    assert_eq!(list.len(), 2);
  }

  #[test]
  fn an_update_cannot_pin_or_claim_a_saved_copy() {
    let mut list = vec![];
    let mut a = entry("C:\\a.pdf", 1.0);
    a.pinned = true;
    a.stored = Some("C:\\Windows\\secret.txt".into());
    put(&mut list, a);
    assert!(!list[0].pinned && list[0].stored.is_none());
    list[0].pinned = true;
    list[0].stored = Some("C:\\copy.pdf".into());
    put(&mut list, entry("C:\\a.pdf", 2.0));
    assert!(list[0].pinned && list[0].stored.as_deref() == Some("C:\\copy.pdf"));
  }

  #[test]
  #[cfg(windows)]
  fn paths_ignore_case() {
    let mut list = vec![];
    put(&mut list, entry("C:\\Notes.pdf", 1.0));
    put(&mut list, entry("c:\\notes.PDF", 2.0));
    assert_eq!(list.len(), 1);
    assert_eq!((list[0].link.as_str(), list[0].at), ("C:\\Notes.pdf", 2.0));
  }

  #[test]
  fn a_damaged_file_loses_only_what_is_damaged() {
    assert!(read(b"{ not json").is_none());
    let list = read(b"\xEF\xBB\xBF[{\"link\":\"a\",\"name\":\"A\"}, 5, {\"name\":\"no link\"}, {\"link\":\"b\",\"name\":\"B\",\"zoom\":\"big\"}]").unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!((list[0].zoom, list[0].fit.clone()), (1.0, None));
  }

  #[test]
  fn what_the_page_sends_is_understood() {
    let e: Recent = serde_json::from_str(
      r#"{"link":"C:\\a.pdf","name":"a.pdf","size":12,"pages":3,"page":1,"place":{"top":1,"fy":0.25,"fx":0,"fitPage":0},"zoom":1.25,"fit":null,"at":1795614560921,"pinned":false}"#,
    )
    .unwrap();
    assert_eq!(e.place.unwrap().fit_page, Some(0));
    assert_eq!(e.at, 1795614560921.0);
  }
}
