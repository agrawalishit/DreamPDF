mod bookmarks;
mod recent;
mod recent_list;
mod recent_store;
mod recovery;

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request, Response};
#[cfg(desktop)]
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
#[cfg(desktop)]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, DragDropEvent, Emitter, Manager, WindowEvent};
use tauri_plugin_dialog::DialogExt;

/// Files the frontend may read/write: only ones the user picked, dropped, saved to,
/// or opened DreamPDF with. Nothing else on disk is reachable from the webview.
#[derive(Default)]
pub(crate) struct Files {
  pub(crate) allowed: HashSet<PathBuf>,
  allowed_dirs: HashSet<PathBuf>,
  /// Opened via command line / "Open with" and not yet picked up by the frontend.
  pending: Vec<PathBuf>,
  /// Sent by Explorer's "Merge with DreamPDF" (one launch per file), to merge into one document.
  merge_pending: Vec<PathBuf>,
}

pub(crate) type FilesState = Mutex<Files>;

#[derive(Serialize, Clone)]
pub(crate) struct OpenedFile {
  path: String,
  name: String,
}

pub(crate) fn opened(p: &Path) -> OpenedFile {
  let path = p.to_string_lossy().into_owned();
  // Android's links end in an encoded document id, like "primary%3ADownload%2Fnotes.pdf".
  let name = if is_link(&path) {
    #[cfg(target_os = "android")]
    let known = android_name(&path);
    #[cfg(not(target_os = "android"))]
    let known: Option<String> = None;
    known.unwrap_or_else(|| {
      let last = percent_decode(path.rsplit('/').next().unwrap_or_default());
      last.rsplit(['/', ':']).next().unwrap_or_default().to_owned()
    })
  } else {
    p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
  };
  OpenedFile { path, name }
}

/// The name Android shows for a content:// link (`OpenableColumns.DISPLAY_NAME`). Links from
/// Recent or a search end in a bare number, so the link itself doesn't say.
#[cfg(target_os = "android")]
fn android_name(link: &str) -> Option<String> {
  use jni::objects::{JObject, JString, JValue};
  use jni::JNIEnv;

  fn query(env: &mut JNIEnv, context: &JObject, link: &str) -> jni::errors::Result<Option<String>> {
    let resolver = env.call_method(context, "getContentResolver", "()Landroid/content/ContentResolver;", &[])?.l()?;
    let jlink = env.new_string(link)?;
    let uri = env
      .call_static_method("android/net/Uri", "parse", "(Ljava/lang/String;)Landroid/net/Uri;", &[JValue::Object(&jlink)])?
      .l()?;
    let column = env.new_string("_display_name")?;
    let columns = env.new_object_array(1, "java/lang/String", &column)?;
    let none = JObject::null();
    let cursor = env
      .call_method(
        &resolver,
        "query",
        "(Landroid/net/Uri;[Ljava/lang/String;Ljava/lang/String;[Ljava/lang/String;Ljava/lang/String;)Landroid/database/Cursor;",
        &[JValue::Object(&uri), JValue::Object(&columns), JValue::Object(&none), JValue::Object(&none), JValue::Object(&none)],
      )?
      .l()?;
    if cursor.is_null() {
      return Ok(None);
    }
    let mut name = None;
    if env.call_method(&cursor, "moveToFirst", "()Z", &[])?.z()? {
      let s = env.call_method(&cursor, "getString", "(I)Ljava/lang/String;", &[JValue::Int(0)])?.l()?;
      if !s.is_null() {
        name = Some(env.get_string(&JString::from(s))?.into());
      }
    }
    env.call_method(&cursor, "close", "()V", &[])?;
    Ok(name)
  }

  let ctx = ndk_context::android_context();
  let vm = unsafe { jni::JavaVM::from_raw(ctx.vm().cast()) }.ok()?;
  let mut env = vm.attach_current_thread().ok()?;
  let context = unsafe { JObject::from_raw(ctx.context().cast()) };
  let result = query(&mut env, &context, link);
  // A Java exception left pending would crash the next call into Java.
  if env.exception_check().unwrap_or(false) {
    let _ = env.exception_clear();
  }
  result.ok().flatten().filter(|n| !n.is_empty())
}

