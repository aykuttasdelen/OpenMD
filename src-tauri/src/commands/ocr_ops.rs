use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};
use tokio::process::{ChildStderr, Command};

pub const MAX_IMAGE_OCR_BYTES: u64 = 25 * 1024 * 1024;
pub const ALLOWED_IMAGE_OCR_EXTENSIONS: &[&str] =
    &["png", "jpg", "jpeg", "webp", "tiff", "tif", "heic", "bmp", "gif"];
const IMAGE_OCR_TIMEOUT_SECS: u64 = 30;
const MAX_STDERR_BYTES: usize = 32 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OCRProgressPayload {
    #[serde(rename = "type")]
    pub msg_type: String,
    pub page: usize,
    #[serde(rename = "totalPages")]
    pub total_pages: usize,
    pub percent: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OCRPage {
    #[serde(rename = "pageNumber")]
    pub page_number: usize,
    #[serde(rename = "isOcr")]
    pub is_ocr: bool,
    pub text: String,
    #[serde(default)]
    pub images: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OCRResult {
    pub success: bool,
    #[serde(rename = "totalPages")]
    pub total_pages: usize,
    #[serde(rename = "processedPages")]
    pub processed_pages: usize,
    pub markdown: String,
    pub pages: Vec<OCRPage>,
    #[serde(default, rename = "extractedImages")]
    pub extracted_images: Vec<String>,
    pub error: Option<String>,
}

enum OCRExecutionTarget {
    CompiledBinary(PathBuf),
    SwiftScript(PathBuf),
}

fn is_newer(a: &Path, b: &Path) -> bool {
    match (
        std::fs::metadata(a).and_then(|m| m.modified()),
        std::fs::metadata(b).and_then(|m| m.modified()),
    ) {
        (Ok(ta), Ok(tb)) => ta > tb,
        _ => false,
    }
}

fn resolve_ocr_target(app: &AppHandle) -> Result<OCRExecutionTarget, String> {
    let mut found_bin: Option<PathBuf> = None;
    let mut found_script: Option<PathBuf> = None;

    // Prefer workspace script in development if present
    let script_candidates = [
        "native/ocr_engine.swift",
        "src-tauri/native/ocr_engine.swift",
        "../src-tauri/native/ocr_engine.swift",
    ];
    for c in &script_candidates {
        let path = Path::new(c);
        if path.exists() {
            found_script = Some(path.to_path_buf());
            break;
        }
    }

    // 1. Check bundle resources directory
    if let Ok(res_dir) = app.path().resource_dir() {
        for rel in ["native/ocr_engine", "ocr_engine"] {
            let bin = res_dir.join(rel);
            if bin.exists() && found_bin.is_none() {
                found_bin = Some(bin);
            }
        }
        if found_script.is_none() {
            for rel in ["native/ocr_engine.swift", "ocr_engine.swift"] {
                let script = res_dir.join(rel);
                if script.exists() {
                    found_script = Some(script);
                    break;
                }
            }
        }
    }

    // 2. Check next to current executable
    if found_bin.is_none()
        && let Ok(curr_exe) = std::env::current_exe()
        && let Some(parent) = curr_exe.parent()
    {
        for rel in ["ocr_engine", "native/ocr_engine"] {
            let candidate = parent.join(rel);
            if candidate.exists() {
                found_bin = Some(candidate);
                break;
            }
        }
    }

    // 3. Check workspace / relative directories for binary
    if found_bin.is_none() {
        let bin_candidates = [
            "native/ocr_engine",
            "src-tauri/native/ocr_engine",
            "../src-tauri/native/ocr_engine",
        ];
        for c in &bin_candidates {
            let path = Path::new(c);
            if path.exists() {
                found_bin = Some(path.to_path_buf());
                break;
            }
        }
    }

    // In release builds, prefer bundled binary over compiling script on end-user machine
    if !cfg!(debug_assertions)
        && let Some(bin) = found_bin
    {
        return Ok(OCRExecutionTarget::CompiledBinary(bin));
    }

    // If script is available, compile/cache to temp_dir outside src-tauri watcher whenever script is newer than cached_bin
    if let Some(ref script) = found_script {
        let cached_bin = std::env::temp_dir().join("openmd_ocr_engine");
        if !cached_bin.exists() || is_newer(script, &cached_bin) {
            let tmp_bin = std::env::temp_dir().join(format!(
                "openmd_ocr_engine.{}.tmp",
                std::process::id()
            ));
            let status = std::process::Command::new("swiftc")
                .arg("-O")
                .arg(script)
                .arg("-o")
                .arg(&tmp_bin)
                .status();
            let compile_ok = matches!(status, Ok(s) if s.success());
            if compile_ok
                && tmp_bin.exists()
                && std::fs::rename(&tmp_bin, &cached_bin).is_ok()
            {
                return Ok(OCRExecutionTarget::CompiledBinary(cached_bin));
            }
            let _ = std::fs::remove_file(&tmp_bin);
        } else {
            return Ok(OCRExecutionTarget::CompiledBinary(cached_bin));
        }
    }

    if let Some(bin) = found_bin {
        return Ok(OCRExecutionTarget::CompiledBinary(bin));
    }
    if let Some(script) = found_script {
        return Ok(OCRExecutionTarget::SwiftScript(script));
    }

    Err("OCR motoru (ocr_engine veya ocr_engine.swift) bulunamadı.".to_string())
}

pub fn validate_image_ocr_path(path: &Path) -> Result<PathBuf, String> {
    let os_bytes = path.as_os_str().as_encoded_bytes();
    if os_bytes.is_empty() || os_bytes.contains(&0) {
        return Err("Geçersiz görsel dosya yolu.".to_string());
    }

    let canonical = std::fs::canonicalize(path)
        .map_err(|_| format!("Belirtilen görsel dosyası bulunamadı: {}", path.display()))?;

    let metadata = std::fs::metadata(&canonical)
        .map_err(|e| format!("Görsel dosyası metadata okunamadı: {}", e))?;
    if !metadata.is_file() {
        return Err(format!("Belirtilen yol bir dosya değil: {}", path.display()));
    }

    let ext = canonical
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    if !ALLOWED_IMAGE_OCR_EXTENSIONS.contains(&ext.as_str()) {
        return Err(format!(
            "Desteklenmeyen görsel uzantısı: '{}'. İzin verilenler: {}",
            ext,
            ALLOWED_IMAGE_OCR_EXTENSIONS.join(", ")
        ));
    }

    if metadata.len() > MAX_IMAGE_OCR_BYTES {
        return Err(format!(
            "Görsel dosyası çok büyük ({} bayt). Maksimum izin verilen boyut: {} MiB.",
            metadata.len(),
            MAX_IMAGE_OCR_BYTES / (1024 * 1024)
        ));
    }

    Ok(canonical)
}

fn is_valid_ocr_language_token(token: &str) -> bool {
    let mut parts = token.split('-');
    let Some(primary) = parts.next() else {
        return false;
    };
    if !(2..=3).contains(&primary.len()) || !primary.bytes().all(|b| b.is_ascii_alphabetic()) {
        return false;
    }
    match (parts.next(), parts.next()) {
        (None, None) => true,
        (Some(region), None) => {
            (2..=4).contains(&region.len()) && region.bytes().all(|b| b.is_ascii_alphanumeric())
        }
        _ => false,
    }
}

pub fn validate_ocr_languages(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("OCR dil listesi boş olamaz.".to_string());
    }

    let mut normalized = Vec::new();
    for part in trimmed.split(',') {
        let token = part.trim();
        if token.is_empty() || !is_valid_ocr_language_token(token) {
            return Err(format!("Geçersiz OCR dil kodu: '{}'", token));
        }
        normalized.push(token);
        if normalized.len() > 8 {
            return Err("En fazla 8 OCR dili belirtilebilir.".to_string());
        }
    }

    Ok(normalized.join(","))
}

fn map_allowed_image_mime_subtype(subtype: &str) -> Result<&'static str, String> {
    match subtype.to_ascii_lowercase().as_str() {
        "png" => Ok("png"),
        "jpeg" | "jpg" => Ok("jpg"),
        "webp" => Ok("webp"),
        "tiff" | "tif" => Ok("tiff"),
        "heic" => Ok("heic"),
        "bmp" => Ok("bmp"),
        "gif" => Ok("gif"),
        _ => Err(format!("Desteklenmeyen görsel MIME türü: image/{}", subtype)),
    }
}

