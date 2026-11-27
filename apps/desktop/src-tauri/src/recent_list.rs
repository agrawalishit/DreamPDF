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
  /// DreamPDF's own copy (of a pinned file), opened if the original is gone.
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub stored: Option<String>,
  /// It has a password, so no picture of it is kept.
  #[serde(default)]
  pub locked: bool,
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

/// Put an entry that was removed back where it was: the list is newest first.
pub fn restore(list: &mut Vec<Recent>, entry: Recent) {
  if list.iter().any(|e| same(&e.link, &entry.link)) {
    return;
  }
  let at = list.iter().position(|e| e.at < entry.at).unwrap_or(list.len());
  list.insert(at, entry);
}

/// A file was found again somewhere else: its entry goes on there. If the list already has that
/// place, the two become one; the copy that isn't needed any more is returned.
pub fn relink(list: &mut Vec<Recent>, from: &str, to: &str, name: &str) -> Option<String> {
  if !list.iter().any(|e| same(&e.link, from)) {
    return None;
  }
  let other = list.iter().position(|e| same(&e.link, to) && !same(&e.link, from)).map(|i| list.remove(i));
  let e = list.iter_mut().find(|e| same(&e.link, from))?;
  e.link = to.to_owned();
  e.name = name.to_owned();
  let o = other?;
  e.pinned |= o.pinned;
  if e.stored.is_some() {
    return o.stored;
  }
  e.stored = o.stored;
  None
}

// ---- bookmarks, which became pins -----------------------------------------------------

/// A bookmark as it was kept before pins.
#[derive(Deserialize, Clone, Debug, PartialEq)]
pub struct Bookmark {
  pub original: String,
  /// DreamPDF's copy. The oldest format had only paths, and no copies.
  #[serde(default)]
  pub stored: Option<String>,
}

/// `bookmarks.json`, in either of its formats. `None` if it can't be read.
pub fn read_bookmarks(raw: &[u8]) -> Option<Vec<Bookmark>> {
  let bytes = raw.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(raw);
  serde_json::from_slice::<Vec<Bookmark>>(bytes).ok().or_else(|| {
    let paths: Vec<String> = serde_json::from_slice(bytes).ok()?;
    Some(paths.into_iter().map(|original| Bookmark { original, stored: None }).collect())
  })
}

/// Make pins of bookmarks. Doing it again changes nothing.
pub fn adopt(list: &mut Vec<Recent>, bookmarks: Vec<Bookmark>, size_of: impl Fn(&Bookmark) -> Option<u64>) {
  let name_of = |path: &str| path.rsplit(['/', '\\']).next().unwrap_or_default().to_owned();
  for b in bookmarks {
    if let Some(e) = list.iter_mut().find(|e| same(&e.link, &b.original)) {
      e.pinned = true;
      e.stored = e.stored.take().or(b.stored);
      continue;
    }
    // Never opened since DreamPDF keeps a list: no page or time to go by yet (`pages` 0).
    list.push(Recent {
      name: name_of(&b.original),
      size: size_of(&b),
      pinned: true,
      pages: 0,
      page: 0,
      place: None,
      zoom: 1.0,
      fit: None,
      at: 0.0,
      locked: false,
      thumb: None,
      stored: b.stored,
      link: b.original,
    });
  }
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

  fn links(list: &[Recent]) -> Vec<&str> {
    list.iter().map(|e| e.link.as_str()).collect()
  }

  #[test]
  fn bookmarks_are_read_in_both_formats() {
    let new = read_bookmarks(br#"[{"original":"C:\\a.pdf","stored":"C:\\copies\\a.pdf"}]"#).unwrap();
    assert_eq!(new[0].stored.as_deref(), Some("C:\\copies\\a.pdf"));
    let old = read_bookmarks(b"\xEF\xBB\xBF[\"C:\\\\a.pdf\"]").unwrap();
    assert_eq!(old, vec![Bookmark { original: "C:\\a.pdf".into(), stored: None }]);
    assert!(read_bookmarks(b"oops").is_none());
    assert_eq!(read_bookmarks(b"[]"), Some(vec![]));
  }

  #[test]
  fn bookmarks_become_pins_once_and_again_without_harm() {
    let mut list = vec![];
    put(&mut list, entry("C:\\Read.pdf", 5.0));
    list[0].page = 3;
    let marks = || {
      vec![
        Bookmark { original: "C:\\Read.pdf".into(), stored: Some("C:\\copies\\Read.pdf".into()) },
        Bookmark { original: "C:\\x\\never.pdf".into(), stored: Some("C:\\copies\\never (2).pdf".into()) },
        Bookmark { original: "C:\\x\\plain.pdf".into(), stored: None },
      ]
    };
    adopt(&mut list, marks(), |_| Some(9));
    let once = list.clone();
    adopt(&mut list, marks(), |_| Some(9));
    assert_eq!(list, once);
    assert_eq!(links(&list), ["C:\\Read.pdf", "C:\\x\\never.pdf", "C:\\x\\plain.pdf"]);
    assert_eq!((list[0].page, list[0].stored.as_deref()), (3, Some("C:\\copies\\Read.pdf")));
    assert_eq!((list[1].name.as_str(), list[1].size, list[1].pages), ("never.pdf", Some(9), 0));
    assert!(list.iter().all(|e| e.pinned));
  }

  #[test]
  fn a_pin_keeps_the_copy_it_already_has() {
    let mut list = vec![entry("C:\\a.pdf", 1.0)];
    list[0].stored = Some("C:\\copies\\newer.pdf".into());
    adopt(&mut list, vec![Bookmark { original: "C:\\a.pdf".into(), stored: Some("C:\\copies\\a.pdf".into()) }], |_| None);
    assert_eq!(list[0].stored.as_deref(), Some("C:\\copies\\newer.pdf"));
  }

  #[test]
  fn what_was_removed_goes_back_where_it_was() {
    let mut list = vec![entry("c", 3.0), entry("a", 1.0)];
    restore(&mut list, entry("b", 2.0));
    restore(&mut list, entry("b", 9.0));
    restore(&mut list, entry("z", 0.0));
    assert_eq!(links(&list), ["c", "b", "a", "z"]);
  }

  #[test]
  fn a_found_file_keeps_its_page_and_its_pin() {
    let mut list = vec![entry("C:\\new\\a.pdf", 9.0), entry("C:\\old\\a.pdf", 1.0)];
    list[1].page = 4;
    list[1].pinned = true;
    list[1].stored = Some("copy".into());
    list[0].stored = Some("spare".into());
    assert_eq!(relink(&mut list, "C:\\old\\a.pdf", "C:\\new\\a.pdf", "a.pdf").as_deref(), Some("spare"));
    assert_eq!(links(&list), ["C:\\new\\a.pdf"]);
    assert_eq!((list[0].page, list[0].pinned), (4, true));
    assert_eq!(list[0].stored.as_deref(), Some("copy"));
    // Not on the list: nothing changes.
    assert_eq!(relink(&mut list, "C:\\nowhere.pdf", "C:\\new\\a.pdf", "a.pdf"), None);
    assert_eq!(list.len(), 1);
  }
}