/// A file Android gave as a content:// link rather than a path.
fn is_link(path: &str) -> bool {
  path.starts_with("content://")
}

/// What a file dialog returned, as a key for the allowlist: a path, or Android's link.
fn picked_path(p: tauri_plugin_dialog::FilePath) -> Option<PathBuf> {
  match p {
    tauri_plugin_dialog::FilePath::Path(p) => Some(p),
    tauri_plugin_dialog::FilePath::Url(u) => Some(PathBuf::from(u.to_string())),
  }
}

#[cfg(mobile)]
fn open_link(app: &AppHandle, link: &str, write: bool) -> Result<std::fs::File, String> {
  use tauri_plugin_fs::FsExt;
  let path: tauri_plugin_fs::FilePath = link.parse().map_err(|_| format!("Not a file link: {link}"))?;
  let mut opts = tauri_plugin_fs::OpenOptions::new();
  if write {
    opts.write(true).truncate(true).create(true);
  } else {
    opts.read(true);
  }
  app.fs().open(path, opts).map_err(|e| format!("Could not open the file: {e}"))
}

/// Files on a command line, and whether it asked to merge them (`--merge`).
fn file_args<I: IntoIterator<Item = String>>(args: I) -> (Vec<PathBuf>, bool) {
  let args: Vec<String> = args.into_iter().skip(1).collect();
  let merge = args.iter().any(|a| a == "--merge");
  (args.into_iter().filter(|a| !a.starts_with("--")).map(PathBuf::from).filter(|p| p.is_file()).collect(), merge)
}

/// Write a text value for the current user. Creates the key if needed; `name` None = the key's
/// default value.
#[cfg(windows)]
fn set_registry_text(key: &str, name: Option<&str>, value: &str) {
  use windows::Win32::System::Registry::{HKEY_CURRENT_USER, REG_SZ, RegSetKeyValueW};
  use windows::core::HSTRING;
  let wide: Vec<u16> = value.encode_utf16().chain(std::iter::once(0)).collect();
  let name = name.map(HSTRING::from).unwrap_or_default();
  unsafe {
    let _ = RegSetKeyValueW(
      HKEY_CURRENT_USER,
      &HSTRING::from(key),
      &name,
      REG_SZ.0,
      Some(wide.as_ptr() as *const core::ffi::c_void),
      (wide.len() * 2) as u32,
    );
  }
}

/// Whether Windows opens PDFs with DreamPDF. Asks Windows rather than reading the registry,
/// because where it keeps the user's choice differs between versions. The answer is either
/// the file type the installer registers, or the app itself when picked from a list.
#[tauri::command]
fn is_default_pdf_app() -> bool {
  #[cfg(windows)]
  {
    // On its own thread, which can set COM up as it needs.
    return std::thread::spawn(|| unsafe {
      use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree};
      use windows::Win32::UI::Shell::{AL_EFFECTIVE, AT_FILEEXTENSION, ApplicationAssociationRegistration, IApplicationAssociationRegistration};
      use windows::core::w;
      let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
      let Ok(reg) = CoCreateInstance::<_, IApplicationAssociationRegistration>(&ApplicationAssociationRegistration, None, CLSCTX_INPROC_SERVER) else {
        return false;
      };
      let Ok(current) = reg.QueryCurrentDefault(w!(".pdf"), AT_FILEEXTENSION, AL_EFFECTIVE) else {
        return false;
      };
      let id = current.to_string().unwrap_or_default().to_lowercase();
      CoTaskMemFree(Some(current.as_ptr() as *const core::ffi::c_void));
      id == "pdf document" || id.contains("dreampdf")
    })
    .join()
    .unwrap_or(false);
  }
  // Elsewhere there's no such setting to ask about, so nothing to prompt for.
  #[cfg(not(windows))]
  true
}

/// Open Windows' Default apps page. Windows keeps this choice to itself: apps can't set it, and
/// the "Open with" dialog refuses to from an app and points here too.
#[tauri::command]
fn open_default_apps_settings() -> Result<(), String> {
  #[cfg(windows)]
  unsafe {
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    use windows::core::{PCWSTR, w};
    let result = ShellExecuteW(None, w!("open"), w!("ms-settings:defaultapps"), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL);
    // Values above 32 mean it worked.
    if result.0 as isize <= 32 {
      return Err("Windows Settings could not be opened.".into());
    }
  }
  Ok(())
}

