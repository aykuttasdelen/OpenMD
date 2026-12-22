use crate::commands::fs_ops::{scan_dir_single_pass, write_path_with_history};
use crate::commands::history_ops::HistoryState;
use crate::models::{OpenDirectoryResult, OpenFileResult};
use crate::watcher::WatcherState;
use std::path::Path;
use tauri::State;

#[tauri::command]
pub async fn open_file_dialog() -> Result<Option<OpenFileResult>, String> {
    let dialog = rfd::AsyncFileDialog::new()
        .set_title("Markdown Dosyası Aç")
        .add_filter("Markdown Belgeleri", &["md", "markdown", "mdx", "txt"])
        .add_filter("Tüm Dosyalar", &["*"]);

    let handle = dialog.pick_file().await;
    match handle {
        Some(file) => {
            let path = file.path().to_path_buf();
            crate::commands::image_ops::register_asset_file_parent(&path);
            let content = tokio::fs::read_to_string(&path)
                .await
                .map_err(|e| format!("Dosya okunamadı: {}", e))?;
            let name = path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("Belge.md")
                .to_string();
            Ok(Some(OpenFileResult {
                file_path: path.to_string_lossy().to_string(),
                content,
                name,
            }))
        }
        None => Ok(None),
    }
}

#[tauri::command]
pub async fn open_pdf_dialog() -> Result<Option<String>, String> {
    let dialog = rfd::AsyncFileDialog::new()
        .set_title("PDF Dosyası Seç")
        .add_filter("PDF Belgeleri", &["pdf"])
        .add_filter("Tüm Dosyalar", &["*"]);

    let handle = dialog.pick_file().await;
    match handle {
        Some(file) => {
            crate::commands::image_ops::register_asset_file_parent(file.path());
            Ok(Some(file.path().to_string_lossy().to_string()))
        }
        None => Ok(None),
    }
}

#[tauri::command]
pub async fn open_image_dialog() -> Result<Option<String>, String> {
    let dialog = rfd::AsyncFileDialog::new()
        .set_title("Görsel Dosyası Seç")
        .add_filter(
            "Görsel Dosyaları",
            crate::commands::ocr_ops::ALLOWED_IMAGE_OCR_EXTENSIONS,
        )
        .add_filter("Tüm Dosyalar", &["*"]);

    let handle = dialog.pick_file().await;
    Ok(handle.map(|file| file.path().to_string_lossy().to_string()))
}

#[tauri::command]
pub async fn save_file_dialog(
    app: tauri::AppHandle,
    history: State<'_, HistoryState>,
    watcher: State<'_, WatcherState>,
    default_name: Option<String>,
    default_dir: Option<String>,
    content: Option<String>,
) -> Result<Option<String>, String> {
    let mut dialog = rfd::AsyncFileDialog::new()
        .set_title("Markdown Dosyasını Kaydet")
        .add_filter("Markdown Dosyası", &["md", "mdx"])
        .add_filter("Tüm Dosyalar", &["*"]);

    if let Some(ref name) = default_name {
        dialog = dialog.set_file_name(name);
    }
    if let Some(ref dir) = default_dir {
        dialog = dialog.set_directory(Path::new(dir));
    }

    let handle = dialog.save_file().await;
    match handle {
        Some(file) => {
            let path = file.path().to_path_buf();
            if let Some(text) = content {
                watcher.0.mark_self_write(&path);
                write_path_with_history(history.0.clone(), &path, text, "manual".to_string())
                    .await?;
            }
            crate::commands::image_ops::register_asset_file_parent(&path);
            crate::commands::image_ops::allow_asset_file_parent(&app, &path);
            Ok(Some(path.to_string_lossy().to_string()))
        }
        None => Ok(None),
    }
}

#[tauri::command]
pub async fn open_directory_dialog(
    markdown_only: Option<bool>,
) -> Result<Option<OpenDirectoryResult>, String> {
    let dialog = rfd::AsyncFileDialog::new().set_title("Klasör Aç");
    let handle = dialog.pick_folder().await;

    match handle {
        Some(folder) => {
            let dir_path = folder.path().to_path_buf();
            crate::commands::image_ops::register_asset_search_dir(&dir_path);
            let path_clone = dir_path.clone();
            let md_only = markdown_only.unwrap_or(true);

            let tree = tokio::task::spawn_blocking(move || {
                scan_dir_single_pass(&path_clone, 0, 2, md_only)
            })
            .await
            .map_err(|e| format!("Dizin tarama hatası: {}", e))?;

            Ok(Some(OpenDirectoryResult {
                dir_path: dir_path.to_string_lossy().to_string(),
                tree,
            }))
        }
        None => Ok(None),
    }
}
