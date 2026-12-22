use crate::logging;
use notify::event::{CreateKind, ModifyKind, RemoveKind};
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use tauri::{Emitter, State};

/// Duration (ms) during which a self-initiated write is suppressed.
pub const SELF_WRITE_TTL_MS: u64 = 1500;

/// Debounce window (ms) for coalescing rapid file-system events.
pub const WATCHER_DEBOUNCE_MS: u64 = 250;

/// Tauri event name emitted when external filesystem changes are detected.
pub const EXTERNAL_CHANGE_EVENT: &str = "fs:external-change";

const IGNORED_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "dist",
    "dist-electron",
    "target",
];

const ALLOWED_HIDDEN_DIRS: &[&str] = &[".cursor", ".agents"];
const TEMP_FILE_PREFIX: &str = ".openmd-tmp-";

/// Payload emitted on the `"fs:external-change"` Tauri event channel.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalChangeEvent {
    pub changed_paths: Vec<String>,
    pub removed_paths: Vec<String>,
    pub tree_dirty: bool,
}

/// Managed Tauri state wrapping the shared [`WorkspaceWatcher`].
pub struct WatcherState(pub Arc<WorkspaceWatcher>);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum RawWatchKind {
    Modified,
    CreatedFile,
    CreatedDir,
    RemovedFile,
    RemovedDir,
    RenamedOrUnknown,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RawWatchEvent {
    pub path: PathBuf,
    pub kind: RawWatchKind,
}

impl RawWatchEvent {
    #[cfg(test)]
    pub(crate) fn modified(path: PathBuf) -> Self {
        Self {
            path,
            kind: RawWatchKind::Modified,
        }
    }

    #[cfg(test)]
    pub(crate) fn created_file(path: PathBuf) -> Self {
        Self {
            path,
            kind: RawWatchKind::CreatedFile,
        }
    }

    #[cfg(test)]
    pub(crate) fn removed_file(path: PathBuf) -> Self {
        Self {
            path,
            kind: RawWatchKind::RemovedFile,
        }
    }
}

#[derive(Debug, Default, Clone)]
struct WatchTargets {
    workspace_root_canonical: Option<PathBuf>,
    workspace_root_raw: Option<PathBuf>,
    /// Maps canonical path -> original path string passed by frontend.
    open_files: HashMap<PathBuf, PathBuf>,
    /// Sorted unique directories watched for standalone open files.
    standalone_parents: Vec<PathBuf>,
}

struct WatcherRuntime {
    _watcher: RecommendedWatcher,
    shutdown: Arc<AtomicBool>,
    condvar: Arc<Condvar>,
    join_handle: Option<JoinHandle<()>>,
    watched_root: Option<PathBuf>,
    watched_parents: Vec<PathBuf>,
}

impl WatcherRuntime {
    fn shutdown_and_join(mut self) {
        self.shutdown.store(true, Ordering::SeqCst);
        self.condvar.notify_all();
        if let Some(handle) = self.join_handle.take() {
            let _ = handle.join();
        }
    }
}

/// Normalizes paths via `std::fs::canonicalize`, falling back to canonicalizing
/// the nearest existing ancestor and re-attaching non-existent tail components.
/// This ensures macOS `/var` vs `/private/var` FSEvents paths always match.
pub fn normalize_watch_path(path: &Path) -> PathBuf {
    if let Ok(canonical) = std::fs::canonicalize(path) {
        return canonical;
    }

    let mut tail_components = Vec::new();
    let mut current = path.to_path_buf();
    while let Some(name) = current.file_name().map(|n| n.to_os_string()) {
        if !current.pop() {
            break;
        }
        tail_components.push(name);
        if let Ok(mut canonical_ancestor) = std::fs::canonicalize(&current) {
            for comp in tail_components.iter().rev() {
                canonical_ancestor.push(comp);
            }
            return canonical_ancestor;
        }
    }

    path.to_path_buf()
}

fn is_ignored_relative_path(relative: &Path) -> bool {
    for component in relative.components() {
        let Some(name) = component.as_os_str().to_str() else {
            continue;
        };
        if IGNORED_DIRS.contains(&name) {
            return true;
        }
        if name.starts_with(TEMP_FILE_PREFIX) {
            return true;
        }
        if name.starts_with('.') && !ALLOWED_HIDDEN_DIRS.contains(&name) {
            return true;
        }
    }
    false
}

fn classify_notify_event(event: &Event) -> Option<RawWatchKind> {
    match &event.kind {
        EventKind::Create(CreateKind::Folder) => Some(RawWatchKind::CreatedDir),
        EventKind::Create(_) => Some(RawWatchKind::CreatedFile),
        EventKind::Remove(RemoveKind::Folder) => Some(RawWatchKind::RemovedDir),
        EventKind::Remove(_) => Some(RawWatchKind::RemovedFile),
        EventKind::Modify(ModifyKind::Name(_)) => Some(RawWatchKind::RenamedOrUnknown),
        EventKind::Modify(ModifyKind::Data(_)) | EventKind::Modify(ModifyKind::Any) => {
            Some(RawWatchKind::Modified)
        }
        _ => None,
    }
}

/// Manages FSEvents / `notify` watching for the active workspace and standalone open files.
pub struct WorkspaceWatcher {
    app_handle: Option<tauri::AppHandle>,
    self_writes: Arc<Mutex<HashMap<PathBuf, Instant>>>,
    targets: Arc<Mutex<WatchTargets>>,
    runtime: Mutex<Option<WatcherRuntime>>,
    self_write_ttl: Duration,
    debounce_window: Duration,
}

impl WorkspaceWatcher {
    /// Creates a new watcher instance. Pass `None` in headless unit tests.
    pub fn new(app_handle: Option<tauri::AppHandle>) -> Self {
        Self {
            app_handle,
            self_writes: Arc::new(Mutex::new(HashMap::new())),
            targets: Arc::new(Mutex::new(WatchTargets::default())),
            runtime: Mutex::new(None),
            self_write_ttl: Duration::from_millis(SELF_WRITE_TTL_MS),
            debounce_window: Duration::from_millis(WATCHER_DEBOUNCE_MS),
        }
    }