/// Open a web address in the user's own browser: links in a PDF (after the user said yes) and the
/// project page. Only http, https and mailto, and nothing that could be read as a command.
#[tauri::command]
fn open_web_link(url: String) -> Result<(), String> {
  let lower = url.to_ascii_lowercase();
  let allowed = ["https://", "http://", "mailto:"].iter().any(|p| lower.starts_with(p));
  if !allowed || url.len() > 2048 || url.chars().any(|c| c.is_control() || c == '"') {
    return Err("This kind of link can't be opened.".into());
  }
  #[cfg(windows)]
  unsafe {
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    use windows::core::{HSTRING, PCWSTR, w};
    let target = HSTRING::from(url.as_str());
    let result = ShellExecuteW(None, w!("open"), &target, PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL);
    if result.0 as isize <= 32 {
      return Err("The link could not be opened.".into());
    }
    return Ok(());
  }
  #[cfg(not(windows))]
  Err("Opening links isn't supported here yet.".into())
}

/// Explorer's right-click "Merge with DreamPDF" for PDFs and images (current user only).
/// Written on every start so it follows the app if it moves; removed by the uninstaller.
#[cfg(windows)]
fn register_merge_verb() {
  let Ok(exe) = std::env::current_exe() else { return };
  let exe = exe.to_string_lossy().into_owned();
  let set = set_registry_text;
  for ext in ["pdf", "png", "jpg", "jpeg", "webp", "bmp", "gif"] {
    let base = format!("Software\\Classes\\SystemFileAssociations\\.{ext}\\shell\\DreamPDF.Merge");
    set(&base, None, "Merge with DreamPDF");
    set(&base, Some("Icon"), &format!("\"{exe}\",0"));
    set(&base, Some("MultiSelectModel"), "Player");
    set(&format!("{base}\\command"), None, &format!("\"{exe}\" --merge \"%1\""));
  }
}

pub(crate) fn allow(app: &AppHandle, paths: &[PathBuf]) {
  let state = app.state::<FilesState>();
  let mut f = state.lock().unwrap();
  f.allowed.extend(paths.iter().cloned());
}

#[cfg(desktop)]
fn show_main(app: &AppHandle) {
  if let Some(w) = app.get_webview_window("main") {
    let _ = w.show();
    let _ = w.unminimize();
    let _ = w.set_focus();
  }
}

pub(crate) fn percent_decode(s: &str) -> String {
  let bytes = s.as_bytes();
  let mut out = Vec::with_capacity(bytes.len());
  let mut i = 0;
  while i < bytes.len() {
    if bytes[i] == b'%' && i + 2 < bytes.len() {
      if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
        out.push(v);
        i += 3;
        continue;
      }
    }
    out.push(bytes[i]);
    i += 1;
  }
  String::from_utf8_lossy(&out).into_owned()
}

fn header(request: &Request<'_>, name: &str) -> Result<String, String> {
  request
    .headers()
    .get(name)
    .and_then(|v| v.to_str().ok())
    .map(percent_decode)
    .ok_or_else(|| format!("missing {name}"))
}

/// The file bytes sent with a write. The desktop sends them raw; Android's web view can't
/// pass raw bytes to Rust, so the phone sends `{ "b64": "..." }` instead.
pub(crate) fn body(request: &Request<'_>) -> Result<Vec<u8>, String> {
  match request.body() {
    InvokeBody::Raw(data) => Ok(data.clone()),
    InvokeBody::Json(v) => {
      use base64::Engine;
      let text = v.get("b64").and_then(|b| b.as_str()).ok_or("The file's contents didn't arrive.")?;
      base64::engine::general_purpose::STANDARD.decode(text).map_err(|e| format!("The file's contents were damaged on the way: {e}"))
    }
  }
}

// ---- commands -------------------------------------------------------------

/// Files sent by "Merge with DreamPDF" that the UI hasn't merged yet.
#[tauri::command]
fn take_merge_files(state: tauri::State<'_, FilesState>) -> Vec<OpenedFile> {
  let mut f = state.lock().unwrap();
  f.merge_pending.drain(..).map(|p| opened(&p)).collect()
}

