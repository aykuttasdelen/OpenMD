use serde::Deserialize;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

const PDF_EXPORT_TIMEOUT_SECS: u64 = 30;
static TEMP_FILE_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfExportOptions {
    pub paper_size: String,
    pub orientation: String,
    pub margins: String,
}

impl Default for PdfExportOptions {
    fn default() -> Self {
        Self {
            paper_size: "A4".to_string(),
            orientation: "portrait".to_string(),
            margins: "normal".to_string(),
        }
    }
}

pub fn validate_pdf_options(opts: &PdfExportOptions) -> Result<(), String> {
    if !matches!(opts.paper_size.as_str(), "A4" | "Letter") {
        return Err(format!(
            "Geçersiz kağıt boyutu: '{}'. Desteklenen: A4, Letter",
            opts.paper_size
        ));
    }
    if !matches!(opts.orientation.as_str(), "portrait" | "landscape") {
        return Err(format!(
            "Geçersiz sayfa yönü: '{}'. Desteklenen: portrait, landscape",
            opts.orientation
        ));
    }
    if !matches!(opts.margins.as_str(), "narrow" | "normal" | "wide") {
        return Err(format!(
            "Geçersiz kenar boşluğu: '{}'. Desteklenen: narrow, normal, wide",
            opts.margins
        ));
    }
    Ok(())
}

/// RAII guard for temporary files created in the OS temp directory with `0600` permissions.
pub struct TempFileGuard {
    path: PathBuf,
}

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

impl TempFileGuard {
    pub fn create_new(prefix: &str, ext: &str) -> Result<Self, String> {
        let clean_ext = ext.trim_start_matches('.');
        if prefix.is_empty() || clean_ext.is_empty() || clean_ext.contains(['/', '\\']) {
            return Err("Geçersiz geçici dosya adı parametresi.".to_string());
        }

        let dir = std::env::temp_dir();
        let pid = std::process::id();
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();

        for _ in 0..256 {
            let seq = TEMP_FILE_SEQ.fetch_add(1, Ordering::Relaxed);
            let candidate = dir.join(format!("{prefix}-{pid}-{stamp}-{seq}.{clean_ext}"));

            let mut options = std::fs::OpenOptions::new();
            options.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.mode(0o600);
            }

            match options.open(&candidate) {
                Ok(_) => return Ok(Self { path: candidate }),
                Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(err) => {
                    return Err(format!(
                        "Geçici dosya oluşturulamadı ({}): {err}",
                        candidate.display()
                    ));
                }
            }
        }

        Err("Benzersiz geçici dosya adı üretilemedi.".to_string())
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

fn is_executable_file(path: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

/// Resolves the native `pdf_exporter` binary path, mirroring `ocr_ops.rs` lookup order:
/// 1. Tauri bundle `resource_dir` (`native/pdf_exporter`, `pdf_exporter`)
/// 2. Next to `current_exe` (`pdf_exporter`, `native/pdf_exporter`)
/// 3. Development workspace (`native/pdf_exporter`, `src-tauri/native/pdf_exporter`, `../src-tauri/native/pdf_exporter`)
pub fn resolve_pdf_exporter_path(app: &AppHandle) -> Result<PathBuf, String> {
    let mut candidates = Vec::new();

    if let Ok(res_dir) = app.path().resource_dir() {
        candidates.push(res_dir.join("native/pdf_exporter"));
        candidates.push(res_dir.join("pdf_exporter"));
    }

    if let Ok(curr_exe) = std::env::current_exe()
        && let Some(parent) = curr_exe.parent()
    {
        candidates.push(parent.join("pdf_exporter"));
        candidates.push(parent.join("native/pdf_exporter"));
    }

    #[cfg(debug_assertions)]
    {
        candidates.push(PathBuf::from("native/pdf_exporter"));
        candidates.push(PathBuf::from("src-tauri/native/pdf_exporter"));
        candidates.push(PathBuf::from("../src-tauri/native/pdf_exporter"));
        candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("native/pdf_exporter"));
    }

    for candidate in &candidates {
        if is_executable_file(candidate) {
            return Ok(candidate.clone());
        }
    }

    Err("Yerel PDF dışa aktarma ikilisi (pdf_exporter) bulunamadı.".to_string())
}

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

#[tauri::command]
pub async fn export_pdf_native(
    app: AppHandle,
    html_content: String,
    default_name: Option<String>,
    default_dir: Option<String>,
    options: Option<PdfExportOptions>,
) -> Result<Option<String>, String> {
    let opts = options.unwrap_or_default();
    validate_pdf_options(&opts)?;

    if html_content.is_empty() {
        return Err("PDF olarak dışa aktarılacak içerik boş.".to_string());
    }

    let bin_path = tokio::task::spawn_blocking(move || resolve_pdf_exporter_path(&app))
        .await
        .map_err(|e| format!("PDF dışa aktarma ikilisi çözülemedi: {e}"))??;

    let raw_name = default_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Belge.pdf");
    let file_name = if raw_name.to_ascii_lowercase().ends_with(".pdf") {
        raw_name.to_string()
    } else {
        format!("{raw_name}.pdf")
    };

    let mut dialog = rfd::AsyncFileDialog::new()
        .set_title("PDF Olarak Kaydet")
        .set_file_name(&file_name)
        .add_filter("PDF Belgesi", &["pdf"]);

    if let Some(dir) = default_dir.as_deref().map(str::trim).filter(|d| !d.is_empty()) {
        let dir_path = Path::new(dir);
        if dir_path.is_dir() {
            dialog = dialog.set_directory(dir_path);
        }
    }

    let Some(file) = dialog.save_file().await else {
        return Ok(None);
    };
    let target_path = file.path().to_path_buf();

    let input_guard = TempFileGuard::create_new("openmd-pdf-in", "html")?;
    let output_guard = TempFileGuard::create_new("openmd-pdf-out", "pdf")?;

    tokio::fs::write(input_guard.path(), html_content.as_bytes())
        .await
        .map_err(|e| format!("Geçici HTML dosyası yazılamadı: {e}"))?;

    let child = tokio::process::Command::new(&bin_path)
        .arg("--input")
        .arg(input_guard.path())
        .arg("--output")
        .arg(output_guard.path())
        .arg("--paper")
        .arg(&opts.paper_size)
        .arg("--orientation")
        .arg(&opts.orientation)
        .arg("--margins")
        .arg(&opts.margins)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| format!("pdf_exporter başlatılamadı: {e}"))?;

