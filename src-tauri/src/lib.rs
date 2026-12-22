pub mod commands;
pub mod history_store;
pub mod logging;
pub mod menu;
pub mod models;
pub mod watcher;

use commands::history_ops::HistoryState;
use commands::{dialogs, export_ops, fs_ops, history_ops, image_ops, ocr_ops, search_ops};
use history_store::{HistoryStore, RecentEntries};
use menu::{build_app_menu, handle_menu_event};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager, RunEvent, State, WindowEvent};

pub struct AppState {
    pub force_close: Arc<AtomicBool>,
    pub menu_is_english: Arc<AtomicBool>,
    pub frontend_ready: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct PendingOpenedFiles(pub Mutex<Vec<String>>);

pub fn is_supported_open_path(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|ext| ext.to_str())
            .map(|ext| ext.to_ascii_lowercase())
            .as_deref(),
        Some("md" | "mdx" | "markdown" | "pdf")
    )
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
fn is_markdown_open_path(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|ext| ext.to_str())
            .map(|ext| ext.to_ascii_lowercase())
            .as_deref(),
        Some("md" | "mdx" | "markdown")
    )
}

fn push_unique_supported_paths<I: IntoIterator<Item = String>>(
    target: &mut Vec<String>,
    paths: I,
) -> Vec<String> {
    let mut added = Vec::new();
    for path_str in paths {
        if !is_supported_open_path(Path::new(&path_str)) {
            continue;
        }
        if !target.contains(&path_str) {
            target.push(path_str.clone());
            added.push(path_str);
        }
    }
    added
}

impl PendingOpenedFiles {
    pub fn push_paths<I: IntoIterator<Item = String>>(&self, paths: I) -> Vec<String> {
        let mut queue = self.0.lock().unwrap_or_else(|e| e.into_inner());
        push_unique_supported_paths(&mut queue, paths)
    }

    pub fn consume(&self) -> Vec<String> {
        let mut queue = self.0.lock().unwrap_or_else(|e| e.into_inner());
        std::mem::take(&mut *queue)
    }

    #[cfg(any(target_os = "macos", target_os = "ios"))]
    pub fn push_or_prepare_emit<I: IntoIterator<Item = String>>(
        &self,
        frontend_ready: &AtomicBool,
        paths: I,
    ) -> Option<Vec<String>> {
        let mut queue = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if frontend_ready.load(Ordering::SeqCst) {
            let mut deduped = Vec::new();
            push_unique_supported_paths(&mut deduped, paths);
            if deduped.is_empty() {
                None
            } else {
                Some(deduped)
            }
        } else {
            push_unique_supported_paths(&mut queue, paths);
            None
        }
    }
}

pub(crate) fn refresh_app_menu(
    app: &tauri::AppHandle,
    recents: &RecentEntries,
    is_english: bool,
) {
    match build_app_menu(app, is_english, recents) {
        Ok(menu) => {
            if let Err(err) = app.set_menu(menu) {
                logging::log_warn(&format!("[menu] Failed to update app menu: {err}"));
            }
        }
        Err(err) => {
            logging::log_warn(&format!("[menu] Failed to build app menu: {err}"));
        }
    }
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppDiagnostics {
    pub history_available: bool,
    pub log_file_path: Option<String>,
    pub version: String,
}

pub struct AppDiagnosticsState {
    pub history_available: bool,
    pub log_file_path: Option<String>,
}

fn resolve_log_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    {
        if let Ok(home) = app.path().home_dir() {
            return Some(home.join("Library").join("Logs").join("OpenMD"));
        }
    }
    app.path().app_log_dir().ok()
}

#[tauri::command]
fn get_app_diagnostics(
    app: tauri::AppHandle,
    state: State<AppDiagnosticsState>,
) -> AppDiagnostics {
    AppDiagnostics {
        history_available: state.history_available,
        log_file_path: state.log_file_path.clone(),
        version: app.package_info().version.to_string(),
    }
}

