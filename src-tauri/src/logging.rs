use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

pub const MAX_LOG_BYTES: u64 = 2 * 1024 * 1024;
const LOG_FILE_NAME: &str = "openmd.log";

static LOGGER: OnceLock<Mutex<RotatingLogger>> = OnceLock::new();

pub struct RotatingLogger {
    log_path: PathBuf,
    max_bytes: u64,
}

impl RotatingLogger {
    pub fn new(log_path: PathBuf, max_bytes: u64) -> Self {
        Self {
            log_path,
            max_bytes,
        }
    }

    pub fn log_path(&self) -> &Path {
        &self.log_path
    }

    pub fn write_line(&self, level: &str, msg: &str) {
        let line = format!("[{}] [{}] {}\n", format_timestamp_utc(), level, msg);
        if let Err(err) = self.append_with_rotation(line.as_bytes()) {
            eprint!("{line}");
            eprintln!("[logging] Failed to write log file {}: {err}", self.log_path.display());
        }
    }

    fn append_with_rotation(&self, bytes: &[u8]) -> std::io::Result<()> {
        if let Some(parent) = self.log_path.parent()
            && !parent.as_os_str().is_empty()
        {
            fs::create_dir_all(parent)?;
        }

        let current_len = fs::metadata(&self.log_path).map(|m| m.len()).unwrap_or(0);
        if current_len > 0 && current_len.saturating_add(bytes.len() as u64) > self.max_bytes {
            let backup_path = backup_path_for(&self.log_path);
            if let Err(err) = fs::rename(&self.log_path, &backup_path) {
                let _ = fs::remove_file(&backup_path);
                if fs::rename(&self.log_path, &backup_path).is_err() {
                    return Err(err);
                }
            }
        }

        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.log_path)?;
        file.write_all(bytes)?;
        file.flush()?;
        Ok(())
    }
}

fn backup_path_for(log_path: &Path) -> PathBuf {
    let mut backup = log_path.as_os_str().to_os_string();
    backup.push(".1");
    PathBuf::from(backup)
}

fn format_timestamp_utc() -> String {
    let duration = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    let total_secs = duration.as_secs() as i64;
    let millis = duration.subsec_millis();
    let days = total_secs.div_euclid(86_400);
    let secs_of_day = total_secs.rem_euclid(86_400);
    let hour = secs_of_day / 3_600;
    let minute = (secs_of_day % 3_600) / 60;
    let second = secs_of_day % 60;

    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + i64::from(m <= 2);

    format!("{year:04}-{m:02}-{d:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z")
}

/// Initializes the global rotating file logger under `log_dir/openmd.log`.
/// Returns `Some(log_path)` on success, or `None` if the directory/file cannot be opened.
pub fn init_logger(log_dir: PathBuf) -> Option<PathBuf> {
    if let Some(existing) = LOGGER.get() {
        let guard = existing.lock().unwrap_or_else(|e| e.into_inner());
        return Some(guard.log_path().to_path_buf());
    }

    if let Err(err) = fs::create_dir_all(&log_dir) {
        eprintln!(
            "[logging] Failed to create log directory {}: {err}",
            log_dir.display()
        );
        return None;
    }

    let log_path = log_dir.join(LOG_FILE_NAME);
    if let Err(err) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)
    {
        eprintln!(
            "[logging] Failed to open log file {}: {err}",
            log_path.display()
        );
        return None;
    }

    let logger = RotatingLogger::new(log_path.clone(), MAX_LOG_BYTES);
    match LOGGER.set(Mutex::new(logger)) {
        Ok(()) => Some(log_path),
        Err(_) => LOGGER.get().map(|existing| {
            let guard = existing.lock().unwrap_or_else(|e| e.into_inner());
            guard.log_path().to_path_buf()
        }),
    }
}

fn write_global(level: &str, msg: &str) {
    if let Some(logger) = LOGGER.get() {
        let guard = logger.lock().unwrap_or_else(|e| e.into_inner());
        guard.write_line(level, msg);
    } else {
        eprintln!("[{}] [{}] {}", format_timestamp_utc(), level, msg);
    }
}

pub fn log_info(msg: &str) {
    write_global("INFO", msg);
}

pub fn log_warn(msg: &str) {
    write_global("WARN", msg);
}

pub fn log_error(msg: &str) {
    write_global("ERROR", msg);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::tempdir;

    #[test]
    fn test_rotating_logger_rolls_over_at_limit() {
        let dir = tempdir().unwrap();
        let log_path = dir.path().join("openmd.log");
        let backup_path = dir.path().join("openmd.log.1");
        let logger = RotatingLogger::new(log_path.clone(), 120);

        logger.write_line("INFO", "first entry that takes some space in log");
        logger.write_line("WARN", "second entry that pushes over the byte limit");
        logger.write_line("ERROR", "newest entry after rollover");

        assert!(log_path.exists(), "openmd.log must exist after writes");
        assert!(
            backup_path.exists(),
            "openmd.log.1 backup must exist after rollover"
        );

        let current = fs::read_to_string(&log_path).unwrap();
        let backup = fs::read_to_string(&backup_path).unwrap();

        assert!(
            current.contains("newest entry after rollover"),
            "newest entry must stay in openmd.log, got: {current}"
        );
        assert!(
            current.len() <= 120,
            "openmd.log should stay within max_bytes after rollover, got {} bytes",
            current.len()
        );
        assert!(
            backup.contains("first entry") || backup.contains("second entry"),
            "older entries must rotate into openmd.log.1, got: {backup}"
        );
    }
}