pub fn decode_fallback_base64_image(raw: &str) -> Result<(Vec<u8>, &'static str), String> {
    use base64::{engine::general_purpose::STANDARD as BASE64, Engine};

    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Boş görsel verisi.".to_string());
    }

    let (ext, b64_payload) = if trimmed.starts_with("data:") {
        let Some(after_prefix) = trimmed.strip_prefix("data:image/") else {
            return Err("Geçersiz görsel data URL öneki.".to_string());
        };
        let Some((subtype, rest)) = after_prefix.split_once(";base64,") else {
            return Err("Geçersiz base64 data URL biçimi.".to_string());
        };
        let ext = map_allowed_image_mime_subtype(subtype.trim())?;
        (ext, rest)
    } else {
        ("png", trimmed)
    };

    if b64_payload.is_empty() {
        return Err("Base64 görsel yükü boş.".to_string());
    }

    let max_b64_len = (MAX_IMAGE_OCR_BYTES as usize).div_ceil(3) * 4;
    if b64_payload.len() > max_b64_len {
        return Err(format!(
            "Görsel boyutu {} MiB sınırını aşıyor.",
            MAX_IMAGE_OCR_BYTES / (1024 * 1024)
        ));
    }

    let bytes = BASE64
        .decode(b64_payload)
        .map_err(|e| format!("Geçersiz base64 görsel verisi: {}", e))?;

    if bytes.is_empty() {
        return Err("Çözümlenen görsel verisi boş.".to_string());
    }
    if bytes.len() as u64 > MAX_IMAGE_OCR_BYTES {
        return Err(format!(
            "Pano görseli çok büyük ({} bayt). Maksimum izin verilen boyut: {} MiB.",
            bytes.len(),
            MAX_IMAGE_OCR_BYTES / (1024 * 1024)
        ));
    }

    Ok((bytes, ext))
}