#[tauri::command]
fn set_menu_language(
    app: tauri::AppHandle,
    state: State<AppState>,
    history_state: State<HistoryState>,
    lang: String,
) -> Result<(), String> {
    let is_en = lang == "en";
    state.menu_is_english.store(is_en, Ordering::SeqCst);
    let recents = history_state
        .store()
        .ok()
        .and_then(|s| s.get_recents().ok())
        .unwrap_or_default();
    let menu = build_app_menu(&app, is_en, &recents).map_err(|e| e.to_string())?;
    app.set_menu(menu).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn consume_pending_opened_files(
    app_state: State<AppState>,
    pending: State<PendingOpenedFiles>,
) -> Vec<String> {
    let mut queue = pending.0.lock().unwrap_or_else(|e| e.into_inner());
    app_state.frontend_ready.store(true, Ordering::SeqCst);
    std::mem::take(&mut *queue)
}

#[tauri::command]
fn close_window(
    window: tauri::Window,
    state: State<AppState>,
    force: Option<bool>,
) -> Result<(), String> {
    if force.unwrap_or(false) {
        state.force_close.store(true, Ordering::SeqCst);
        let _ = window.close();
    } else {
        let _ = window.emit("app:window-closing", ());
    }
    Ok(())
}

#[tauri::command]
fn get_default_documents_dir(app: tauri::AppHandle) -> Result<String, String> {
    app.path()
        .document_dir()
        .map(|p| p.to_string_lossy().to_string())
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn toggle_maximize(window: tauri::Window) -> Result<(), String> {
    if let Ok(is_max) = window.is_maximized() {
        if is_max {
            let _ = window.unmaximize();
        } else {
            let _ = window.maximize();
        }
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn apply_macos_dock_icon() {
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};

    const ICON_BYTES: &[u8] = include_bytes!("../icons/128x128@2x.png");
    unsafe {
        let ns_data: *mut AnyObject = msg_send![
            class!(NSData),
            dataWithBytes: ICON_BYTES.as_ptr(),
            length: ICON_BYTES.len()
        ];
        if ns_data.is_null() {
            return;
        }
        let alloc: *mut AnyObject = msg_send![class!(NSImage), alloc];
        if alloc.is_null() {
            return;
        }
        let ns_image: *mut AnyObject = msg_send![alloc, initWithData: ns_data];
        if ns_image.is_null() {
            return;
        }
        let ns_app: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
        if !ns_app.is_null() {
            let _: () = msg_send![ns_app, setApplicationIconImage: ns_image];
        }
        let _: () = msg_send![ns_image, release];
    }
}

#[tauri::command]
fn set_window_theme(
    app: tauri::AppHandle,
    window: tauri::Window,
    theme: String,
) -> Result<(), String> {
    let tauri_theme = match theme.as_str() {
        "light" => Some(tauri::Theme::Light),
        "dark" => Some(tauri::Theme::Dark),
        _ => None,
    };
    app.set_theme(tauri_theme);
    let _ = window.set_theme(tauri_theme);

    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::{
            NSAppearance, NSAppearanceCustomization, NSAppearanceNameAqua,
            NSAppearanceNameDarkAqua, NSWindow,
        };
        let win_clone = window.clone();
        let theme_clone = theme.clone();
        let _ = app.run_on_main_thread(move || {
            if let Ok(window_ptr) = win_clone.ns_window()
                && !window_ptr.is_null()
            {
                unsafe {
                    let ns_window = &*window_ptr.cast::<NSWindow>();
                    let appearance = match theme_clone.as_str() {
                        "light" => NSAppearance::appearanceNamed(NSAppearanceNameAqua),
                        "dark" => NSAppearance::appearanceNamed(NSAppearanceNameDarkAqua),
                        _ => None,
                    };
                    ns_window.setAppearance(appearance.as_deref());
                }
            }
        });
    }

    Ok(())
}

#[tauri::command]
fn cancel_close(state: State<AppState>) -> Result<(), String> {
    state.force_close.store(false, Ordering::SeqCst);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let force_close = Arc::new(AtomicBool::new(false));
    let force_close_window = Arc::clone(&force_close);
    let force_close_exit = Arc::clone(&force_close);

    let app = tauri::Builder::default()
        .manage(AppState {
            force_close: Arc::clone(&force_close),
            menu_is_english: Arc::new(AtomicBool::new(false)),
            frontend_ready: Arc::new(AtomicBool::new(false)),
        })
        .manage(PendingOpenedFiles::default())
        .plugin(tauri_plugin_opener::init())
        .register_asynchronous_uri_scheme_protocol("openmd-asset", |ctx, request, responder| {
            let query = request.uri().query().unwrap_or_default().to_string();
            let fallback_dirs = image_ops::collect_fallback_dirs(ctx.app_handle());

            tauri::async_runtime::spawn_blocking(move || {
                let (status, mime, body) =
                    image_ops::handle_openmd_asset_request(&query, fallback_dirs);
                let cache_control = if status == 200 {
                    "private, max-age=300"
                } else {
                    "no-store"
                };
                let response = tauri::http::Response::builder()
                    .status(status)
                    .header(tauri::http::header::CONTENT_TYPE, mime)
                    .header(tauri::http::header::CACHE_CONTROL, cache_control)
                    .header("X-Content-Type-Options", "nosniff")
                    .body(body)
                    .unwrap_or_else(|_| {
                        tauri::http::Response::builder()
                            .status(500)
                            .header(
                                tauri::http::header::CONTENT_TYPE,
                                "text/plain; charset=utf-8",
                            )
                            .header("X-Content-Type-Options", "nosniff")
                            .body(b"Internal Server Error".to_vec())
                            .expect("static error response must build")
                    });
                responder.respond(response);
            });
        })
        .setup(|app| {
            #[cfg(target_os = "macos")]
            apply_macos_dock_icon();

            let handle = app.handle();
            let log_file_path = resolve_log_dir(handle)
                .and_then(logging::init_logger)
                .map(|p| p.to_string_lossy().to_string());
            logging::log_info(&format!("OpenMD {} starting", app.package_info().version));

            let history_store = match app.path().app_local_data_dir() {
                Ok(data_dir) => {
                    let db_path = data_dir.join("history.db");
                    match HistoryStore::open(db_path) {
                        Ok(store) => Some(Arc::new(store)),
                        Err(err) => {
                            logging::log_error(&format!(
                                "[history] Failed to open history store: {err}"
                            ));
                            None
                        }
                    }
                }
                Err(err) => {
                    logging::log_error(&format!(
                        "[history] Failed to resolve app_local_data_dir: {err}"
                    ));
                    None
                }
            };
            let initial_recents = history_store
                .as_ref()
                .and_then(|s| s.get_recents().ok())
                .unwrap_or_default();
            let menu = build_app_menu(handle, false, &initial_recents)?;
            app.set_menu(menu)?;

            let history_available = history_store.is_some();
            app.manage(HistoryState(history_store));
            let workspace_watcher = Arc::new(watcher::WorkspaceWatcher::new(Some(handle.clone())));
            app.manage(watcher::WatcherState(workspace_watcher));
            app.manage(AppDiagnosticsState {
                history_available,
                log_file_path,
            });

            // Scope asset protocol to user document directories; opened workspaces/files are added dynamically
            let asset_scope = app.asset_protocol_scope();
            for dir in [
                app.path().document_dir(),
                app.path().download_dir(),
                app.path().desktop_dir(),
                app.path().picture_dir(),
                app.path().temp_dir(),
            ]
            .into_iter()
            .flatten()
            {
                let _ = asset_scope.allow_directory(dir, true);
            }

            Ok(())
        })
        .on_menu_event(|app, event| {
            handle_menu_event(app, event.id().as_ref());
        })
        .on_window_event(move |window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event
                && !force_close_window.load(Ordering::SeqCst)
            {
                api.prevent_close();
                let _ = window.emit("app:window-closing", ());
            }
        })
        .invoke_handler(tauri::generate_handler![
            fs_ops::read_file,
            fs_ops::write_file,
            fs_ops::scan_directory,
            fs_ops::scan_directory_shallow,
            fs_ops::create_file,
            fs_ops::create_directory,
            fs_ops::rename_file,
            fs_ops::delete_file,
            fs_ops::get_available_path,
            fs_ops::show_in_folder,
            image_ops::save_image,
            image_ops::read_image_base64,
            dialogs::open_file_dialog,
            dialogs::open_pdf_dialog,
            dialogs::open_image_dialog,
            dialogs::save_file_dialog,
            dialogs::open_directory_dialog,
            export_ops::save_html,
            export_ops::export_pdf_native,
            ocr_ops::process_pdf_ocr,
            ocr_ops::ocr_image_file,
            ocr_ops::ocr_clipboard_image,
            history_ops::history_get_settings,
            history_ops::history_update_settings,
            history_ops::history_list_snapshots,
            history_ops::history_list_snapshots_by_file_id,
            history_ops::history_get_snapshot_content,
            history_ops::history_diff_snapshot,
            history_ops::diff_strings,
            history_ops::history_record_pre_restore,
            history_ops::history_restore_snapshot,
            history_ops::history_list_deleted_files,
            history_ops::history_recover_file,
            history_ops::history_delete_file_history,
            history_ops::history_clear_all,
            history_ops::history_get_stats,
            history_ops::session_load_drafts,
            history_ops::session_save_drafts,
            history_ops::session_get_prefs,
            history_ops::session_set_pref,
            history_ops::recents_get,
            history_ops::recents_add,
            history_ops::recents_clear,
            watcher::watcher_set_targets,
            search_ops::search_workspace_files,
            search_ops::list_workspace_files,
            consume_pending_opened_files,
            set_menu_language,
            get_default_documents_dir,
            toggle_maximize,
            set_window_theme,
            close_window,
            cancel_close,
            get_app_diagnostics,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(move |app_handle, event| {
        match event {
            RunEvent::ExitRequested { api, code, .. } => {
                if !force_close_exit.load(Ordering::SeqCst)
                    && code.is_none()
                    && let Some(window) = app_handle.get_webview_window("main")
                {
                    api.prevent_exit();
                    let _ = window.emit("app:window-closing", ());
                }
            }
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            RunEvent::Opened { urls } => {
                let mut paths = Vec::new();
                for url in urls {
                    if let Ok(path) = url.to_file_path()
                        && is_supported_open_path(&path)
                    {
                        if is_markdown_open_path(&path) {
                            image_ops::register_asset_file_parent(&path);
                            image_ops::allow_asset_file_parent(app_handle, &path);
                        }
                        paths.push(path.to_string_lossy().to_string());
                    }
                }
                if !paths.is_empty() {
                    let pending = app_handle.state::<PendingOpenedFiles>();
                    let app_state = app_handle.state::<AppState>();
                    if let Some(emit_paths) =
                        pending.push_or_prepare_emit(&app_state.frontend_ready, paths)
                    {
                        let _ = app_handle.emit("app:open-files", emit_paths);
                    }
                }
            }
            _ => {}
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::tempdir;

    #[tokio::test]
    async fn test_get_available_path() {
        let dir = tempdir().unwrap();
        let base = dir.path().to_str().unwrap().to_string();

        let path1 = fs_ops::get_available_path(base.clone(), "Test.md".to_string())
            .await
            .unwrap();
        assert!(path1.ends_with("Test.md"));

        // Create the file so it collides
        fs::write(&path1, "hello").unwrap();

        let path2 = fs_ops::get_available_path(base.clone(), "Test.md".to_string())
            .await
            .unwrap();
        assert!(path2.ends_with("Test 2.md"));

        fs::write(&path2, "hello 2").unwrap();

        let path3 = fs_ops::get_available_path(base.clone(), "Test.md".to_string())
            .await
            .unwrap();
        assert!(path3.ends_with("Test 3.md"));

        // If candidate already has numbering like "Test 2.md", it should properly increment to "Test 3.md"
        let path4 = fs_ops::get_available_path(base.clone(), "Test 2.md".to_string())
            .await
            .unwrap();
        assert!(path4.ends_with("Test 3.md"));

        // If candidate has numbering like "Test2.md" with Test2 created on disk
        fs::write(dir.path().join("Test2.md"), "hello test2").unwrap();
        let path5 = fs_ops::get_available_path(base, "Test2.md".to_string())
            .await
            .unwrap();
        assert!(path5.ends_with("Test 3.md"));
    }

    #[tokio::test]
    async fn test_save_image() {
        let dir = tempdir().unwrap();
        let base = dir.path().to_str().unwrap().to_string();

        // 1x1 transparent PNG in base64
        let b64 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
        let res = image_ops::save_image(base.clone(), b64.to_string(), "image/png".to_string())
            .await
            .unwrap();

        assert!(res.starts_with("assets/paste-"));
        assert!(res.ends_with(".png"));

        let file_path = dir.path().join(&res);
        assert!(file_path.exists());
        assert_eq!(fs::metadata(&file_path).unwrap().len(), 70);

        // Test resolve_and_read_image_base64 with relative path and base_dir
        let allowed_fallbacks = vec![dir.path().to_path_buf()];
        let read_res = image_ops::resolve_and_read_image_base64(
            res.clone(),
            Some(base.clone()),
            allowed_fallbacks.clone(),
        )
        .await
        .unwrap();
        assert!(read_res.starts_with("data:image/png;base64,"));

        // Test resolve_and_read_image_base64 with absolute path
        let abs_read = image_ops::resolve_and_read_image_base64(
            file_path.to_str().unwrap().to_string(),
            None,
            allowed_fallbacks.clone(),
        )
        .await
        .unwrap();
        assert!(abs_read.starts_with("data:image/png;base64,"));

        // Test subfolder asset resolution & percent-encoded Turkish characters (NFC/NFD/ASCII fallback)
        let sub_dir = dir.path().join("assets").join("Turkce_Belge_Ornegi");
        fs::create_dir_all(&sub_dir).unwrap();
        let sub_img = sub_dir.join("Turkce_Belge_Ornegi-p1-1.png");
        fs::copy(&file_path, &sub_img).unwrap();

        // 1) Requesting via percent-encoded Turkish path when disk file is ASCII-sanitized
        let encoded_tr = "assets/T%C3%BCrk%C3%A7e_Belge_%C3%96rne%C4%9Fi/T%C3%BCrk%C3%A7e_Belge_%C3%96rne%C4%9Fi-p1-1.png";
        let tr_res = image_ops::resolve_and_read_image_base64(
            encoded_tr.to_string(),
            Some(base.clone()),
            allowed_fallbacks.clone(),
        )
        .await
        .unwrap();
        assert!(tr_res.starts_with("data:image/png;base64,"));

        // 2) Requesting flat path (assets/Turkce_Belge_Ornegi-p1-1.png) when image is inside subfolder
        let flat_req = "assets/Turkce_Belge_Ornegi-p1-1.png";
        let flat_res = image_ops::resolve_and_read_image_base64(
            flat_req.to_string(),
            None,
            allowed_fallbacks.clone(),
        )
        .await
        .unwrap();
        assert!(flat_res.starts_with("data:image/png;base64,"));

        // 3) Requesting path with spaces/parentheses/hyphens when disk file is sanitized
        let punct_req = "assets/Türkçe - Belge (Örneği)/Türkçe - Belge (Örneği)-p1-1.png";
        let punct_res = image_ops::resolve_and_read_image_base64(
            punct_req.to_string(),
            Some(format!("{}/nonexistent\n{}", base, base)),
            allowed_fallbacks,
        )
        .await
        .unwrap();
        assert!(punct_res.starts_with("data:image/png;base64,"));
    }

    #[test]
    fn test_scan_dir_markdown_filtering() {
        let dir = tempdir().unwrap();
        let root = dir.path();

        // Create test markdown and non-markdown files
        fs::write(root.join("doc.md"), "# Title").unwrap();
        fs::write(root.join("note.mdx"), "# MDX").unwrap();
        fs::write(root.join("ignore.js"), "console.log()").unwrap();

        // Subfolder with markdown
        let sub_md = root.join("docs");
        fs::create_dir(&sub_md).unwrap();
        fs::write(sub_md.join("chapter.md"), "content").unwrap();

        // Subfolder with only non-markdown (should be pruned when markdown_only is true)
        let sub_img = root.join("images");
        fs::create_dir(&sub_img).unwrap();
        fs::write(sub_img.join("logo.png"), "fake png bytes").unwrap();

        // Truly empty subfolder (should be kept)
        let sub_empty = root.join("empty_folder");
        fs::create_dir(&sub_empty).unwrap();

        let items = fs_ops::scan_dir_recursive(root, 0, 4, true);

        let names: Vec<&str> = items.iter().map(|i| i.name.as_str()).collect();
        assert!(names.contains(&"docs"));
        assert!(names.contains(&"empty_folder"));
        assert!(!names.contains(&"images"), "images folder with no markdown must be pruned");
        assert!(names.contains(&"doc.md"));
        assert!(names.contains(&"note.mdx"));
        assert!(!names.contains(&"ignore.js"));
    }

    #[test]
    fn test_scan_dir_single_pass_and_lazy_depth_flag() {
        let dir = tempdir().unwrap();
        let root = dir.path();

        // 5-level nested tree: a/b/c/d/e/deep.md
        let deep_dir = root.join("a").join("b").join("c").join("d").join("e");
        fs::create_dir_all(&deep_dir).unwrap();
        fs::write(deep_dir.join("deep.md"), "# Deep Note").unwrap();

        // Folder with only non-markdown asset (must be pruned when markdown_only = true)
        let images_dir = root.join("images");
        fs::create_dir(&images_dir).unwrap();
        fs::write(images_dir.join("logo.png"), "png").unwrap();

        // Truly empty folder (must be kept)
        let empty_dir = root.join("empty");
        fs::create_dir(&empty_dir).unwrap();

        // Initial scan (max_depth = 2)
        let items = fs_ops::scan_dir_single_pass(root, 0, 2, true);
        let root_names: Vec<&str> = items.iter().map(|i| i.name.as_str()).collect();
        assert!(!root_names.contains(&"images"), "images/ with only .png must be pruned");
        assert!(root_names.contains(&"empty"), "empty/ must be kept");
        assert!(root_names.contains(&"a"), "a/ must be present");

        let empty_item = items.iter().find(|i| i.name == "empty").unwrap();
        assert_eq!(empty_item.has_unloaded_children, None);
        assert!(empty_item.children.as_ref().unwrap().is_empty());

        let a_item = items.iter().find(|i| i.name == "a").unwrap();
        assert_eq!(a_item.has_unloaded_children, None);
        let b_item = a_item
            .children
            .as_ref()
            .unwrap()
            .iter()
            .find(|i| i.name == "b")
            .unwrap();
        assert_eq!(b_item.has_unloaded_children, None);
        let c_item = b_item
            .children
            .as_ref()
            .unwrap()
            .iter()
            .find(|i| i.name == "c")
            .unwrap();
        assert_eq!(c_item.has_unloaded_children, Some(true));
        assert!(c_item.children.as_ref().unwrap().is_empty());

        // Verify camelCase serialization and skip_serializing_if = "Option::is_none"
        let c_json = serde_json::to_string(c_item).unwrap();
        assert!(c_json.contains("\"hasUnloadedChildren\":true"));
        let empty_json = serde_json::to_string(empty_item).unwrap();
        assert!(!empty_json.contains("hasUnloadedChildren"));

        // Shallow scan on a/b/c -> returns d with has_unloaded_children == Some(true)
        let c_children = fs_ops::scan_dir_shallow(&root.join("a/b/c"), true);
        assert_eq!(c_children.len(), 1);
        assert_eq!(c_children[0].name, "d");
        assert_eq!(c_children[0].has_unloaded_children, Some(true));
        assert!(c_children[0].children.as_ref().unwrap().is_empty());

        // Shallow scan on a/b/c/d -> returns e with has_unloaded_children == Some(true)
        let d_children = fs_ops::scan_dir_shallow(&root.join("a/b/c/d"), true);
        assert_eq!(d_children.len(), 1);
        assert_eq!(d_children[0].name, "e");
        assert_eq!(d_children[0].has_unloaded_children, Some(true));

        // Shallow scan on a/b/c/d/e -> reaches deep.md with no fixed 4-level limit
        let e_children = fs_ops::scan_dir_shallow(&root.join("a/b/c/d/e"), true);
        assert_eq!(e_children.len(), 1);
        assert_eq!(e_children[0].name, "deep.md");
        assert!(!e_children[0].is_directory);
        assert_eq!(e_children[0].has_unloaded_children, None);
    }

    #[test]
    fn test_ocr_payload_parsing() {
        let sample_progress = r#"{"type":"progress","page":2,"totalPages":5,"percent":40}"#;
        let progress: ocr_ops::OCRProgressPayload = serde_json::from_str(sample_progress).unwrap();
        assert_eq!(progress.page, 2);
        assert_eq!(progress.total_pages, 5);
        assert_eq!(progress.percent, 40);

        // Backward compatibility: payload without extractedImages or images
        let sample_result = r##"{"type":"result","success":true,"totalPages":1,"processedPages":1,"markdown":"# Baslik\n\nIcerik","pages":[{"pageNumber":1,"isOcr":true,"text":"# Baslik\n\nIcerik"}],"error":null}"##;
        let result: ocr_ops::OCRResult = serde_json::from_str(sample_result).unwrap();
        assert!(result.success);
        assert_eq!(result.total_pages, 1);
        assert_eq!(result.pages.len(), 1);
        assert_eq!(result.pages[0].page_number, 1);
        assert!(result.pages[0].is_ocr);
        assert!(result.pages[0].images.is_empty());
        assert!(result.extracted_images.is_empty());
        assert_eq!(result.markdown, "# Baslik\n\nIcerik");

        // Payload with extractedImages and page images
        let sample_with_assets = r##"{"type":"result","success":true,"totalPages":2,"processedPages":2,"markdown":"# Page 1\n\n![Görsel](assets/img-p1-1.png)","pages":[{"pageNumber":1,"isOcr":false,"text":"# Page 1\n\n![Görsel](assets/img-p1-1.png)","images":["assets/img-p1-1.png"]},{"pageNumber":2,"isOcr":true,"text":"Page 2 text","images":[]}],"extractedImages":["assets/img-p1-1.png"],"error":null}"##;
        let result_assets: ocr_ops::OCRResult = serde_json::from_str(sample_with_assets).unwrap();
        assert!(result_assets.success);
        assert_eq!(result_assets.total_pages, 2);
        assert_eq!(result_assets.processed_pages, 2);
        assert_eq!(result_assets.extracted_images, vec!["assets/img-p1-1.png"]);
        assert_eq!(result_assets.pages[0].images, vec!["assets/img-p1-1.png"]);
        assert!(result_assets.pages[1].images.is_empty());
    }

    #[tokio::test]
    async fn test_fs_ops_security_and_utf8() {
        let dir = tempdir().unwrap();
        let base = dir.path().to_str().unwrap().to_string();

        assert!(fs_ops::create_file_inner(base.clone(), "../escape.md".to_string()).await.is_err());
        assert!(fs_ops::create_file_inner(base.clone(), "sub/file.md".to_string()).await.is_err());
        assert!(fs_ops::create_file_inner(base.clone(), "..".to_string()).await.is_err());
        assert!(fs_ops::create_file_inner(base.clone(), String::new()).await.is_err());

        assert!(fs_ops::create_directory(base.clone(), "../dir".to_string()).await.is_err());
        assert!(fs_ops::get_available_path(base.clone(), "../x.md".to_string()).await.is_err());

        let created_path = fs_ops::create_file_inner(base.clone(), "CaseTest.MD".to_string())
            .await
            .unwrap();
        assert!(created_path.ends_with("CaseTest.MD"));
        let created_content = fs::read_to_string(&created_path).unwrap();
        assert!(created_content.contains("# CaseTest"));
        assert!(fs_ops::create_file_inner(base.clone(), "CaseTest.MD".to_string()).await.is_err());

        let utf8_file = dir.path().join("Ö2.md");
        fs::write(&utf8_file, "test").unwrap();
        let available_path = fs_ops::get_available_path(base, "Ö2.md".to_string())
            .await
            .unwrap();
        assert!(available_path.ends_with("Ö 2.md"));
    }

    #[tokio::test]
    async fn test_image_ops_security() {
        use base64::{engine::general_purpose::STANDARD as BASE64, Engine};

        let dir = tempdir().unwrap();
        let base = dir.path().to_str().unwrap().to_string();

        let svg_b64 = BASE64.encode(b"<svg><script>alert(1)</script></svg>");
        assert!(
            image_ops::save_image(base.clone(), svg_b64, "image/svg+xml".to_string())
                .await
                .is_err()
        );

        assert!(
            image_ops::resolve_and_read_image_base64(
                "../secret.png".to_string(),
                Some(base.clone()),
                vec![]
            )
            .await
            .is_err()
        );

        let txt_path = dir.path().join("notes.txt");
        fs::write(&txt_path, "secret text").unwrap();
        assert!(
            image_ops::resolve_and_read_image_base64(
                "notes.txt".to_string(),
                Some(base.clone()),
                vec![]
            )
            .await
            .is_err()
        );

        let png_path = dir.path().join("ok.png");
        fs::write(&png_path, b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR").unwrap();
        let data_url = image_ops::resolve_and_read_image_base64(
            "ok.png".to_string(),
            Some(base),
            vec![dir.path().to_path_buf()],
        )
        .await
        .unwrap();
        assert!(data_url.starts_with("data:image/png;base64,"));
    }

    #[tokio::test]
    async fn test_write_hook_captures_initial_baseline_then_manual_and_skips_non_utf8() {
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("history.db");
        let store = Arc::new(HistoryStore::open(db_path).unwrap());

        // Case A: normal pre-existing UTF-8 file with no prior snapshots
        let existing_path = dir.path().join("existing.md");
        let existing_str = existing_path.to_string_lossy().to_string();
        fs::write(&existing_path, "original disk text").unwrap();

        let baseline =
            history_ops::capture_pre_write_baseline(Some(Arc::clone(&store)), &existing_path)
                .await;
        assert_eq!(baseline.as_deref(), Some("original disk text"));

        fs::write(&existing_path, "edited text").unwrap();
        history_ops::record_write_with_baseline(
            Some(Arc::clone(&store)),
            existing_str.clone(),
            baseline,
            "edited text".to_string(),
            "manual".to_string(),
        )
        .await;

        let snaps = store.list_snapshots(&existing_str).unwrap();
        assert_eq!(snaps.len(), 2);
        assert_eq!(snaps[0].trigger, "manual");
        assert_eq!(
            store.get_snapshot_content(snaps[0].id).unwrap(),
            "edited text"
        );
        assert_eq!(snaps[1].trigger, "initial");
        assert_eq!(
            store.get_snapshot_content(snaps[1].id).unwrap(),
            "original disk text"
        );

        // Subsequent baseline capture skips files that already have snapshots
        let second_baseline =
            history_ops::capture_pre_write_baseline(Some(Arc::clone(&store)), &existing_path)
                .await;
        assert_eq!(second_baseline, None);

        // Case B: invalid UTF-8 on disk is skipped cleanly; manual snapshot still records
        let binary_path = dir.path().join("binary.md");
        let binary_str = binary_path.to_string_lossy().to_string();
        fs::write(&binary_path, [0xff_u8, 0xfe, 0x00]).unwrap();

        let bin_baseline =
            history_ops::capture_pre_write_baseline(Some(Arc::clone(&store)), &binary_path).await;
        assert_eq!(bin_baseline, None);

        fs::write(&binary_path, "clean utf8 content").unwrap();
        history_ops::record_write_with_baseline(
            Some(Arc::clone(&store)),
            binary_str.clone(),
            bin_baseline,
            "clean utf8 content".to_string(),
            "manual".to_string(),
        )
        .await;

        let bin_snaps = store.list_snapshots(&binary_str).unwrap();
        assert_eq!(bin_snaps.len(), 1);
        assert_eq!(bin_snaps[0].trigger, "manual");
        assert_eq!(
            store.get_snapshot_content(bin_snaps[0].id).unwrap(),
            "clean utf8 content"
        );

        // Case C: store == None completes cleanly without panic or error
        let none_path = dir.path().join("none_store.md");
        fs::write(&none_path, "prior").unwrap();
        assert_eq!(
            history_ops::capture_pre_write_baseline(None, &none_path).await,
            None
        );
        history_ops::record_write_with_baseline(
            None,
            none_path.to_string_lossy().to_string(),
            Some("prior".to_string()),
            "next".to_string(),
            "manual".to_string(),
        )
        .await;
    }

    #[tokio::test]
    async fn test_write_hook_autosave_throttles_without_losing_disk_write() {
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("history.db");
        let store = Arc::new(HistoryStore::open(db_path).unwrap());

        store
            .update_settings(history_store::HistorySettings {
                enabled: true,
                max_versions_per_file: 50,
                autosave_interval_minutes: 5,
            })
            .unwrap();

        let doc_path = dir.path().join("autosave_doc.md");
        let doc_str = doc_path.to_string_lossy().to_string();

        // First write without save_source defaults to "manual"
        let first_ok = fs_ops::write_file_inner(
            Some(Arc::clone(&store)),
            doc_str.clone(),
            "v1 manual".to_string(),
            None,
        )
        .await
        .unwrap();
        assert!(first_ok);
        assert_eq!(fs::read_to_string(&doc_path).unwrap(), "v1 manual");
        let snaps_after_first = store.list_snapshots(&doc_str).unwrap();
        assert_eq!(snaps_after_first.len(), 1);
        assert_eq!(snaps_after_first[0].trigger, "manual");

        // Immediate autosave must throttle snapshot creation while still writing to disk
        let auto_ok = fs_ops::write_file_inner(
            Some(Arc::clone(&store)),
            doc_str.clone(),
            "v2 autosaved".to_string(),
            Some("autosave".to_string()),
        )
        .await
        .unwrap();
        assert!(auto_ok);
        assert_eq!(fs::read_to_string(&doc_path).unwrap(), "v2 autosaved");

        let snaps_after_auto = store.list_snapshots(&doc_str).unwrap();
        assert_eq!(snaps_after_auto.len(), 1);
        assert_eq!(
            store.get_snapshot_content(snaps_after_auto[0].id).unwrap(),
            "v1 manual"
        );

        // store == None also writes to disk cleanly
        let no_history_path = dir.path().join("no_history.md");
        let no_history_str = no_history_path.to_string_lossy().to_string();
        assert!(
            fs_ops::write_file_inner(None, no_history_str, "disk only".to_string(), None)
                .await
                .unwrap()
        );
        assert_eq!(fs::read_to_string(&no_history_path).unwrap(), "disk only");
    }

    #[tokio::test]
    async fn test_rename_hook_updates_tracked_history() {
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("history.db");
        let store = Arc::new(HistoryStore::open(db_path).unwrap());

        let old_path = dir.path().join("old_name.md");
        let new_path = dir.path().join("new_name.md");
        let old_str = old_path.to_string_lossy().to_string();
        let new_str = new_path.to_string_lossy().to_string();

        fs_ops::write_file_inner(
            Some(Arc::clone(&store)),
            old_str.clone(),
            "tracked content".to_string(),
            Some("manual".to_string()),
        )
        .await
        .unwrap();

        let renamed = fs_ops::rename_file_inner(
            Some(Arc::clone(&store)),
            old_str.clone(),
            new_str.clone(),
        )
        .await
        .unwrap();
        assert!(renamed);
        assert!(!old_path.exists());
        assert_eq!(fs::read_to_string(&new_path).unwrap(), "tracked content");
        assert!(store.list_snapshots(&old_str).unwrap().is_empty());
        let moved_snaps = store.list_snapshots(&new_str).unwrap();
        assert_eq!(moved_snaps.len(), 1);
        assert_eq!(
            store.get_snapshot_content(moved_snaps[0].id).unwrap(),
            "tracked content"
        );

        // store == None renames on disk cleanly
        let third_path = dir.path().join("third_name.md");
        let third_str = third_path.to_string_lossy().to_string();
        assert!(
            fs_ops::rename_file_inner(None, new_str, third_str)
                .await
                .unwrap()
        );
        assert!(!new_path.exists());
        assert_eq!(fs::read_to_string(&third_path).unwrap(), "tracked content");
    }

    #[test]
    fn test_atomic_write_file_replaces_and_leaves_no_temp() {
        let dir = tempdir().unwrap();
        let target = dir.path().join("note.md");
        fs::write(&target, "old contents").unwrap();

        fs_ops::atomic_write_file(&target, b"new contents").unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), "new contents");

        let leftover_temps: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with(".openmd-tmp-"))
            .collect();
        assert!(
            leftover_temps.is_empty(),
            "atomic_write_file must not leave temp files behind: {:?}",
            leftover_temps
        );

        let missing_parent_target = dir.path().join("does_not_exist").join("file.md");
        let err = fs_ops::atomic_write_file(&missing_parent_target, b"boom");
        assert!(err.is_err(), "missing parent directory must return Err");
        assert_eq!(
            fs::read_to_string(&target).unwrap(),
            "new contents",
            "existing file must stay intact on unrelated failure"
        );
    }

    #[test]
    fn test_resolve_quit_action_handles_missing_window() {
        assert_eq!(menu::resolve_quit_action(true), menu::QuitAction::EmitClosing);
        assert_eq!(menu::resolve_quit_action(false), menu::QuitAction::ExitNow);
    }

    #[test]
    fn test_openmd_asset_protocol_security_and_success() {
        use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};

        let dir = tempdir().unwrap();
        let outside_dir = tempdir().unwrap();
        let base = dir.path().to_str().unwrap().to_string();
        let allowed_fallbacks = vec![dir.path().to_path_buf()];
        let encoded_base = utf8_percent_encode(&base, NON_ALPHANUMERIC).to_string();
        let outside_base = outside_dir.path().to_str().unwrap().to_string();
        let encoded_outside = utf8_percent_encode(&outside_base, NON_ALPHANUMERIC).to_string();

        let png_bytes: Vec<u8> = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01".to_vec();
        let ok_path = dir.path().join("ok.png");
        fs::write(&ok_path, &png_bytes).unwrap();
        let outside_png = outside_dir.path().join("secret.png");
        fs::write(&outside_png, &png_bytes).unwrap();

        // 1. Valid PNG returns (200, "image/png", bytes)
        let (status, mime, body) = image_ops::handle_openmd_asset_request(
            &format!("src=ok.png&dirs={}", encoded_base),
            allowed_fallbacks.clone(),
        );
        assert_eq!(status, 200);
        assert_eq!(mime, "image/png");
        assert_eq!(body, png_bytes);

        // 1b. Absolute path inside allowed roots returns 200
        let abs_allowed_src =
            utf8_percent_encode(ok_path.to_str().unwrap(), NON_ALPHANUMERIC).to_string();
        let (abs_ok_status, abs_ok_mime, abs_ok_body) = image_ops::handle_openmd_asset_request(
            &format!("src={}", abs_allowed_src),
            allowed_fallbacks.clone(),
        );
        assert_eq!(abs_ok_status, 200);
        assert_eq!(abs_ok_mime, "image/png");
        assert_eq!(abs_ok_body, png_bytes);

        // 2. Percent-encoded traversal returns 403
        let (status, _, _) = image_ops::handle_openmd_asset_request(
            &format!("src=%2e%2e%2fsecret.png&dirs={}", encoded_base),
            allowed_fallbacks.clone(),
        );
        assert_eq!(status, 403);

        // 2b. Double percent-encoded traversal returns 403
        let (status, _, _) = image_ops::handle_openmd_asset_request(
            &format!("src=%252e%252e%252fsecret.png&dirs={}", encoded_base),
            allowed_fallbacks.clone(),
        );
        assert_eq!(status, 403);

        // 3. NUL byte returns 403
        let (status, _, _) = image_ops::handle_openmd_asset_request(
            &format!("src=ok.png%00.txt&dirs={}", encoded_base),
            allowed_fallbacks.clone(),
        );
        assert_eq!(status, 403);

        // 4. Non-image files return 403 (even if present on disk or containing PNG magic bytes)
        let notes_path = dir.path().join("notes.txt");
        fs::write(&notes_path, &png_bytes).unwrap();
        fs::write(dir.path().join(".env"), b"SECRET=123").unwrap();
        let (txt_status, _, _) = image_ops::handle_openmd_asset_request(
            &format!("src=notes.txt&dirs={}", encoded_base),
            allowed_fallbacks.clone(),
        );
        assert_eq!(txt_status, 403);
        let (env_status, _, _) = image_ops::handle_openmd_asset_request(
            &format!("src=.env&dirs={}", encoded_base),
            allowed_fallbacks.clone(),
        );
        assert_eq!(env_status, 403);

        // 4b. Symlinks to non-image file or outside allowed roots return 403
        #[cfg(unix)]
        {
            let evil_link = dir.path().join("evil.png");
            std::os::unix::fs::symlink(&notes_path, &evil_link).unwrap();
            let (symlink_txt_status, _, _) = image_ops::handle_openmd_asset_request(
                &format!("src=evil.png&dirs={}", encoded_base),
                allowed_fallbacks.clone(),
            );
            assert_eq!(symlink_txt_status, 403);

            assert!(matches!(
                image_ops::resolve_image_bytes(
                    "evil.png".to_string(),
                    Some(base.clone()),
                    allowed_fallbacks.clone()
                ),
                Err(image_ops::ImageResolveError::InvalidOrForbidden(_))
            ));

            let escape_link = dir.path().join("escape.png");
            std::os::unix::fs::symlink(&outside_png, &escape_link).unwrap();
            let (symlink_escape_status, _, _) = image_ops::handle_openmd_asset_request(
                &format!("src=escape.png&dirs={}", encoded_base),
                allowed_fallbacks.clone(),
            );
            assert_eq!(symlink_escape_status, 403);
        }

        // 4c. Absolute path outside allowed roots returns 403 (existing and missing)
        let outside_abs_src =
            utf8_percent_encode(outside_png.to_str().unwrap(), NON_ALPHANUMERIC).to_string();
        let (abs_out_status, _, _) = image_ops::handle_openmd_asset_request(
            &format!("src={}", outside_abs_src),
            allowed_fallbacks.clone(),
        );
        assert_eq!(abs_out_status, 403);

        let outside_missing_src = utf8_percent_encode(
            outside_dir.path().join("missing.png").to_str().unwrap(),
            NON_ALPHANUMERIC,
        )
        .to_string();
        let (abs_missing_out_status, _, _) = image_ops::handle_openmd_asset_request(
            &format!("src={}", outside_missing_src),
            allowed_fallbacks.clone(),
        );
        assert_eq!(abs_missing_out_status, 403);

        // 4d. Untrusted dirs param pointing outside allowed roots returns 403
        let (untrusted_dir_status, _, _) = image_ops::handle_openmd_asset_request(
            &format!("src=secret.png&dirs={}", encoded_outside),
            allowed_fallbacks.clone(),
        );
        assert_eq!(untrusted_dir_status, 403);

        let (untrusted_dir_with_ok_status, _, _) = image_ops::handle_openmd_asset_request(
            &format!("src=ok.png&dirs={}", encoded_outside),
            allowed_fallbacks.clone(),
        );
        assert_eq!(untrusted_dir_with_ok_status, 403);

        // 5. Missing image inside allowed roots returns 404
        let (missing_status, _, _) = image_ops::handle_openmd_asset_request(
            &format!("src=missing.png&dirs={}", encoded_base),
            allowed_fallbacks.clone(),
        );
        assert_eq!(missing_status, 404);

        // 6. Percent-encoded Turkish subfolder path resolves to (200, "image/png", bytes)
        let tr_sub = dir.path().join("assets").join("Türkçe Klasör");
        fs::create_dir_all(&tr_sub).unwrap();
        fs::write(tr_sub.join("görsel 1.png"), &png_bytes).unwrap();
        let tr_src = utf8_percent_encode("assets/Türkçe Klasör/görsel 1.png", NON_ALPHANUMERIC)
            .to_string();
        let (tr_status, tr_mime, tr_body) = image_ops::handle_openmd_asset_request(
            &format!("src={}&dirs={}", tr_src, encoded_base),
            allowed_fallbacks.clone(),
        );
        assert_eq!(tr_status, 200);
        assert_eq!(tr_mime, "image/png");
        assert_eq!(tr_body, png_bytes);

        // 7. Literal '+' and space in filename remain intact
        let plus_path = dir.path().join("a+b c.png");
        fs::write(&plus_path, &png_bytes).unwrap();
        let plus_src = utf8_percent_encode("a+b c.png", NON_ALPHANUMERIC).to_string();
        let (plus_status, plus_mime, plus_body) = image_ops::handle_openmd_asset_request(
            &format!("src={}&dirs={}", plus_src, encoded_base),
            allowed_fallbacks.clone(),
        );
        assert_eq!(plus_status, 200);
        assert_eq!(plus_mime, "image/png");
        assert_eq!(plus_body, png_bytes);

        // 8. Malformed query / missing src returns 403
        let (malformed_status, _, _) =
            image_ops::handle_openmd_asset_request("badquery", allowed_fallbacks.clone());
        assert_eq!(malformed_status, 403);
        let (empty_status, _, _) =
            image_ops::handle_openmd_asset_request("", allowed_fallbacks.clone());
        assert_eq!(empty_status, 403);

        // 9. Direct resolve_image_bytes error variants
        assert!(matches!(
            image_ops::resolve_image_bytes(
                "notes.txt".to_string(),
                Some(base.clone()),
                allowed_fallbacks.clone()
            ),
            Err(image_ops::ImageResolveError::InvalidOrForbidden(_))
        ));
        assert!(matches!(
            image_ops::resolve_image_bytes(
                "missing.png".to_string(),
                Some(base),
                allowed_fallbacks
            ),
            Err(image_ops::ImageResolveError::NotFound(_))
        ));
    }

    #[test]
    fn test_pending_opened_files_queues_dedups_and_drains() {
        let queue = PendingOpenedFiles::default();
        let added = queue.push_paths([
            "/tmp/alpha.MD".to_string(),
            "/tmp/ignore.txt".to_string(),
            "/tmp/beta.markdown".to_string(),
            "/tmp/alpha.MD".to_string(),
            "/tmp/gamma.mdx".to_string(),
            "/tmp/doc.PDF".to_string(),
            "/tmp/image.png".to_string(),
            "/tmp/beta.markdown".to_string(),
        ]);

        assert_eq!(
            added,
            vec![
                "/tmp/alpha.MD".to_string(),
                "/tmp/beta.markdown".to_string(),
                "/tmp/gamma.mdx".to_string(),
                "/tmp/doc.PDF".to_string(),
            ]
        );

        let second_batch = queue.push_paths([
            "/tmp/alpha.MD".to_string(),
            "/tmp/delta.md".to_string(),
        ]);
        assert_eq!(second_batch, vec!["/tmp/delta.md".to_string()]);

        let drained = queue.consume();
        assert_eq!(
            drained,
            vec![
                "/tmp/alpha.MD".to_string(),
                "/tmp/beta.markdown".to_string(),
                "/tmp/gamma.mdx".to_string(),
                "/tmp/doc.PDF".to_string(),
                "/tmp/delta.md".to_string(),
            ]
        );
        assert!(queue.consume().is_empty());
        assert!(!is_supported_open_path(std::path::Path::new("/tmp/notes.txt")));
        assert!(is_supported_open_path(std::path::Path::new("/tmp/README.MARKDOWN")));

        #[cfg(any(target_os = "macos", target_os = "ios"))]
        {
            let ready = AtomicBool::new(false);
            let cold = queue.push_or_prepare_emit(
                &ready,
                vec!["/tmp/cold.md".to_string(), "/tmp/ignore.txt".to_string()],
            );
            assert!(cold.is_none());
            assert_eq!(queue.consume(), vec!["/tmp/cold.md".to_string()]);

            ready.store(true, Ordering::SeqCst);
            let warm = queue.push_or_prepare_emit(
                &ready,
                vec![
                    "/tmp/warm.md".to_string(),
                    "/tmp/warm.md".to_string(),
                    "/tmp/ignore.png".to_string(),
                ],
            );
            assert_eq!(warm, Some(vec!["/tmp/warm.md".to_string()]));
            assert!(queue.consume().is_empty());
        }
    }
}
