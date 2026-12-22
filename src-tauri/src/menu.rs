use crate::history_store::RecentEntries;
use std::path::Path;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager, Wry};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum QuitAction {
    EmitClosing,
    ExitNow,
}

pub fn resolve_quit_action(has_main_window: bool) -> QuitAction {
    if has_main_window {
        QuitAction::EmitClosing
    } else {
        QuitAction::ExitNow
    }
}

pub fn recent_item_label(path: &str) -> String {
    Path::new(path)
        .file_name()
        .and_then(|name| name.to_str())
        .filter(|name| !name.is_empty())
        .unwrap_or(path)
        .to_string()
}

fn build_open_recent_submenu(
    app: &AppHandle,
    is_english: bool,
    recents: &RecentEntries,
) -> Result<Submenu<Wry>, tauri::Error> {
    let submenu = Submenu::new(
        app,
        if is_english { "Open Recent" } else { "Son Açılanlar" },
        true,
    )?;

    let is_empty = recents.files.is_empty() && recents.workspaces.is_empty();
    if is_empty {
        let empty_item = MenuItem::with_id(
            app,
            "recent-empty",
            if is_english {
                "No Recent Items"
            } else {
                "Son Açılan Öğe Yok"
            },
            false,
            None::<&str>,
        )?;
        submenu.append(&empty_item)?;
    } else {
        if !recents.files.is_empty() {
            let files_header = MenuItem::with_id(
                app,
                "recent-files-header",
                if is_english { "Documents" } else { "Belgeler" },
                false,
                None::<&str>,
            )?;
            submenu.append(&files_header)?;
            for (idx, file_path) in recents.files.iter().enumerate() {
                let item = MenuItem::with_id(
                    app,
                    format!("recent-file:{idx}"),
                    recent_item_label(file_path),
                    true,
                    None::<&str>,
                )?;
                submenu.append(&item)?;
            }
        }

        if !recents.workspaces.is_empty() {
            if !recents.files.is_empty() {
                submenu.append(&PredefinedMenuItem::separator(app)?)?;
            }
            let ws_header = MenuItem::with_id(
                app,
                "recent-workspaces-header",
                if is_english { "Folders" } else { "Klasörler" },
                false,
                None::<&str>,
            )?;
            submenu.append(&ws_header)?;
            for (idx, ws_path) in recents.workspaces.iter().enumerate() {
                let item = MenuItem::with_id(
                    app,
                    format!("recent-workspace:{idx}"),
                    recent_item_label(ws_path),
                    true,
                    None::<&str>,
                )?;
                submenu.append(&item)?;
            }
        }
    }

    submenu.append(&PredefinedMenuItem::separator(app)?)?;
    let clear_item = MenuItem::with_id(
        app,
        "clear-recents",
        if is_english {
            "Clear Recent"
        } else {
            "Son Açılanları Temizle"
        },
        !is_empty,
        None::<&str>,
    )?;
    submenu.append(&clear_item)?;

    Ok(submenu)
}