    let output = tokio::time::timeout(
        std::time::Duration::from_secs(PDF_EXPORT_TIMEOUT_SECS),
        child.wait_with_output(),
    )
    .await
    .map_err(|_| {
        format!("PDF dışa aktarma zaman aşımına uğradı ({PDF_EXPORT_TIMEOUT_SECS}s)")
    })?
    .map_err(|e| format!("pdf_exporter çalıştırılamadı: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let msg = stderr.trim();
        return Err(if msg.is_empty() {
            format!("pdf_exporter hata kodu ile sonlandı ({:?})", output.status.code())
        } else {
            format!("pdf_exporter başarısız oldu: {msg}")
        });
    }

    let pdf_bytes = tokio::fs::read(output_guard.path())
        .await
        .map_err(|e| format!("Oluşturulan geçici PDF okunamadı: {e}"))?;

    if pdf_bytes.is_empty() || !pdf_bytes.starts_with(b"%PDF-") {
        return Err("pdf_exporter geçerli bir PDF dosyası üretmedi.".to_string());
    }

    let saved_path_str = target_path.to_string_lossy().to_string();
    tokio::task::spawn_blocking(move || {
        crate::commands::fs_ops::atomic_write_file(&target_path, &pdf_bytes)
    })
    .await
    .map_err(|e| format!("PDF kaydedilemedi: {e}"))?
    .map_err(|e| format!("PDF kaydedilemedi: {e}"))?;

    Ok(Some(saved_path_str))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_validate_pdf_options_accepts_allowlisted_values() {
        for paper in ["A4", "Letter"] {
            for orientation in ["portrait", "landscape"] {
                for margins in ["narrow", "normal", "wide"] {
                    let opts = PdfExportOptions {
                        paper_size: paper.to_string(),
                        orientation: orientation.to_string(),
                        margins: margins.to_string(),
                    };
                    assert!(
                        validate_pdf_options(&opts).is_ok(),
                        "Expected valid options ({paper}, {orientation}, {margins}) to pass"
                    );
                }
            }
        }
    }

    #[test]
    fn test_validate_pdf_options_rejects_invalid_and_injection_values() {
        let invalid_cases = [
            PdfExportOptions {
                paper_size: "A4; rm -rf /".to_string(),
                orientation: "portrait".to_string(),
                margins: "normal".to_string(),
            },
            PdfExportOptions {
                paper_size: "".to_string(),
                orientation: "portrait".to_string(),
                margins: "normal".to_string(),
            },
            PdfExportOptions {
                paper_size: "A3".to_string(),
                orientation: "portrait".to_string(),
                margins: "normal".to_string(),
            },
            PdfExportOptions {
                paper_size: "A4".to_string(),
                orientation: "diagonal".to_string(),
                margins: "normal".to_string(),
            },
            PdfExportOptions {
                paper_size: "A4".to_string(),
                orientation: "portrait".to_string(),
                margins: "../../etc/passwd".to_string(),
            },
        ];

        for opts in invalid_cases {
            assert!(
                validate_pdf_options(&opts).is_err(),
                "Expected invalid options {:?} to be rejected",
                opts
            );
        }
    }

    #[test]
    fn test_temp_file_guard_permissions_and_cleanup_on_drop() {
        let created_path = {
            let guard = TempFileGuard::create_new("openmd-test", "html")
                .expect("TempFileGuard::create_new must succeed");
            let path = guard.path().to_path_buf();
            assert!(path.exists(), "Temp file must exist while guard is alive");

            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let mode = std::fs::metadata(&path)
                    .expect("metadata must succeed")
                    .permissions()
                    .mode()
                    & 0o777;
                assert_eq!(mode, 0o600, "Temp file permissions must be 0600");
            }

            path
        };

        assert!(
            !created_path.exists(),
            "Temp file must be deleted when TempFileGuard drops"
        );
    }

    #[test]
    fn test_temp_file_guard_cleanup_on_early_return_and_missing_file() {
        fn inner(remove_early: bool) -> Result<std::path::PathBuf, &'static str> {
            let guard = TempFileGuard::create_new("openmd-test-early", "pdf")
                .expect("TempFileGuard::create_new must succeed");
            let p = guard.path().to_path_buf();
            if remove_early {
                std::fs::remove_file(&p).expect("manual removal should succeed");
            }
            Err("simulated early error")
        }

        let err = inner(false);
        assert!(err.is_err());

        let err_missing = inner(true);
        assert!(err_missing.is_err());

        // Verify unique path generation leaves no stray files from a fresh guard
        let p = {
            let g1 = TempFileGuard::create_new("openmd-test-uniq", "html").unwrap();
            let g2 = TempFileGuard::create_new("openmd-test-uniq", "html").unwrap();
            assert_ne!(g1.path(), g2.path());
            (g1.path().to_path_buf(), g2.path().to_path_buf())
        };
        assert!(!p.0.exists());
        assert!(!p.1.exists());
    }
}