/// Files DreamPDF was opened with that the UI hasn't loaded yet.
#[tauri::command]
fn take_pending_files(state: tauri::State<'_, FilesState>) -> Vec<OpenedFile> {
  let mut f = state.lock().unwrap();
  f.pending.drain(..).map(|p| opened(&p)).collect()
}

/// Files another Android app handed to DreamPDF ("Open with" / "Share"), as content:// links
/// the page got from the Android side. Only such links are accepted: they can't reach any
/// file the sending app didn't grant, so this can't widen the allowlist to arbitrary paths.
#[tauri::command]
fn allow_links(app: AppHandle, links: Vec<String>) -> Vec<OpenedFile> {
  let paths: Vec<PathBuf> = links.into_iter().filter(|l| is_link(l)).map(PathBuf::from).collect();
  allow(&app, &paths);
  paths.iter().map(|p| opened(p)).collect()
}

#[tauri::command]
async fn pick_files(app: AppHandle, images_only: bool) -> Vec<OpenedFile> {
  let images = ["png", "jpg", "jpeg", "webp", "gif", "bmp"];
  let all = ["pdf", "png", "jpg", "jpeg", "webp", "gif", "bmp"];
  let (label, exts): (&str, &[&str]) = if images_only { ("Images", &images) } else { ("PDFs and images", &all) };
  let picked = app.dialog().file().add_filter(label, exts).blocking_pick_files().unwrap_or_default();
  let paths: Vec<PathBuf> = picked.into_iter().filter_map(picked_path).collect();
  allow(&app, &paths);
  paths.iter().map(|p| opened(p)).collect()
}

#[tauri::command]
async fn save_dialog(app: AppHandle, default_name: String, filter_name: String, extensions: Vec<String>) -> Option<String> {
  let exts: Vec<&str> = extensions.iter().map(String::as_str).collect();
  let path = app
    .dialog()
    .file()
    .add_filter(&filter_name, &exts)
    .set_file_name(&default_name)
    .blocking_save_file()
    .and_then(picked_path)?;
  allow(&app, std::slice::from_ref(&path));
  Some(path.to_string_lossy().into_owned())
}

#[tauri::command]
async fn pick_folder(app: AppHandle) -> Option<String> {
  // Android hands out folder links that can't hold new files by name: not yet supported.
  #[cfg(mobile)]
  {
    let _ = app;
    None
  }
  #[cfg(desktop)]
  {
    let dir = app
      .dialog()
      .file()
      .set_title("Choose a folder for the files")
      .blocking_pick_folder()?
      .into_path()
      .ok()?;
    app.state::<FilesState>().lock().unwrap().allowed_dirs.insert(dir.clone());
    Some(dir.to_string_lossy().into_owned())
  }
}

#[tauri::command]
fn read_file(app: AppHandle, path: String, state: tauri::State<'_, FilesState>) -> Result<Response, String> {
  let p = PathBuf::from(&path);
  if !state.lock().unwrap().allowed.contains(&p) {
    return Err("This file wasn't opened through DreamPDF.".into());
  }
  #[cfg(mobile)]
  if is_link(&path) {
    use std::io::Read;
    let mut bytes = Vec::new();
    open_link(&app, &path, false)?.read_to_end(&mut bytes).map_err(|e| format!("Could not read the file: {e}"))?;
    return Ok(Response::new(bytes));
  }
  let _ = &app;
  std::fs::read(&p).map(Response::new).map_err(|e| format!("Could not read {path}: {e}"))
}

/// Open Explorer with a file selected. Only files DreamPDF was given.
#[tauri::command]
fn show_in_explorer(path: String, state: tauri::State<'_, FilesState>) -> Result<(), String> {
  let p = PathBuf::from(&path);
  if !state.lock().unwrap().allowed.contains(&p) {
    return Err("This file wasn't opened through DreamPDF.".into());
  }
  reveal(&p)
}