pub fn build_app_menu(
    app: &AppHandle,
    is_english: bool,
    recents: &RecentEntries,
) -> Result<Menu<Wry>, tauri::Error> {
    let app_menu = Submenu::with_items(
        app,
        "OpenMD",
        true,
        &[
            &PredefinedMenuItem::about(app, Some(if is_english { "About OpenMD" } else { "OpenMD Hakkında" }), None)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "open-settings", if is_english { "Settings..." } else { "Ayarlar..." }, true, Some("CmdOrCtrl+,"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, Some(if is_english { "Services" } else { "Hizmetler" }))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, Some(if is_english { "Hide OpenMD" } else { "OpenMD'yi Gizle" }))?,
            &PredefinedMenuItem::hide_others(app, Some(if is_english { "Hide Others" } else { "Diğerlerini Gizle" }))?,
            &PredefinedMenuItem::show_all(app, Some(if is_english { "Show All" } else { "Tümünü Göster" }))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "quit-app", if is_english { "Quit OpenMD" } else { "OpenMD'den Çık" }, true, Some("CmdOrCtrl+Q"))?,
        ],
    )?;

    let open_recent_submenu = build_open_recent_submenu(app, is_english, recents)?;

    let file_menu = Submenu::with_items(
        app,
        if is_english { "File" } else { "Dosya" },
        true,
        &[
            &MenuItem::with_id(app, "new-file", if is_english { "New Document" } else { "Yeni Belge" }, true, Some("CmdOrCtrl+N"))?,
            &MenuItem::with_id(app, "open-file", if is_english { "Open File..." } else { "Dosya Aç..." }, true, Some("CmdOrCtrl+O"))?,
            &MenuItem::with_id(app, "open-folder", if is_english { "Open Folder..." } else { "Klasör Aç..." }, true, Some("CmdOrCtrl+Shift+O"))?,
            &open_recent_submenu,
            &MenuItem::with_id(app, "close-workspace", if is_english { "Close Workspace" } else { "Çalışma Alanını Kapat" }, true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "save-file", if is_english { "Save" } else { "Kaydet" }, true, Some("CmdOrCtrl+S"))?,
            &MenuItem::with_id(app, "save-file-as", if is_english { "Save As..." } else { "Farklı Kaydet..." }, true, Some("CmdOrCtrl+Shift+S"))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "version-history", if is_english { "Version History..." } else { "Sürüm Geçmişi..." }, true, Some("CmdOrCtrl+Shift+H"))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "ocr-pdf", if is_english { "Import PDF with OCR..." } else { "PDF'ten Metin Aktar (OCR)..." }, true, None::<&str>)?,
            &MenuItem::with_id(app, "ocr-clipboard-image", if is_english { "OCR from Clipboard" } else { "Panodan Metin Aktar (OCR)" }, true, Some("CmdOrCtrl+Alt+V"))?,
            &MenuItem::with_id(app, "ocr-image-file", if is_english { "OCR from Image..." } else { "Görselden Metin Aktar (OCR)..." }, true, Some("CmdOrCtrl+Alt+I"))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "export-html", if is_english { "Export as HTML..." } else { "HTML Olarak Dışa Aktar..." }, true, Some("CmdOrCtrl+E"))?,
            &MenuItem::with_id(app, "export-pdf", if is_english { "Export as PDF..." } else { "PDF Olarak Dışa Aktar..." }, true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "close-tab", if is_english { "Close Tab" } else { "Sekmeyi Kapat" }, true, Some("CmdOrCtrl+W"))?,
        ],
    )?;

    let edit_menu = Submenu::with_items(
        app,
        if is_english { "Edit" } else { "Düzen" },
        true,
        &[
            &PredefinedMenuItem::undo(app, Some(if is_english { "Undo" } else { "Geri Al" }))?,
            &PredefinedMenuItem::redo(app, Some(if is_english { "Redo" } else { "Yinele" }))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, Some(if is_english { "Cut" } else { "Kes" }))?,
            &PredefinedMenuItem::copy(app, Some(if is_english { "Copy" } else { "Kopyala" }))?,
            &PredefinedMenuItem::paste(app, Some(if is_english { "Paste" } else { "Yapıştır" }))?,
            &PredefinedMenuItem::select_all(app, Some(if is_english { "Select All" } else { "Tümünü Seç" }))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "find", if is_english { "Find..." } else { "Bul..." }, true, Some("CmdOrCtrl+F"))?,
            &MenuItem::with_id(app, "search-workspace", if is_english { "Search in Workspace..." } else { "Çalışma Alanında Ara..." }, true, Some("CmdOrCtrl+Shift+F"))?,
            &MenuItem::with_id(app, "command-palette", if is_english { "Quick Switcher..." } else { "Hızlı Geçiş..." }, true, Some("CmdOrCtrl+P"))?,
            &MenuItem::with_id(app, "command-palette-commands", if is_english { "Command Palette..." } else { "Komut Paleti..." }, true, Some("CmdOrCtrl+Shift+P"))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "format-table", if is_english { "Format Table" } else { "Tabloyu Hizala" }, true, Some("CmdOrCtrl+Alt+T"))?,
            &MenuItem::with_id(app, "copy-rich-text", if is_english { "Copy as Rich Text" } else { "Zengin Metin Olarak Kopyala" }, true, Some("CmdOrCtrl+Alt+C"))?,
        ],
    )?;

    let format_menu = Submenu::with_items(
        app,
        if is_english { "Format" } else { "Biçim" },
        true,
        &[
            &MenuItem::with_id(app, "format-bold", if is_english { "Bold" } else { "Kalın" }, true, Some("CmdOrCtrl+B"))?,
            &MenuItem::with_id(app, "format-italic", if is_english { "Italic" } else { "Eğik" }, true, Some("CmdOrCtrl+I"))?,
            &MenuItem::with_id(app, "format-link", if is_english { "Insert Link" } else { "Bağlantı Ekle" }, true, Some("CmdOrCtrl+K"))?,
            &MenuItem::with_id(app, "format-code", if is_english { "Code Block" } else { "Kod Bloğu" }, true, Some("CmdOrCtrl+Shift+C"))?,
            &MenuItem::with_id(app, "format-math", if is_english { "Math Formula" } else { "Matematik Formülü" }, true, Some("CmdOrCtrl+M"))?,
        ],
    )?;

    let view_menu = Submenu::with_items(
        app,
        if is_english { "View" } else { "Görünüm" },
        true,
        &[
            &MenuItem::with_id(app, "toggle-sidebar", if is_english { "Toggle Sidebar" } else { "Kenar Çubuğunu Aç/Kapat" }, true, Some("CmdOrCtrl+\\"))?,
            &MenuItem::with_id(app, "view-editor", if is_english { "Editor Only" } else { "Yalnızca Editör Modu" }, true, Some("CmdOrCtrl+1"))?,
            &MenuItem::with_id(app, "view-split", if is_english { "Split View" } else { "Bölünmüş Ekran (Editör & Önizleme)" }, true, Some("CmdOrCtrl+2"))?,
            &MenuItem::with_id(app, "view-preview", if is_english { "Preview Only" } else { "Yalnızca Önizleme Modu" }, true, Some("CmdOrCtrl+3"))?,
            &MenuItem::with_id(app, "view-live", if is_english { "Live Preview" } else { "Canlı Önizleme" }, true, Some("CmdOrCtrl+4"))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "toggle-zen-mode", if is_english { "Focus Mode" } else { "Odak Modu" }, true, Some("CmdOrCtrl+Alt+Z"))?,
            &MenuItem::with_id(app, "toggle-typewriter-mode", if is_english { "Typewriter Mode" } else { "Daktilo Modu" }, true, None::<&str>)?,
            &MenuItem::with_id(app, "toggle-scroll-sync", if is_english { "Bidirectional Scroll Sync" } else { "Çift Yönlü Kaydırma Senkronu" }, true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::fullscreen(app, Some(if is_english { "Toggle Fullscreen" } else { "Tam Ekran" }))?,
        ],
    )?;

    let window_menu = Submenu::with_items(
        app,
        if is_english { "Window" } else { "Pencere" },
        true,
        &[
            &PredefinedMenuItem::minimize(app, Some(if is_english { "Minimize" } else { "Simge Durumuna Küçült" }))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::bring_all_to_front(app, Some(if is_english { "Bring All to Front" } else { "Tümünü Öne Getir" }))?,
        ],
    )?;

    Menu::with_items(app, &[&app_menu, &file_menu, &edit_menu, &format_menu, &view_menu, &window_menu])
}

pub fn handle_menu_event(app: &AppHandle, event_id: &str) {
    if event_id == "quit-app" {
        let main_window = app.get_webview_window("main");
        match resolve_quit_action(main_window.is_some()) {
            QuitAction::EmitClosing => {
                if let Some(window) = main_window {
                    let _ = window.emit("app:window-closing", ());
                }
            }
            QuitAction::ExitNow => {
                app.exit(0);
            }
        }
        return;
    }
    let _ = app.emit("menu:command", event_id);
}