fn spawn_bounded_stderr_reader(mut stderr: ChildStderr) -> tokio::task::JoinHandle<String> {
    tokio::spawn(async move {
        let mut buf = String::new();
        let mut chunk = [0u8; 4096];
        loop {
            match stderr.read(&mut chunk).await {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    if buf.len() < MAX_STDERR_BYTES {
                        let remaining = MAX_STDERR_BYTES - buf.len();
                        let take = n.min(remaining);
                        buf.push_str(&String::from_utf8_lossy(&chunk[..take]));
                    }
                }
            }
        }
        buf
    })
}

fn build_ocr_command(target: OCRExecutionTarget, args: &[String]) -> Command {
    let mut cmd = match target {
        OCRExecutionTarget::CompiledBinary(bin_path) => {
            let mut c = Command::new(bin_path);
            c.args(args);
            c
        }
        OCRExecutionTarget::SwiftScript(script_path) => {
            let mut c = Command::new("swift");
            c.arg(script_path);
            c.args(args);
            c
        }
    };
    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::piped());
    cmd.kill_on_drop(true);
    cmd
}

async fn run_ocr_binary_with_timeout(
    target: OCRExecutionTarget,
    args: &[String],
) -> Result<OCRResult, String> {
    let mut cmd = build_ocr_command(target, args);
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("OCR motoru başlatılamadı: {}", e))?;

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "OCR standart çıktı kanalı alınamadı.".to_string())?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| "OCR hata çıktı kanalı alınamadı.".to_string())?;
    let stderr_task = spawn_bounded_stderr_reader(stderr);

    let io_future = async {
        let mut reader = BufReader::new(stdout).lines();
        let mut final_result: Option<OCRResult> = None;

        while let Ok(Some(line)) = reader.next_line().await {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Ok(res) = serde_json::from_str::<OCRResult>(trimmed) {
                final_result = Some(res);
            }
        }

        let status = child
            .wait()
            .await
            .map_err(|e| format!("OCR süreci beklenirken hata oluştu: {}", e))?;

        Ok::<_, String>((final_result, status))
    };

    let (final_result, status) =
        match tokio::time::timeout(Duration::from_secs(IMAGE_OCR_TIMEOUT_SECS), io_future).await {
            Ok(res) => res?,
            Err(_) => {
                let _ = child.kill().await;
                let _ = child.wait().await;
                stderr_task.abort();
                let _ = stderr_task.await;
                return Err(format!(
                    "Görsel OCR işlemi {} saniye zaman aşımına uğradı.",
                    IMAGE_OCR_TIMEOUT_SECS
                ));
            }
        };
    let stderr_output = stderr_task.await.unwrap_or_default();

    if let Some(res) = final_result {
        if !res.success {
            return Err(res
                .error
                .unwrap_or_else(|| "Bilinmeyen bir OCR hatası oluştu.".to_string()));
        }
        Ok(res)
    } else if !status.success() {
        let stderr_snippet = stderr_output.trim();
        if !stderr_snippet.is_empty() {
            Err(format!(
                "OCR motoru hata kodu ile sonlandı ({:?}): {}",
                status.code(),
                stderr_snippet
            ))
        } else {
            Err(format!(
                "OCR motoru hata kodu ile sonlandı ({:?})",
                status.code()
            ))
        }
    } else {
        Err("OCR işlemi tamamlandı ancak geçerli bir sonuç üretilemedi.".to_string())
    }
}