/// Show a file in Explorer, selected.
pub(crate) fn reveal(p: &Path) -> Result<(), String> {
  if !p.is_file() {
    return Err(format!("{} is no longer there.", p.display()));
  }
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    // raw_arg: explorer wants exactly /select,"path" (std's quoting would wrap it all).
    std::process::Command::new("explorer.exe")
      .raw_arg(format!("/select,\"{}\"", p.display()))
      .spawn()
      .map_err(|e| format!("Could not open Explorer: {e}"))?;
  }
  Ok(())
}

/// Overwrite / write a file the user picked (header `x-path`, raw body = bytes).
#[tauri::command]
fn write_file(app: AppHandle, request: Request<'_>, state: tauri::State<'_, FilesState>) -> Result<String, String> {
  let path = PathBuf::from(header(&request, "x-path")?);
  {
    let f = state.lock().unwrap();
    let in_dir = path.parent().is_some_and(|d| f.allowed_dirs.contains(d));
    if !f.allowed.contains(&path) && !in_dir {
      return Err("DreamPDF can only write to files you chose.".into());
    }
  }
  #[cfg(mobile)]
  if is_link(&path.to_string_lossy()) {
    use std::io::Write;
    let link = path.to_string_lossy().into_owned();
    // Have the bytes before touching the file: opening it for writing empties it.
    let bytes = body(&request)?;
    if bytes.is_empty() {
      return Err("Nothing to save: the file came out empty.".into());
    }
    open_link(&app, &link, true)?.write_all(&bytes).map_err(|e| format!("Could not write the file: {e}"))?;
    return Ok(link);
  }
  let _ = &app;
  // Write to a temp file first so a failure never leaves a half-written file.
  let mut tmp = path.clone().into_os_string();
  tmp.push(".dreampdf-tmp");
  let tmp = PathBuf::from(tmp);
  std::fs::write(&tmp, body(&request)?).map_err(|e| format!("Could not write {}: {e}", path.display()))?;
  std::fs::rename(&tmp, &path).map_err(|e| {
    let _ = std::fs::remove_file(&tmp);
    format!("Could not replace {}: {e}", path.display())
  })?;
  Ok(path.to_string_lossy().into_owned())
}

/// A file to hand to another app (Android's Share): written as `x-name` into DreamPDF's own
/// cache (`share/`, emptied first so old ones don't pile up), where its FileProvider can
/// lend it out. Returns the path for `MainActivity.Bridge.shareFile`.
#[tauri::command]
fn share_prepare(app: AppHandle, request: Request<'_>) -> Result<String, String> {
  #[cfg(mobile)]
  {
    let name = header(&request, "x-name")?;
    let file = Path::new(&name).file_name().ok_or("bad file name")?.to_owned();
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("share");
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).map_err(|e| format!("Could not get the file ready: {e}"))?;
    let bytes = body(&request)?;
    if bytes.is_empty() {
      return Err("Nothing to share: the file came out empty.".into());
    }
    let target = dir.join(file);
    std::fs::write(&target, bytes).map_err(|e| format!("Could not get the file ready: {e}"))?;
    Ok(target.to_string_lossy().into_owned())
  }
  #[cfg(desktop)]
  {
    let _ = (app, request);
    Err("Sharing is only on the phone.".into())
  }
}

/// Write `x-name` into an allowed folder `x-dir`, adding " (2)" etc. instead of overwriting.
#[tauri::command]
fn write_file_unique(request: Request<'_>, state: tauri::State<'_, FilesState>) -> Result<String, String> {
  let dir = PathBuf::from(header(&request, "x-dir")?);
  let name = header(&request, "x-name")?;
  if !state.lock().unwrap().allowed_dirs.contains(&dir) {
    return Err("DreamPDF can only write to folders you chose.".into());
  }
  let file = Path::new(&name).file_name().ok_or("bad file name")?.to_owned();
  let stem = Path::new(&file).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
  let ext = Path::new(&file).extension().map(|s| format!(".{}", s.to_string_lossy())).unwrap_or_default();
  let mut target = dir.join(&file);
  let mut n = 2;
  while target.exists() {
    target = dir.join(format!("{stem} ({n}){ext}"));
    n += 1;
  }
  std::fs::write(&target, body(&request)?).map_err(|e| format!("Could not write {}: {e}", target.display()))?;
  // DreamPDF opens what it just wrote, and may save over it later.
  state.lock().unwrap().allowed.insert(target.clone());
  Ok(target.to_string_lossy().into_owned())
}

