use ignore::{WalkBuilder, WalkState};
use regex::{Regex, RegexBuilder};
use serde::Serialize;
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tokio::task;

pub const MAX_SEARCH_FILE_BYTES: u64 = 2 * 1024 * 1024;
pub const DEFAULT_MAX_SEARCH_RESULTS: usize = 200;
pub const DEFAULT_MAX_WORKSPACE_FILES: usize = 5000;

const SKIP_DIRS: &[&str] = &["node_modules", "dist", "dist-electron", "target"];
const ALLOWED_DOT_ENTRIES: &[&str] = &[".cursor", ".agents"];
const MAX_LINE_SNIPPET_BYTES: usize = 500;
const HEADING_READ_MAX_BYTES: u64 = 32 * 1024;
const HEADING_READ_MAX_LINES: usize = 300;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSearchMatch {
    pub file_path: String,
    pub file_name: String,
    pub relative_path: String,
    pub line_number: usize,
    pub line_text: String,
    pub match_start: usize,
    pub match_end: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSearchResult {
    pub matches: Vec<WorkspaceSearchMatch>,
    pub truncated: bool,
    pub scanned_files: usize,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileEntry {
    pub path: String,
    pub name: String,
    pub relative_path: String,
    pub first_heading: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileListResult {
    pub files: Vec<WorkspaceFileEntry>,
    pub truncated: bool,
}

fn is_markdown_file(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| matches!(ext.to_ascii_lowercase().as_str(), "md" | "mdx" | "markdown"))
}

fn utf8_byte_to_utf16_offset(line: &str, byte_offset: usize) -> usize {
    let mut clamped = byte_offset.min(line.len());
    while clamped > 0 && !line.is_char_boundary(clamped) {
        clamped -= 1;
    }
    line[..clamped].encode_utf16().count()
}

fn build_workspace_walker(root: &Path) -> WalkBuilder {
    let mut builder = WalkBuilder::new(root);
    builder
        .hidden(false)
        .git_ignore(true)
        .git_global(false)
        .git_exclude(true)
        .require_git(false)
        .follow_links(false)
        .filter_entry(|entry| {
            if entry.depth() == 0 {
                return true;
            }
            let name = entry.file_name().to_string_lossy();
            if SKIP_DIRS.contains(&name.as_ref()) {
                return false;
            }
            if name.starts_with('.') && !ALLOWED_DOT_ENTRIES.contains(&name.as_ref()) {
                return false;
            }
            true
        });
    builder
}

fn read_leading_chunk(path: &Path) -> Option<String> {
    let file = File::open(path).ok()?;
    let mut reader = BufReader::new(file.take(HEADING_READ_MAX_BYTES));
    let mut collected = Vec::new();
    let mut line_buf = Vec::new();

    for _ in 0..HEADING_READ_MAX_LINES {
        line_buf.clear();
        let bytes_read = reader.read_until(b'\n', &mut line_buf).ok()?;
        if bytes_read == 0 {
            break;
        }
        if line_buf.contains(&0u8) {
            return None;
        }
        collected.extend_from_slice(&line_buf);
    }

    Some(String::from_utf8_lossy(&collected).into_owned())
}

fn read_text_markdown_file(path: &Path) -> Option<String> {
    let metadata = fs::metadata(path).ok()?;
    if !metadata.is_file() || metadata.len() > MAX_SEARCH_FILE_BYTES {
        return None;
    }
    let bytes = fs::read(path).ok()?;
    if bytes.contains(&0u8) {
        return None;
    }
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

fn clip_line_for_match(line: &str, match_start_byte: usize, match_end_byte: usize) -> (String, usize, usize) {
    if line.len() <= MAX_LINE_SNIPPET_BYTES {
        return (
            line.to_string(),
            utf8_byte_to_utf16_offset(line, match_start_byte),
            utf8_byte_to_utf16_offset(line, match_end_byte),
        );
    }

    let context = 120usize;
    let mut start = match_start_byte.saturating_sub(context);
    while start > 0 && !line.is_char_boundary(start) {
        start -= 1;
    }
    let mut end = (match_end_byte + context).min(line.len());
    while end < line.len() && !line.is_char_boundary(end) {
        end += 1;
    }

    let prefix = if start > 0 { "…" } else { "" };
    let suffix = if end < line.len() { "…" } else { "" };
    let snippet_core = &line[start..end];
    let snippet = format!("{prefix}{snippet_core}{suffix}");
    let prefix_utf16 = prefix.encode_utf16().count();
    let rel_start = prefix_utf16 + utf8_byte_to_utf16_offset(snippet_core, match_start_byte.saturating_sub(start));
    let rel_end = prefix_utf16 + utf8_byte_to_utf16_offset(snippet_core, match_end_byte.saturating_sub(start));
    (snippet, rel_start, rel_end)
}

fn extract_first_heading(content: &str) -> Option<String> {
    let mut in_code_block = false;
    let mut active_fence_char = '\0';
    let mut active_fence_len = 0usize;

    for line in content.lines().take(300) {
        let trimmed = line.trim();
        let fence_char = trimmed.chars().next();
        if matches!(fence_char, Some('`') | Some('~')) {
            let fc = fence_char.unwrap();
            let count = trimmed.chars().take_while(|&c| c == fc).count();
            if count >= 3 {
                if !in_code_block {
                    let rest = &trimmed[count..];
                    let closing_marker: String = std::iter::repeat_n(fc, count).collect();
                    if !rest.contains(&closing_marker) {
                        in_code_block = true;
                        active_fence_char = fc;
                        active_fence_len = count;
                    }
                    continue;
                } else if fc == active_fence_char && count >= active_fence_len {
                    in_code_block = false;
                    active_fence_char = '\0';
                    active_fence_len = 0;
                    continue;
                }
            }
        }

        if in_code_block {
            continue;
        }

        let hashes = line.chars().take_while(|&c| c == '#').count();
        if (1..=6).contains(&hashes) {
            let rest = &line[hashes..];
            if rest.starts_with(char::is_whitespace) {
                let mut text = rest.trim();
                // Strip optional trailing ATX closing hashes (e.g. "## Heading ##")
                if let Some(stripped) = text.strip_suffix(|c: char| c == '#') {
                    let without_hashes = stripped.trim_end_matches('#');
                    if without_hashes.ends_with(char::is_whitespace) {
                        text = without_hashes.trim();
                    }
                }
                if !text.is_empty() {
                    return Some(text.to_string());
                }
            }
        }
    }

    None
}

fn build_search_regex(query: &str, case_sensitive: bool, use_regex: bool) -> Result<Regex, String> {
    let pattern = if use_regex {
        query.to_string()
    } else {
        regex::escape(query)
    };
    RegexBuilder::new(&pattern)
        .case_insensitive(!case_sensitive)
        .build()
        .map_err(|err| format!("Invalid regular expression: {err}"))
}

#[derive(Default)]
struct SearchCollector {
    matches: Vec<WorkspaceSearchMatch>,
    truncated: bool,
}

fn run_workspace_search(
    root_dir: String,
    query: String,
    case_sensitive: bool,
    use_regex: bool,
    max_results: usize,
) -> Result<WorkspaceSearchResult, String> {
    if query.trim().is_empty() || max_results == 0 {
        return Ok(WorkspaceSearchResult {
            matches: Vec::new(),
            truncated: false,
            scanned_files: 0,
            elapsed_ms: 0,
        });
    }

    let root = PathBuf::from(&root_dir);
    if !root.is_dir() {
        return Err(format!(
            "Workspace root does not exist or is not a directory: {}",
            root.display()
        ));
    }

    let regex = Arc::new(build_search_regex(&query, case_sensitive, use_regex)?);
    let started = Instant::now();
    let collector = Arc::new(Mutex::new(SearchCollector::default()));
    let scanned_files = Arc::new(AtomicUsize::new(0));
    let stop_flag = Arc::new(AtomicBool::new(false));
    let root_arc = Arc::new(root.clone());

    build_workspace_walker(&root)
        .build_parallel()
        .run(|| {
            let regex = Arc::clone(&regex);
            let collector = Arc::clone(&collector);
            let scanned_files = Arc::clone(&scanned_files);
            let stop_flag = Arc::clone(&stop_flag);
            let root = Arc::clone(&root_arc);

            Box::new(move |entry_res| {
                if stop_flag.load(Ordering::Relaxed) {
                    return WalkState::Quit;
                }

                let entry = match entry_res {
                    Ok(e) => e,
                    Err(_) => return WalkState::Continue,
                };

                let path = entry.path();
                if !entry.file_type().is_some_and(|ft| ft.is_file()) || !is_markdown_file(path) {
                    return WalkState::Continue;
                }

                let Some(content) = read_text_markdown_file(path) else {
                    return WalkState::Continue;
                };

                scanned_files.fetch_add(1, Ordering::Relaxed);

                let relative_path = path
                    .strip_prefix(root.as_path())
                    .unwrap_or(path)
                    .to_string_lossy()
                    .replace('\\', "/");
                let file_name = path
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default();
                let file_path = path.to_string_lossy().into_owned();

                let mut file_matches = Vec::new();
                for (idx, raw_line) in content.lines().enumerate() {
                    let line = raw_line.strip_suffix('\r').unwrap_or(raw_line);
                    for m in regex.find_iter(line) {
                        if m.start() == m.end() {
                            break;
                        }
                        let (line_text, match_start, match_end) =
                            clip_line_for_match(line, m.start(), m.end());
                        file_matches.push(WorkspaceSearchMatch {
                            file_path: file_path.clone(),
                            file_name: file_name.clone(),
                            relative_path: relative_path.clone(),
                            line_number: idx + 1,
                            line_text,
                            match_start,
                            match_end,
                        });
                        if file_matches.len() > max_results {
                            break;
                        }
                    }
                    if file_matches.len() > max_results {
                        break;
                    }
                }

                if file_matches.is_empty() {
                    return WalkState::Continue;
                }

                let mut guard = collector.lock().unwrap_or_else(|e| e.into_inner());
                for item in file_matches {
                    if guard.matches.len() >= max_results {
                        guard.truncated = true;
                        stop_flag.store(true, Ordering::Relaxed);
                        return WalkState::Quit;
                    }
                    guard.matches.push(item);
                }

                WalkState::Continue
            })
        });

    let mut collected = collector.lock().unwrap_or_else(|e| e.into_inner());
    collected.matches.sort_by(|a, b| {
        a.relative_path
            .cmp(&b.relative_path)
            .then_with(|| a.line_number.cmp(&b.line_number))
            .then_with(|| a.match_start.cmp(&b.match_start))
    });

    Ok(WorkspaceSearchResult {
        matches: std::mem::take(&mut collected.matches),
        truncated: collected.truncated,
        scanned_files: scanned_files.load(Ordering::Relaxed),
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

fn run_workspace_list(root_dir: String, max_files: usize) -> Result<WorkspaceFileListResult, String> {
    let root = PathBuf::from(&root_dir);
    if !root.is_dir() {
        return Err(format!(
            "Workspace root does not exist or is not a directory: {}",
            root.display()
        ));
    }

    if max_files == 0 {
        return Ok(WorkspaceFileListResult {
            files: Vec::new(),
            truncated: false,
        });
    }

    let mut files = Vec::new();
    let mut truncated = false;

    for entry_res in build_workspace_walker(&root).build() {
        let entry = match entry_res {
            Ok(e) => e,
            Err(_) => continue,
        };
        if !entry.file_type().is_some_and(|ft| ft.is_file()) {
            continue;
        }
        let path = entry.path();
        if !is_markdown_file(path) {
            continue;
        }

        if files.len() >= max_files {
            truncated = true;
            break;
        }

        let first_heading = read_leading_chunk(path).and_then(|text| extract_first_heading(&text));

        let relative_path = path
            .strip_prefix(&root)
            .unwrap_or(path)
            .to_string_lossy()
            .replace('\\', "/");
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();

        files.push(WorkspaceFileEntry {
            path: path.to_string_lossy().into_owned(),
            name,
            relative_path,
            first_heading,
        });
    }

    files.sort_by_key(|a| a.relative_path.to_lowercase());

    Ok(WorkspaceFileListResult { files, truncated })
}

#[tauri::command]
pub async fn search_workspace_files(
    root_dir: String,
    query: String,
    case_sensitive: Option<bool>,
    use_regex: Option<bool>,
    max_results: Option<usize>,
) -> Result<WorkspaceSearchResult, String> {
    let cs = case_sensitive.unwrap_or(false);
    let re = use_regex.unwrap_or(false);
    let cap = max_results.unwrap_or(DEFAULT_MAX_SEARCH_RESULTS);
    task::spawn_blocking(move || run_workspace_search(root_dir, query, cs, re, cap))
        .await
        .map_err(|err| format!("Workspace search task failed: {err}"))?
}

#[tauri::command]
pub async fn list_workspace_files(
    root_dir: String,
    max_files: Option<usize>,
) -> Result<WorkspaceFileListResult, String> {
    let cap = max_files.unwrap_or(DEFAULT_MAX_WORKSPACE_FILES);
    task::spawn_blocking(move || run_workspace_list(root_dir, cap))
        .await
        .map_err(|err| format!("Workspace file listing task failed: {err}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[tokio::test]
    async fn test_search_respects_gitignore_skips_binary_and_oversized() {
        let dir = tempdir().unwrap();
        let root = dir.path();

        fs::write(root.join(".gitignore"), "ignored.md\n").unwrap();
        fs::write(root.join("ignored.md"), "needle in ignored file\n").unwrap();
        fs::write(root.join("binary.md"), b"needle\0binary\n").unwrap();

        let huge_payload = format!("needle {}\n", "a".repeat((MAX_SEARCH_FILE_BYTES as usize) + 128));
        fs::write(root.join("huge.md"), huge_payload).unwrap();
        fs::write(root.join("note.md"), "# Note\nThis has needle inside.\n").unwrap();

        let res = search_workspace_files(
            root.to_string_lossy().to_string(),
            "needle".to_string(),
            Some(false),
            Some(false),
            None,
        )
        .await
        .unwrap();

        assert_eq!(res.matches.len(), 1);
        assert_eq!(res.matches[0].file_name, "note.md");
        assert_eq!(res.matches[0].line_number, 2);
        assert!(!res.truncated);
    }

    #[tokio::test]
    async fn test_search_truncates_at_max_results() {
        let dir = tempdir().unwrap();
        let root = dir.path();

        let lines: Vec<String> = (1..=250)
            .map(|i| format!("Line {i}: matching token here"))
            .collect();
        fs::write(root.join("many.md"), lines.join("\n")).unwrap();

        let res = search_workspace_files(
            root.to_string_lossy().to_string(),
            "matching token".to_string(),
            Some(false),
            Some(false),
            None,
        )
        .await
        .unwrap();

        assert_eq!(res.matches.len(), DEFAULT_MAX_SEARCH_RESULTS);
        assert!(res.truncated);
    }

    #[tokio::test]
    async fn test_list_workspace_files_extracts_first_heading_and_caps() {
        let dir = tempdir().unwrap();
        let root = dir.path();

        fs::write(
            root.join("alpha.md"),
            "```markdown\n# Fake Heading Inside Fence\n```\n\n## Real Heading\nBody\n",
        )
        .unwrap();
        fs::write(root.join("beta.md"), "# Beta Title\nContent\n").unwrap();
        fs::write(root.join("gamma.mdx"), "No heading here\n").unwrap();

        let full = list_workspace_files(root.to_string_lossy().to_string(), None)
            .await
            .unwrap();
        assert_eq!(full.files.len(), 3);
        assert!(!full.truncated);

        let alpha = full.files.iter().find(|f| f.name == "alpha.md").unwrap();
        assert_eq!(alpha.first_heading.as_deref(), Some("Real Heading"));
        let beta = full.files.iter().find(|f| f.name == "beta.md").unwrap();
        assert_eq!(beta.first_heading.as_deref(), Some("Beta Title"));
        let gamma = full.files.iter().find(|f| f.name == "gamma.mdx").unwrap();
        assert_eq!(gamma.first_heading, None);

        let capped = list_workspace_files(root.to_string_lossy().to_string(), Some(2))
            .await
            .unwrap();
        assert_eq!(capped.files.len(), 2);
        assert!(capped.truncated);
    }

    #[tokio::test]
    async fn test_search_hidden_allowlist_regex_and_utf16_offsets() {
        let dir = tempdir().unwrap();
        let root = dir.path();

        fs::create_dir_all(root.join(".cursor")).unwrap();
        fs::create_dir_all(root.join(".agents")).unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::create_dir_all(root.join("node_modules/pkg")).unwrap();

        fs::write(root.join(".cursor/rules.md"), "Şifre: token-123 burada\n").unwrap();
        fs::write(root.join(".agents/skill.md"), "Agent token-456\n").unwrap();
        fs::write(root.join(".git/info.md"), "token-999 hidden\n").unwrap();
        fs::write(root.join("node_modules/pkg/readme.md"), "token-000 dep\n").unwrap();

        let res = search_workspace_files(
            root.to_string_lossy().to_string(),
            r"token-\d{3}".to_string(),
            Some(true),
            Some(true),
            None,
        )
        .await
        .unwrap();

        assert_eq!(res.matches.len(), 2);
        let cursor_match = res.matches.iter().find(|m| m.relative_path == ".cursor/rules.md").unwrap();
        let utf16_units: Vec<u16> = cursor_match.line_text.encode_utf16().collect();
        let sliced = String::from_utf16(&utf16_units[cursor_match.match_start..cursor_match.match_end]).unwrap();
        assert_eq!(sliced, "token-123");

        let invalid = search_workspace_files(
            root.to_string_lossy().to_string(),
            "[unclosed".to_string(),
            Some(false),
            Some(true),
            None,
        )
        .await;
        assert!(invalid.is_err());
    }

    #[tokio::test]
    async fn test_list_workspace_files_large_and_binary() {
        let dir = tempdir().unwrap();
        let root = dir.path();

        let large_path = root.join("large.md");
        let mut large_content = String::from("# Large Heading\n\n");
        large_content.push_str(&"x".repeat(40 * 1024));
        fs::write(&large_path, large_content).unwrap();

        let binary_path = root.join("binary.md");
        fs::write(&binary_path, b"# Hidden Heading\0binary-payload").unwrap();

        let chunk = read_leading_chunk(&large_path).expect("should read leading chunk for >32 KiB file");
        assert!(chunk.len() <= 32 * 1024);
        assert_eq!(extract_first_heading(&chunk).as_deref(), Some("Large Heading"));
        assert!(read_leading_chunk(&binary_path).is_none());

        let res = list_workspace_files(root.to_string_lossy().to_string(), None)
            .await
            .unwrap();
        let large_entry = res.files.iter().find(|f| f.name == "large.md").unwrap();
        assert_eq!(large_entry.first_heading.as_deref(), Some("Large Heading"));
        let binary_entry = res.files.iter().find(|f| f.name == "binary.md").unwrap();
        assert_eq!(binary_entry.first_heading, None);
    }
}