#[tauri::command]
pub async fn ocr_image_file(
    app: AppHandle,
    image_path: String,
    languages: Option<String>,
) -> Result<OCRResult, String> {
    let valid_langs = match languages {
        Some(ref raw) if !raw.trim().is_empty() => Some(validate_ocr_languages(raw)?),
        _ => None,
    };

    let path_for_check = PathBuf::from(&image_path);
    let canonical_path =
        tokio::task::spawn_blocking(move || validate_image_ocr_path(&path_for_check))
            .await
            .map_err(|e| format!("Görsel yol doğrulaması başarısız: {}", e))??;

    let app_clone = app.clone();
    let target = tokio::task::spawn_blocking(move || resolve_ocr_target(&app_clone))
        .await
        .map_err(|e| format!("OCR hedef çözümü başarısız: {}", e))??;

    let mut args = vec![
        "--image".to_string(),
        canonical_path.to_string_lossy().to_string(),
    ];
    if let Some(langs) = valid_langs {
        args.push("--languages".to_string());
        args.push(langs);
    }

    run_ocr_binary_with_timeout(target, &args).await
}

#[tauri::command]
pub async fn ocr_clipboard_image(
    app: AppHandle,
    languages: Option<String>,
    fallback_base64: Option<String>,
) -> Result<OCRResult, String> {
    let valid_langs = match languages {
        Some(ref raw) if !raw.trim().is_empty() => Some(validate_ocr_languages(raw)?),
        _ => None,
    };

    let app_clone = app.clone();
    let target = tokio::task::spawn_blocking(move || resolve_ocr_target(&app_clone))
        .await
        .map_err(|e| format!("OCR hedef çözümü başarısız: {}", e))??;

    if let Some(raw_b64) = fallback_base64 {
        let (bytes, ext) = decode_fallback_base64_image(&raw_b64)?;
        let temp_guard =
            crate::commands::export_ops::TempFileGuard::create_new("openmd-ocr", ext)?;
        tokio::fs::write(temp_guard.path(), &bytes)
            .await
            .map_err(|e| format!("Geçici OCR görseli yazılamadı: {}", e))?;

        let mut args = vec![
            "--image".to_string(),
            temp_guard.path().to_string_lossy().to_string(),
        ];
        if let Some(langs) = valid_langs {
            args.push("--languages".to_string());
            args.push(langs);
        }

        let result = run_ocr_binary_with_timeout(target, &args).await;
        drop(temp_guard);
        result
    } else {
        let mut args = vec!["--clipboard".to_string()];
        if let Some(langs) = valid_langs {
            args.push("--languages".to_string());
            args.push(langs);
        }

        run_ocr_binary_with_timeout(target, &args).await
    }
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn process_pdf_ocr(
    app: AppHandle,
    pdf_path: String,
    pages: Option<String>,
    languages: Option<String>,
    mode: Option<String>,
    extract_images: Option<bool>,
    output_dir: Option<String>,
    subfolder: Option<String>,
    image_placement: Option<String>,
) -> Result<OCRResult, String> {
    let path = Path::new(&pdf_path);
    if !path.exists() || !path.is_file() {
        return Err(format!("Belirtilen PDF dosyası bulunamadı: {}", pdf_path));
    }

    crate::commands::image_ops::register_asset_search_dir(path);
    crate::commands::image_ops::allow_asset_dir(&app, path);

    let app_clone = app.clone();
    let target = tokio::task::spawn_blocking(move || resolve_ocr_target(&app_clone))
        .await
        .map_err(|e| format!("OCR hedef çözümü başarısız: {}", e))??;

    let page_arg = pages.unwrap_or_else(|| "all".to_string());
    let lang_arg = languages.unwrap_or_else(|| "tr-TR,en-US".to_string());
    let mode_arg = mode.unwrap_or_else(|| "hybrid".to_string());
    let extract_images_arg = if extract_images.unwrap_or(true) {
        "true".to_string()
    } else {
        "false".to_string()
    };
    let output_dir_arg = output_dir.unwrap_or_else(|| {
        path.parent()
            .and_then(|p| p.to_str())
            .unwrap_or("")
            .to_string()
    });

    if !output_dir_arg.is_empty() {
        let out_path = Path::new(&output_dir_arg);
        crate::commands::image_ops::register_asset_search_dir(out_path);
        crate::commands::image_ops::allow_asset_dir(&app, out_path);
    }

    let mut common_args = vec![
        "--input".to_string(),
        pdf_path.clone(),
        "--pages".to_string(),
        page_arg,
        "--languages".to_string(),
        lang_arg,
        "--mode".to_string(),
        mode_arg,
        "--extract-images".to_string(),
        extract_images_arg,
    ];
    if !output_dir_arg.is_empty() {
        common_args.push("--output-dir".to_string());
        common_args.push(output_dir_arg);
    }
    if let Some(sub) = subfolder
        && !sub.trim().is_empty()
    {
        common_args.push("--subfolder".to_string());
        common_args.push(sub);
    }
    let placement_arg = image_placement.unwrap_or_else(|| "folderOnly".to_string());
    common_args.push("--placement".to_string());
    common_args.push(placement_arg);

    let mut cmd = build_ocr_command(target, &common_args);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("OCR motoru başlatılamadı: {}", e))?;

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "OCR standart çıktı kanalı alınamadı.".to_string())?;

    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| "OCR hata çıktı kanalı alınamadı.".to_string())?;
    let stderr_task = spawn_bounded_stderr_reader(stderr);

    let mut reader = BufReader::new(stdout).lines();
    let mut final_result: Option<OCRResult> = None;

    while let Ok(Some(line)) = reader.next_line().await {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        // Try parsing progress event
        if let Ok(progress) = serde_json::from_str::<OCRProgressPayload>(trimmed)
            && progress.msg_type == "progress"
        {
            let _ = app.emit("ocr:progress", progress);
        }

        // Try parsing final result
        if let Ok(res) = serde_json::from_str::<OCRResult>(trimmed) {
            final_result = Some(res);
        }
    }

    let status = child
        .wait()
        .await
        .map_err(|e| format!("OCR süreci beklenirken hata oluştu: {}", e))?;

    let stderr_output = stderr_task.await.unwrap_or_default();

    if let Some(res) = final_result {
        if !res.success {
            return Err(res
                .error
                .unwrap_or_else(|| "Bilinmeyen bir OCR hatası oluştu.".to_string()));
        }
        Ok(res)
    } else if !status.success() {
        let stderr_snippet = stderr_output.trim();
        if !stderr_snippet.is_empty() {
            Err(format!(
                "OCR motoru hata kodu ile sonlandı ({:?}): {}",
                status.code(),
                stderr_snippet
            ))
        } else {
            Err(format!(
                "OCR motoru hata kodu ile sonlandı ({:?})",
                status.code()
            ))
        }
    } else {
        Err("OCR işlemi tamamlandı ancak geçerli bir sonuç üretilemedi.".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
    use tempfile::tempdir;

    #[test]
    fn test_validate_image_ocr_path_accepts_valid_extensions() {
        let dir = tempdir().unwrap();
        for ext in ["png", "jpg", "webp", "PNG"] {
            let p = dir.path().join(format!("sample.{ext}"));
            std::fs::write(&p, b"fake image bytes").unwrap();
            let canonical = validate_image_ocr_path(&p).expect("valid image should pass");
            assert!(canonical.is_file());
        }
    }

    #[test]
    fn test_validate_image_ocr_path_rejects_invalid_inputs() {
        let dir = tempdir().unwrap();

        // Empty path & NUL byte
        assert!(validate_image_ocr_path(Path::new("")).is_err());
        assert!(validate_image_ocr_path(Path::new("foo\0bar.png")).is_err());

        // Missing file
        assert!(validate_image_ocr_path(&dir.path().join("missing.png")).is_err());

        // Directory
        assert!(validate_image_ocr_path(dir.path()).is_err());

        // Disallowed extensions
        for ext in ["pdf", "exe", "sh"] {
            let p = dir.path().join(format!("bad.{ext}"));
            std::fs::write(&p, b"not allowed").unwrap();
            assert!(
                validate_image_ocr_path(&p).is_err(),
                "extension .{ext} should be rejected"
            );
        }

        // Oversized (> 25 MiB)
        let big = dir.path().join("huge.png");
        let f = std::fs::File::create(&big).unwrap();
        f.set_len(MAX_IMAGE_OCR_BYTES + 1).unwrap();
        assert!(validate_image_ocr_path(&big).is_err());

        // Symlink escaping to disallowed extension
        #[cfg(unix)]
        {
            let target = dir.path().join("script.sh");
            std::fs::write(&target, b"#!/bin/sh\necho hi\n").unwrap();
            let link = dir.path().join("sneaky.png");
            std::os::unix::fs::symlink(&target, &link).unwrap();
            assert!(
                validate_image_ocr_path(&link).is_err(),
                "symlink to .sh must be rejected after canonicalization"
            );
        }
    }

    #[test]
    fn test_validate_ocr_languages() {
        assert_eq!(
            validate_ocr_languages("tr-TR,en-US").unwrap(),
            "tr-TR,en-US"
        );
        assert_eq!(validate_ocr_languages(" en , tr-TR ").unwrap(), "en,tr-TR");
        assert_eq!(validate_ocr_languages("en").unwrap(), "en");

        // Shell injection / invalid tokens
        assert!(validate_ocr_languages("; rm -rf /").is_err());
        assert!(validate_ocr_languages("en-US;ls").is_err());
        assert!(validate_ocr_languages("").is_err());
        assert!(validate_ocr_languages("en-US,,tr-TR").is_err());
        assert!(validate_ocr_languages("e").is_err());
        assert!(validate_ocr_languages("en-US-extra").is_err());

        // > 8 entries
        assert!(
            validate_ocr_languages("en,tr,de,fr,es,it,pt,nl,ja").is_err(),
            "more than 8 languages should be rejected"
        );
    }

    #[test]
    fn test_decode_fallback_base64_image_and_temp_guard_cleanup() {
        let png_bytes = b"\x89PNG\r\n\x1a\nfake";
        let raw_b64 = BASE64.encode(png_bytes);
        assert_eq!(
            decode_fallback_base64_image(&raw_b64).unwrap(),
            (png_bytes.to_vec(), "png")
        );

        let data_url = format!("data:image/png;base64,{raw_b64}");
        assert_eq!(
            decode_fallback_base64_image(&data_url).unwrap(),
            (png_bytes.to_vec(), "png")
        );

        let jpeg_url = format!("data:image/jpeg;base64,{raw_b64}");
        assert_eq!(
            decode_fallback_base64_image(&jpeg_url).unwrap(),
            (png_bytes.to_vec(), "jpg")
        );

        let webp_url = format!("data:image/webp;base64,{raw_b64}");
        assert_eq!(
            decode_fallback_base64_image(&webp_url).unwrap(),
            (png_bytes.to_vec(), "webp")
        );

        let svg_url = format!("data:image/svg+xml;base64,{raw_b64}");
        assert!(
            decode_fallback_base64_image(&svg_url).is_err(),
            "SVG data URL must be rejected"
        );
        assert!(decode_fallback_base64_image(&format!("data:text/plain;base64,{raw_b64}")).is_err());

        assert!(decode_fallback_base64_image("").is_err());
        assert!(decode_fallback_base64_image("not!valid!base64").is_err());
        assert!(decode_fallback_base64_image("data:image/png;base64,").is_err());

        let max_b64_len = (MAX_IMAGE_OCR_BYTES as usize).div_ceil(3) * 4;
        let oversized_err = decode_fallback_base64_image(&"A".repeat(max_b64_len + 4))
            .expect_err("oversized base64 payload should be rejected");
        assert_eq!(
            oversized_err,
            format!(
                "Görsel boyutu {} MiB sınırını aşıyor.",
                MAX_IMAGE_OCR_BYTES / (1024 * 1024)
            )
        );

        let tmp_path;
        {
            let guard = crate::commands::export_ops::TempFileGuard::create_new("openmd-ocr-test", "png")
                .unwrap();
            tmp_path = guard.path().to_path_buf();
            std::fs::write(&tmp_path, png_bytes).unwrap();
            assert!(tmp_path.exists());
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let mode = std::fs::metadata(&tmp_path).unwrap().permissions().mode() & 0o777;
                assert_eq!(mode, 0o600);
            }
        }
        assert!(!tmp_path.exists(), "TempFileGuard must delete temp file on drop");
    }
}
