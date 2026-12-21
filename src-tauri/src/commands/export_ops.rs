#[tauri::command]
pub async fn save_html(
    html_content: String,
    default_name: Option<String>,
    default_dir: Option<String>,
) -> Result<Option<String>, String> {
    let name = default_name.unwrap_or_else(|| "Belge.html".to_string());
    let mut dialog = rfd::AsyncFileDialog::new()
        .set_title("HTML Olarak Kaydet")
        .set_file_name(&name)
        .add_filter("HTML Belgesi", &["html", "htm"])
        .add_filter("Tüm Dosyalar", &["*"]);

    if let Some(dir) = default_dir
        && !dir.is_empty()
    {
        dialog = dialog.set_directory(std::path::Path::new(&dir));
    }

    if let Some(file) = dialog.save_file().await {
        let target_path = file.path().to_path_buf();
        let path = target_path.to_string_lossy().to_string();
        let bytes = html_content.into_bytes();
        tokio::task::spawn_blocking(move || {
            crate::commands::fs_ops::atomic_write_file(&target_path, &bytes)
        })
        .await
        .map_err(|e| format!("HTML kaydedilemedi: {}", e))?
        .map_err(|e| format!("HTML kaydedilemedi: {}", e))?;
        Ok(Some(path))
    } else {
        Ok(None)
    }
}