    /// Marks `path` as written by OpenMD so matching FSEvents within TTL are ignored.
    pub fn mark_self_write(&self, path: &Path) {
        self.mark_self_write_at(path, Instant::now());
    }

    pub(crate) fn mark_self_write_at(&self, path: &Path, now: Instant) {
        let canonical = normalize_watch_path(path);
        let mut guard = self.self_writes.lock().unwrap_or_else(|e| e.into_inner());
        guard.insert(canonical, now);
    }

    /// Returns `true` if `path` is within the self-write suppression TTL window.
    pub fn is_suppressed_self_write(&self, path: &Path) -> bool {
        self.is_suppressed_self_write_at(path, Instant::now())
    }

    pub(crate) fn is_suppressed_self_write_at(&self, path: &Path, now: Instant) -> bool {
        let canonical = normalize_watch_path(path);
        let mut guard = self.self_writes.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(&marked_at) = guard.get(&canonical) {
            if now.saturating_duration_since(marked_at) < self.self_write_ttl {
                return true;
            }
            guard.remove(&canonical);
        }
        false
    }

    /// Updates the watched workspace root and standalone open file paths.
    pub fn set_targets(
        &self,
        workspace_root: Option<PathBuf>,
        open_files: Vec<PathBuf>,
    ) -> Result<(), String> {
        let clean_root = workspace_root.filter(|p| !p.as_os_str().is_empty());
        let root_canonical = clean_root.as_deref().map(normalize_watch_path);

        let mut open_map = HashMap::new();
        let mut standalone_parent_set = HashSet::new();

        for raw_file in open_files {
            if raw_file.as_os_str().is_empty() {
                continue;
            }
            let canonical_file = normalize_watch_path(&raw_file);
            let inside_root = root_canonical
                .as_ref()
                .is_some_and(|root| canonical_file.starts_with(root));
            if !inside_root && let Some(parent) = canonical_file.parent() && parent.exists() {
                standalone_parent_set.insert(parent.to_path_buf());
            }
            open_map.insert(canonical_file, raw_file);
        }

        let mut standalone_parents: Vec<PathBuf> = standalone_parent_set.into_iter().collect();
        standalone_parents.sort();

        let effective_root = root_canonical.as_ref().filter(|p| p.exists()).cloned();

        {
            let mut targets_guard = self.targets.lock().unwrap_or_else(|e| e.into_inner());
            targets_guard.workspace_root_canonical = root_canonical.clone();
            targets_guard.workspace_root_raw = clean_root;
            targets_guard.open_files = open_map;
            targets_guard.standalone_parents = standalone_parents.clone();
        }

        let mut runtime_guard = self.runtime.lock().unwrap_or_else(|e| e.into_inner());

        // Avoid restarting the OS watcher when the physical watch directories are unchanged.
        if let Some(existing) = runtime_guard.as_ref()
            && existing.watched_root == effective_root
            && existing.watched_parents == standalone_parents
        {
            return Ok(());
        }

        if let Some(old_runtime) = runtime_guard.take() {
            old_runtime.shutdown_and_join();
        }

        if effective_root.is_none() && standalone_parents.is_empty() {
            return Ok(());
        }

        let shutdown = Arc::new(AtomicBool::new(false));
        let condvar = Arc::new(Condvar::new());
        let pending = Arc::new(Mutex::new(Vec::<RawWatchEvent>::new()));

        let cb_shutdown = Arc::clone(&shutdown);
        let cb_condvar = Arc::clone(&condvar);
        let cb_pending = Arc::clone(&pending);

        let mut watcher = notify::recommended_watcher(move |res: Result<Event, notify::Error>| {
            if cb_shutdown.load(Ordering::Relaxed) {
                return;
            }
            let event = match res {
                Ok(ev) => ev,
                Err(err) => {
                    logging::log_warn(&format!("[watcher] notify error: {err}"));
                    return;
                }
            };
            let Some(kind) = classify_notify_event(&event) else {
                return;
            };
            if event.paths.is_empty() {
                return;
            }
            {
                let mut q = cb_pending.lock().unwrap_or_else(|e| e.into_inner());
                for path in event.paths {
                    q.push(RawWatchEvent { path, kind });
                }
            }
            cb_condvar.notify_one();
        })
        .map_err(|e| format!("Failed to initialize file watcher: {e}"))?;

        if let Some(ref root) = effective_root {
            watcher
                .watch(root, RecursiveMode::Recursive)
                .map_err(|e| format!("Failed to watch workspace {}: {e}", root.display()))?;
        }

        for parent in &standalone_parents {
            if let Err(err) = watcher.watch(parent, RecursiveMode::NonRecursive) {
                logging::log_warn(&format!(
                    "[watcher] Failed to watch parent directory {}: {err}",
                    parent.display()
                ));
            }
        }

        let thread_shutdown = Arc::clone(&shutdown);
        let thread_condvar = Arc::clone(&condvar);
        let thread_pending = Arc::clone(&pending);
        let thread_self_writes = Arc::clone(&self.self_writes);
        let thread_targets = Arc::clone(&self.targets);
        let app_handle = self.app_handle.clone();
        let ttl = self.self_write_ttl;
        let debounce = self.debounce_window;

        let join_handle = std::thread::Builder::new()
            .name("openmd-file-watcher".to_string())
            .spawn(move || {
                debounce_worker_loop(
                    app_handle,
                    thread_shutdown,
                    thread_condvar,
                    thread_pending,
                    thread_self_writes,
                    thread_targets,
                    ttl,
                    debounce,
                );
            })
            .map_err(|e| format!("Failed to spawn watcher debounce thread: {e}"))?;

        *runtime_guard = Some(WatcherRuntime {
            _watcher: watcher,
            shutdown,
            condvar,
            join_handle: Some(join_handle),
            watched_root: effective_root,
            watched_parents: standalone_parents,
        });

        Ok(())
    }

