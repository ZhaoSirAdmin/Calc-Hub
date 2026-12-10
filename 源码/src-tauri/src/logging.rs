use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

static LOG_DIR: OnceLock<PathBuf> = OnceLock::new();

pub fn init(root: &Path) {
    let dir = root.join("log");
    let _ = std::fs::create_dir_all(&dir);
    let _ = LOG_DIR.set(dir);
    prune(root, 14);
}

fn append(dir: &Path, level: &str, msg: &str) {
    let _ = std::fs::create_dir_all(dir);
    let day = chrono::Local::now().format("%Y-%m-%d").to_string();
    let path = dir.join(format!("app-{day}.log"));
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let ts = chrono::Local::now().format("%Y-%m-%d %H:%M:%S");
        let _ = writeln!(f, "[{ts}] [{level}] {msg}");
    }
}

pub fn log_line(root: &Path, level: &str, msg: &str) {
    append(&root.join("log"), level, msg);
}

pub fn log_line_global(level: &str, msg: &str) {
    if let Some(dir) = LOG_DIR.get() {
        append(dir, level, msg);
    } else {
        eprintln!("[{level}] {msg}");
    }
}

/// 数据目录都建不出来时的兜底日志（例如把便携版放进了 Program Files）
pub fn log_to_temp(level: &str, msg: &str) {
    let path = std::env::temp_dir().join("智能计算器-启动失败.log");
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let ts = chrono::Local::now().format("%Y-%m-%d %H:%M:%S");
        let _ = writeln!(f, "[{ts}] [{level}] {msg}");
    }
}

fn prune(root: &Path, keep_days: i64) {
    let dir = root.join("log");
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return;
    };
    let today = chrono::Local::now().date_naive();
    let Some(cutoff) = today.checked_sub_signed(chrono::Duration::days(keep_days)) else {
        return;
    };
    for entry in entries.filter_map(|e| e.ok()) {
        let name = entry.file_name().to_string_lossy().to_string();
        let Some(day) = name.strip_prefix("app-").and_then(|s| s.strip_suffix(".log")) else {
            continue;
        };
        if let Ok(date) = chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d") {
            if date < cutoff {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
}