/// Open the print dialog for the prepared pages (the UI swaps in a print-only view first).
/// The browser-style dialog shows a live preview, printer choice, pages, scale and margins,
/// and still links to the classic Windows dialog ("Print using system dialog").
#[tauri::command]
fn print_system(webview: tauri::Webview) -> Result<(), String> {
  #[cfg(windows)]
  {
    webview
      .with_webview(|pw| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{COREWEBVIEW2_PRINT_DIALOG_KIND_BROWSER, ICoreWebView2_16};
        use windows_core::Interface;
        if let Ok(core) = pw.controller().CoreWebView2() {
          if let Ok(c16) = core.cast::<ICoreWebView2_16>() {
            let _ = c16.ShowPrintUI(COREWEBVIEW2_PRINT_DIALOG_KIND_BROWSER);
          }
        }
      })
      .map_err(|e| e.to_string())
  }
  #[cfg(all(desktop, not(windows)))]
  {
    webview.print().map_err(|e| e.to_string())
  }
  #[cfg(mobile)]
  {
    let _ = webview;
    Err("Printing isn't available on this device yet.".into())
  }
}

/// Colour the native Windows 11 title bar to match the app theme ("#rrggbb").
#[tauri::command]
fn set_titlebar(window: tauri::WebviewWindow, caption: String, text: String) {
  #[cfg(windows)]
  {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Dwm::{DWMWA_BORDER_COLOR, DWMWA_CAPTION_COLOR, DWMWA_TEXT_COLOR, DwmSetWindowAttribute};
    let colorref = |hex: &str| -> Option<u32> {
      let v = u32::from_str_radix(hex.trim_start_matches('#'), 16).ok()?;
      Some(((v & 0xff) << 16) | (v & 0xff00) | ((v >> 16) & 0xff))
    };
    let Ok(raw) = window.hwnd() else { return };
    let hwnd = HWND(raw.0 as _);
    for (attr, hex) in [(DWMWA_CAPTION_COLOR, &caption), (DWMWA_BORDER_COLOR, &caption), (DWMWA_TEXT_COLOR, &text)] {
      if let Some(c) = colorref(hex) {
        unsafe {
          let _ = DwmSetWindowAttribute(hwnd, attr, &c as *const u32 as _, 4);
        }
      }
    }
  }
  #[cfg(not(windows))]
  let _ = (window, caption, text);
}

/// Whether closing the window only hides it (the default) or asks to quit.
#[cfg(desktop)]
struct KeepRunning(std::sync::atomic::AtomicBool);

#[tauri::command]
fn set_keep_running(app: AppHandle, on: bool) {
  #[cfg(desktop)]
  app.state::<KeepRunning>().0.store(on, std::sync::atomic::Ordering::Relaxed);
  #[cfg(mobile)]
  let _ = (app, on);
}

#[tauri::command]
fn quit_app(app: AppHandle) {
  app.exit(0);
}