    #[cfg(test)]
    pub(crate) fn process_raw_events(
        &self,
        events: Vec<RawWatchEvent>,
    ) -> Option<ExternalChangeEvent> {
        let targets = self.targets.lock().unwrap_or_else(|e| e.into_inner()).clone();
        coalesce_raw_events(
            events,
            &self.self_writes,
            &targets,
            self.self_write_ttl,
            Instant::now(),
        )
    }
}

impl Drop for WorkspaceWatcher {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.runtime.lock()
            && let Some(runtime) = guard.take()
        {
            runtime.shutdown_and_join();
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn debounce_worker_loop(
    app_handle: Option<tauri::AppHandle>,
    shutdown: Arc<AtomicBool>,
    condvar: Arc<Condvar>,
    pending: Arc<Mutex<Vec<RawWatchEvent>>>,
    self_writes: Arc<Mutex<HashMap<PathBuf, Instant>>>,
    targets: Arc<Mutex<WatchTargets>>,
    ttl: Duration,
    debounce: Duration,
) {
    loop {
        let mut guard = pending.lock().unwrap_or_else(|e| e.into_inner());
        while guard.is_empty() && !shutdown.load(Ordering::SeqCst) {
            guard = condvar.wait(guard).unwrap_or_else(|e| e.into_inner());
        }
        if shutdown.load(Ordering::SeqCst) {
            return;
        }
        drop(guard);

        // Wait for the debounce window to coalesce bursts, waking early on shutdown.
        let mut wait_guard = pending.lock().unwrap_or_else(|e| e.into_inner());
        let (next_guard, _) = condvar
            .wait_timeout_while(wait_guard, debounce, |_| !shutdown.load(Ordering::SeqCst))
            .unwrap_or_else(|e| e.into_inner());
        wait_guard = next_guard;
        if shutdown.load(Ordering::SeqCst) {
            return;
        }
        let batch = std::mem::take(&mut *wait_guard);
        drop(wait_guard);

        if batch.is_empty() {
            continue;
        }

        let snapshot_targets = targets.lock().unwrap_or_else(|e| e.into_inner()).clone();
        if let Some(event) =
            coalesce_raw_events(batch, &self_writes, &snapshot_targets, ttl, Instant::now())
            && let Some(ref handle) = app_handle
            && let Err(err) = handle.emit(EXTERNAL_CHANGE_EVENT, &event)
        {
            logging::log_warn(&format!(
                "[watcher] Failed to emit {EXTERNAL_CHANGE_EVENT}: {err}"
            ));
        }
    }
}

fn resolve_display_path(canonical: &Path, targets: &WatchTargets) -> Option<(String, bool)> {
    if let Some(ref root_canon) = targets.workspace_root_canonical
        && let Ok(rel) = canonical.strip_prefix(root_canon)
    {
        if rel.as_os_str().is_empty() {
            return None;
        }
        let in_workspace = !is_ignored_relative_path(rel);
        if let Some(raw_open) = targets.open_files.get(canonical) {
            return Some((raw_open.to_string_lossy().to_string(), in_workspace));
        }
        if !in_workspace {
            return None;
        }
        let display = match &targets.workspace_root_raw {
            Some(raw_root) => raw_root.join(rel),
            None => canonical.to_path_buf(),
        };
        return Some((display.to_string_lossy().to_string(), true));
    }

    if let Some(raw_open) = targets.open_files.get(canonical) {
        return Some((raw_open.to_string_lossy().to_string(), false));
    }

    None
}

fn is_suppressed_with_map(
    self_writes: &Arc<Mutex<HashMap<PathBuf, Instant>>>,
    canonical: &Path,
    ttl: Duration,
    now: Instant,
) -> bool {
    let mut guard = self_writes.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(&marked_at) = guard.get(canonical) {
        if now.saturating_duration_since(marked_at) < ttl {
            return true;
        }
        guard.remove(canonical);
    }
    false
}

fn coalesce_raw_events(
    events: Vec<RawWatchEvent>,
    self_writes: &Arc<Mutex<HashMap<PathBuf, Instant>>>,
    targets: &WatchTargets,
    ttl: Duration,
    now: Instant,
) -> Option<ExternalChangeEvent> {
    let mut changed_map: HashMap<String, PathBuf> = HashMap::new();
    let mut removed_map: HashMap<String, PathBuf> = HashMap::new();
    let mut tree_dirty = false;

    for ev in events {
        let canonical = normalize_watch_path(&ev.path);
        let Some((display_path, in_workspace)) = resolve_display_path(&canonical, targets) else {
            continue;
        };

        if is_suppressed_with_map(self_writes, &canonical, ttl, now) {
            continue;
        }

        match ev.kind {
            RawWatchKind::Modified => {
                if !canonical.is_dir() {
                    changed_map.insert(display_path, canonical);
                }
            }
            RawWatchKind::CreatedFile => {
                if !canonical.is_dir() {
                    changed_map.insert(display_path, canonical);
                }
                if in_workspace {
                    tree_dirty = true;
                }
            }
            RawWatchKind::CreatedDir => {
                if in_workspace {
                    tree_dirty = true;
                }
            }
            RawWatchKind::RemovedFile | RawWatchKind::RemovedDir => {
                removed_map.insert(display_path, canonical);
                if in_workspace {
                    tree_dirty = true;
                }
            }
            RawWatchKind::RenamedOrUnknown => {
                if canonical.exists() {
                    if !canonical.is_dir() {
                        changed_map.insert(display_path, canonical);
                    }
                } else {
                    removed_map.insert(display_path, canonical);
                }
                if in_workspace {
                    tree_dirty = true;
                }
            }
        }
    }

    // Resolve paths that appeared as both removed and changed within the same batch
    // (common with atomic write-temp-and-rename tools on macOS).
    let overlap_keys: Vec<String> = changed_map
        .keys()
        .filter(|k| removed_map.contains_key(*k))
        .cloned()
        .collect();
    for key in overlap_keys {
        if let Some(canon) = changed_map.get(&key) {
            if canon.exists() {
                removed_map.remove(&key);
            } else {
                changed_map.remove(&key);
            }
        }
    }

    let mut changed_paths: Vec<String> = changed_map.into_keys().collect();
    let mut removed_paths: Vec<String> = removed_map.into_keys().collect();
    changed_paths.sort();
    removed_paths.sort();

    if changed_paths.is_empty() && removed_paths.is_empty() && !tree_dirty {
        return None;
    }

    Some(ExternalChangeEvent {
        changed_paths,
        removed_paths,
        tree_dirty,
    })
}

/// Updates the active workspace root and open file paths watched for external changes.
#[tauri::command]
pub fn watcher_set_targets(
    watcher: State<'_, WatcherState>,
    workspace_root: Option<String>,
    open_file_paths: Vec<String>,
) -> Result<bool, String> {
    let root = workspace_root
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from);
    let open_files = open_file_paths
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .collect();

    watcher.0.set_targets(root, open_files)?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn test_self_write_suppression_expires_after_ttl() {
        let watcher = WorkspaceWatcher::new(None);
        let dir = tempdir().unwrap();
        let file = dir.path().join("suppressed.md");
        std::fs::write(&file, "hello").unwrap();

        let t0 = Instant::now();
        watcher.mark_self_write_at(&file, t0);
        assert!(watcher.is_suppressed_self_write_at(&file, t0 + Duration::from_millis(100)));
        assert!(!watcher.is_suppressed_self_write_at(
            &file,
            t0 + Duration::from_millis(SELF_WRITE_TTL_MS + 1)
        ));
    }

    #[test]
    fn test_debounce_coalesces_events_and_skips_self_writes() {
        let dir = tempdir().unwrap();
        let root = normalize_watch_path(dir.path());
        let self_file = root.join("self.md");
        let ext_file = root.join("external.md");
        std::fs::write(&self_file, "self").unwrap();
        std::fs::write(&ext_file, "ext").unwrap();

        let watcher = WorkspaceWatcher::new(None);
        watcher.set_targets(Some(root.clone()), vec![]).unwrap();
        watcher.mark_self_write(&self_file);

        let batch = watcher.process_raw_events(vec![
            RawWatchEvent::modified(self_file.clone()),
            RawWatchEvent::modified(ext_file.clone()),
            RawWatchEvent::created_file(ext_file.clone()),
            RawWatchEvent::modified(ext_file.clone()),
        ]);

        let evt = batch.expect("expected coalesced ExternalChangeEvent");
        assert_eq!(evt.changed_paths, vec![ext_file.to_string_lossy().to_string()]);
        assert!(evt.removed_paths.is_empty());
        assert!(evt.tree_dirty);
    }

    #[test]
    fn test_diff_strings_computes_line_diff() {
        let diff = crate::history_store::compute_line_diff("a\nb", "a\nc");
        assert_eq!(diff.added_count, 1);
        assert_eq!(diff.removed_count, 1);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn test_canonical_var_private_var_suppression() {
        let watcher = WorkspaceWatcher::new(None);
        let dir = tempdir().unwrap();
        let file = dir.path().join("var_test.md");
        std::fs::write(&file, "content").unwrap();

        let canonical = std::fs::canonicalize(&file).unwrap();
        let var_form = if let Ok(rel) = canonical.strip_prefix("/private/var") {
            PathBuf::from("/var").join(rel)
        } else {
            file.clone()
        };

        watcher.mark_self_write(&var_form);
        assert!(watcher.is_suppressed_self_write(&canonical));
        assert!(watcher.is_suppressed_self_write(&var_form));
    }

    #[test]
    fn test_atomic_replace_and_standalone_open_file_filtering() {
        let workspace_dir = tempdir().unwrap();
        let standalone_dir = tempdir().unwrap();
        let root = normalize_watch_path(workspace_dir.path());
        let open_standalone = normalize_watch_path(&standalone_dir.path().join("open.md"));
        let sibling_standalone = normalize_watch_path(&standalone_dir.path().join("other.md"));
        let atomic_target = root.join("atomic.md");
        let ignored_git = root.join(".git").join("HEAD");

        std::fs::write(&open_standalone, "open").unwrap();
        std::fs::write(&sibling_standalone, "other").unwrap();
        std::fs::write(&atomic_target, "updated").unwrap();

        let watcher = WorkspaceWatcher::new(None);
        watcher
            .set_targets(Some(root.clone()), vec![open_standalone.clone()])
            .unwrap();

        let evt = watcher
            .process_raw_events(vec![
                RawWatchEvent::removed_file(atomic_target.clone()),
                RawWatchEvent::created_file(atomic_target.clone()),
                RawWatchEvent::modified(sibling_standalone),
                RawWatchEvent::modified(open_standalone.clone()),
                RawWatchEvent::modified(ignored_git),
            ])
            .expect("expected external event");

        let mut expected = vec![
            atomic_target.to_string_lossy().to_string(),
            open_standalone.to_string_lossy().to_string(),
        ];
        expected.sort();
        assert_eq!(evt.changed_paths, expected);
        assert!(evt.removed_paths.is_empty());
        assert!(evt.tree_dirty);

        let missing = root.join("deleted.md");
        let rm_evt = watcher
            .process_raw_events(vec![RawWatchEvent::removed_file(missing.clone())])
            .expect("expected removal event");
        assert_eq!(rm_evt.removed_paths, vec![missing.to_string_lossy().to_string()]);
        assert!(rm_evt.tree_dirty);
    }

    #[test]
    fn test_explicitly_opened_file_in_ignored_dot_dir() {
        let workspace_dir = tempdir().unwrap();
        let root = normalize_watch_path(workspace_dir.path());
        let github_dir = root.join(".github");
        std::fs::create_dir_all(&github_dir).unwrap();

        let open_readme = github_dir.join("README.md");
        let closed_other = github_dir.join("OTHER.md");
        std::fs::write(&open_readme, "# Open").unwrap();
        std::fs::write(&closed_other, "# Closed").unwrap();

        let watcher = WorkspaceWatcher::new(None);
        watcher
            .set_targets(Some(root.clone()), vec![open_readme.clone()])
            .unwrap();

        let evt = watcher
            .process_raw_events(vec![
                RawWatchEvent::modified(open_readme.clone()),
                RawWatchEvent::modified(closed_other),
            ])
            .expect("expected external event for explicitly opened dot-dir file");

        assert_eq!(evt.changed_paths, vec![open_readme.to_string_lossy().to_string()]);
        assert!(evt.removed_paths.is_empty());
        assert!(!evt.tree_dirty);
    }
}