/// Turn off the webview's own right-click menu (Save as / Refresh / Print) and browser keys
/// like F5 / Ctrl+R / Ctrl+P, so only DreamPDF's own menus and shortcuts apply.
fn lock_down_webview(window: &tauri::WebviewWindow) {
  #[cfg(not(windows))]
  let _ = window;
  #[cfg(windows)]
  let _ = window.with_webview(|pw| unsafe {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
    use windows_core::Interface;
    if let Ok(core) = pw.controller().CoreWebView2() {
      if let Ok(settings) = core.Settings() {
        let _ = settings.SetAreDefaultContextMenusEnabled(false);
        if let Ok(s3) = settings.cast::<ICoreWebView2Settings3>() {
          let _ = s3.SetAreBrowserAcceleratorKeysEnabled(false);
        }
      }
    }
  });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let (launch, merge) = file_args(std::env::args());
  let mut files = Files { allowed: launch.iter().cloned().collect(), ..Default::default() };
  if merge {
    files.merge_pending = launch;
  } else {
    files.pending = launch;
  }

  let builder = tauri::Builder::default();
  // Must be first: a second launch (shortcut, "Open with") hands its files to this instance.
  #[cfg(desktop)]
  let builder = builder
    .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
      let (paths, merge) = file_args(args);
      {
        let state = app.state::<FilesState>();
        let mut f = state.lock().unwrap();
        f.allowed.extend(paths.iter().cloned());
        if merge {
          f.merge_pending.extend(paths);
        } else {
          f.pending.extend(paths);
        }
      }
      show_main(app);
      let _ = app.emit(if merge { "merge-pending" } else { "files-pending" }, ());
    }))
    .plugin(tauri_plugin_updater::Builder::new().build());
  #[cfg(desktop)]
  let builder = builder.manage(KeepRunning(true.into()));
  #[cfg(mobile)]
  let builder = builder.plugin(tauri_plugin_fs::init()).plugin(tauri_plugin_haptics::init());

  builder
    .plugin(tauri_plugin_dialog::init())
    .manage(Mutex::new(files))
    .manage(recent::RecentsState::default())
    .manage(recovery::RecoveryState::default())
    .invoke_handler(tauri::generate_handler![
      take_pending_files,
      take_merge_files,
      allow_links,
      pick_files,
      save_dialog,
      pick_folder,
      read_file,
      show_in_explorer,
      write_file,
      write_file_unique,
      share_prepare,
      print_system,
      recent::recent_list,
      recent::recent_pictures,
      recent::recent_put,
      recent::recent_remove,
      recent::recent_pin,
      recent::recent_clear,
      recent::recent_missing,
      recent::recent_open,
      recent::recent_restore,
      recent::recent_relink,
      recent::recent_reveal,
      recent::recent_show_copies,
      recovery::recovery_put,
      recovery::recovery_drop,
      recovery::recovery_list,
      recovery::recovery_open,
      set_keep_running,
      set_titlebar,
      is_default_pdf_app,
      open_default_apps_settings,
      open_web_link,
      quit_app
    ])
    .on_window_event(|window, event| match event {
      // Closing the window only hides it: documents and edits stay in memory.
      // Quit from the tray icon (or end the process) to really exit. With "Keep running" off,
      // closing is quitting: the UI asks about unsaved changes first, and calls quit_app.
      #[cfg(desktop)]
      WindowEvent::CloseRequested { api, .. } => {
        api.prevent_close();
        if window.state::<KeepRunning>().0.load(std::sync::atomic::Ordering::Relaxed) {
          let _ = window.hide();
        } else {
          let _ = window.app_handle().emit("quit-requested", ());
        }
      }
      WindowEvent::DragDrop(DragDropEvent::Drop { paths, position }) => {
        let app = window.app_handle();
        allow(app, paths);
        let _ = app.emit(
          "files-dropped",
          serde_json::json!({
            "files": paths.iter().filter(|p| p.is_file()).map(|p| opened(p)).collect::<Vec<_>>(),
            "x": position.x,
            "y": position.y,
          }),
        );
      }
      _ => {}
    })
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }

      if let Some(w) = app.get_webview_window("main") {
        lock_down_webview(&w);
      }
      // Release builds only: a test build mustn't point Explorer at itself.
      #[cfg(windows)]
      if !cfg!(debug_assertions) {
        std::thread::spawn(register_merge_verb);
      }

      #[cfg(desktop)]
      tray(app)?;
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}

/// The tray icon: the window only hides on close, so this is how to get back and to quit.
#[cfg(desktop)]
fn tray(app: &tauri::App) -> tauri::Result<()> {
      let show = MenuItem::with_id(app, "show", "Open DreamPDF", true, None::<&str>)?;
      let quit = MenuItem::with_id(app, "quit", "Quit DreamPDF", true, None::<&str>)?;
      let menu = Menu::with_items(app, &[&show, &PredefinedMenuItem::separator(app)?, &quit])?;
      TrayIconBuilder::with_id("main")
        .icon(app.default_window_icon().cloned().expect("app icon"))
        .tooltip("DreamPDF")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id.as_ref() {
          "show" => show_main(app),
          "quit" => {
            // Let the UI warn about unexported changes first; it calls quit_app.
            show_main(app);
            let _ = app.emit("quit-requested", ());
          }
          _ => {}
        })
        .on_tray_icon_event(|tray, event| {
          if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
            show_main(tray.app_handle());
          }
        })
        .build(app)?;
      Ok(())
}
