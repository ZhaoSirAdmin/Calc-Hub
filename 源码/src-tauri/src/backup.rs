use crate::error::{AppError, AppResult};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

fn settings_file(root: &Path) -> PathBuf {
    root.join("settings").join("settings.json")
}

fn draft_file(root: &Path) -> PathBuf {
    root.join("settings").join("draft.json")
}

fn backup_dir(root: &Path) -> PathBuf {
    root.join("backup")
}

/// 备份旁边那份草稿：manual-2026-12-08-1730.json → manual-2026-12-08-1730.draft.json
fn draft_sidecar(path: &Path) -> PathBuf {
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("backup")
        .to_string();
    path.with_file_name(format!("{stem}.draft.json"))
}

/// 把 settings.json（有草稿就连草稿一起）复制进备份目录
fn snapshot(root: &Path, dst: &Path) -> AppResult<()> {
    fs::copy(settings_file(root), dst)?;
    let draft = draft_file(root);
    let side = draft_sidecar(dst);
    if draft.is_file() {
        fs::copy(&draft, &side)?;
    } else {
        let _ = fs::remove_file(&side);
    }
    Ok(())
}

/// 每次启动自动备份一份；同一天只留一份，保留最近 7 天
pub fn auto_backup(root: &Path) -> AppResult<()> {
    let src = settings_file(root);
    if !src.is_file() {
        return Ok(());
    }
    let dir = backup_dir(root);
    fs::create_dir_all(&dir)?;
    let day = chrono::Local::now().format("%Y-%m-%d").to_string();
    let dst = dir.join(format!("auto-{day}.json"));
    if !dst.exists() {
        snapshot(root, &dst)?;
    }
    prune(&dir, "auto-", 7)?;
    Ok(())
}

/// 用户点「立即备份」：manual-YYYY-MM-DD-HHmm.json，保留最近 3 份
pub fn manual_backup(root: &Path) -> AppResult<PathBuf> {
    let src = settings_file(root);
    if !src.is_file() {
        return Err(AppError::NotFound("settings/settings.json".into()));
    }
    let dir = backup_dir(root);
    fs::create_dir_all(&dir)?;
    let stamp = chrono::Local::now().format("%Y-%m-%d-%H%M").to_string();
    let mut dst = dir.join(format!("manual-{stamp}.json"));
    let mut i = 2;
    while dst.exists() {
        dst = dir.join(format!("manual-{stamp}-{i}.json"));
        i += 1;
    }
    snapshot(root, &dst)?;
    prune(&dir, "manual-", 3)?;
    Ok(dst)
}

fn prune(dir: &Path, prefix: &str, keep: usize) -> AppResult<()> {
    let mut items: Vec<_> = fs::read_dir(dir)?
        .filter_map(|e| e.ok())
        .filter(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            name.starts_with(prefix) && name.ends_with(".json") && !name.ends_with(".draft.json")
        })
        .collect();
    items.sort_by_key(|e| e.file_name());
    let remove = items.len().saturating_sub(keep);
    for entry in items.into_iter().take(remove) {
        let path = entry.path();
        let side = draft_sidecar(&path);
        let _ = fs::remove_file(&side);
        fs::remove_file(&path)?;
    }
    Ok(())
}

/* ---------- 备份管理：列表 / 恢复 / 删除 ---------- */

#[derive(Serialize)]
pub struct BackupInfo {
    /// 文件名（恢复、删除时原样传回来）
    pub name: String,
    /// auto / manual / other
    pub kind: String,
    /// 文件名里的时间部分，前端负责排成「12-08 17:30」
    pub label: String,
    pub size: u64,
    /// 修改时间（毫秒时间戳），排序用
    pub modified: i64,
    /// 有没有一起备份的草稿
    pub has_draft: bool,
}

pub fn list(root: &Path) -> AppResult<Vec<BackupInfo>> {
    let dir = backup_dir(root);
    let mut out = Vec::new();
    if !dir.is_dir() {
        return Ok(out);
    }
    for entry in fs::read_dir(&dir)?.filter_map(|e| e.ok()) {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.ends_with(".json") || name.ends_with(".draft.json") {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        let stem = name.trim_end_matches(".json").to_string();
        let (kind, label) = if let Some(rest) = stem.strip_prefix("auto-") {
            ("auto", rest.to_string())
        } else if let Some(rest) = stem.strip_prefix("manual-") {
            ("manual", rest.to_string())
        } else {
            ("other", stem.clone())
        };
        let modified = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        out.push(BackupInfo {
            name,
            kind: kind.to_string(),
            label: label.to_string(),
            size: meta.len(),
            modified,
            has_draft: draft_sidecar(&path).is_file(),
        });
    }
    // 新的在前
    out.sort_by(|a, b| b.modified.cmp(&a.modified));
    Ok(out)
}

/// 备份目录里的合法文件名：不许带路径、必须是 .json、必须存在
fn backup_path(root: &Path, name: &str) -> AppResult<PathBuf> {
    let bad = name.is_empty()
        || name.contains('/')
        || name.contains('\\')
        || name.contains("..")
        || !name.ends_with(".json")
        || name.ends_with(".draft.json");
    if bad {
        return Err(AppError::Other("备份文件名不合法".into()));
    }
    let path = backup_dir(root).join(name);
    if !path.is_file() {
        return Err(AppError::NotFound(format!("backup/{name}")));
    }
    Ok(path)
}

/// 恢复一份备份；恢复前先把当前状态另存一份，恢复错了还能再回来。
/// 返回恢复前那份备份的路径（可能为空）。
pub fn restore(root: &Path, name: &str) -> AppResult<PathBuf> {
    let src = backup_path(root, name)?;
    let side = draft_sidecar(&src);
    // 先把要恢复的内容读进内存：紧接着的 manual_backup 会 prune 旧备份，
    // 如果要恢复的正是最老那份，它会被删掉 —— 先读后存才不会「恢复失败 + 备份也没了」
    let settings = fs::read(&src)?;
    let draft = if side.is_file() {
        Some(fs::read(&side)?)
    } else {
        None
    };
    let safety = manual_backup(root).unwrap_or_default();
    write_bytes(&settings_file(root), &settings)?;
    if let Some(bytes) = draft {
        write_bytes(&draft_file(root), &bytes)?;
    }
    Ok(safety)
}

/// 先写临时文件再改名：和命令层一样，中途失败不会留下半个 JSON
fn write_bytes(path: &Path, bytes: &[u8]) -> AppResult<()> {
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("restore.json");
    let tmp = path.with_file_name(format!("{name}.tmp"));
    if let Err(e) = fs::write(&tmp, bytes) {
        let _ = fs::remove_file(&tmp);
        return Err(AppError::Io(e));
    }
    if let Err(e) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(AppError::Io(e));
    }
    Ok(())
}

pub fn remove(root: &Path, name: &str) -> AppResult<()> {
    let path = backup_path(root, name)?;
    let side = draft_sidecar(&path);
    if side.is_file() {
        fs::remove_file(&side)?;
    }
    fs::remove_file(&path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{auto_backup, list, manual_backup, remove, restore, settings_file};
    use std::fs;

    fn seed(root: &std::path::Path) {
        let _ = fs::remove_dir_all(root);
        fs::create_dir_all(root.join("settings")).unwrap();
        fs::write(root.join("settings/settings.json"), r#"{"v":1}"#).unwrap();
        fs::write(root.join("settings/draft.json"), r#"{"d":1}"#).unwrap();
    }

    #[test]
    fn auto_and_manual_backup_copy_settings() {
        let root = std::env::temp_dir().join("smartcalc_test_backup");
        seed(&root);

        auto_backup(&root).unwrap();
        let autos: Vec<_> = fs::read_dir(root.join("backup"))
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| {
                let n = e.file_name().to_string_lossy().to_string();
                n.starts_with("auto-") && !n.ends_with(".draft.json")
            })
            .collect();
        assert_eq!(autos.len(), 1);

        let manual = manual_backup(&root).unwrap();
        assert!(manual.is_file());
        assert!(manual.file_name().unwrap().to_string_lossy().starts_with("manual-"));
        // 草稿一起备份；草稿本身不能被当成一份备份列出来
        assert!(super::draft_sidecar(&manual).is_file());
        assert!(!list(&root)
            .unwrap()
            .iter()
            .any(|b| b.name.ends_with(".draft.json")));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn restore_puts_settings_and_draft_back() {
        let root = std::env::temp_dir().join("smartcalc_test_backup_restore");
        seed(&root);
        let first = manual_backup(&root).unwrap();

        // 之后又改了设置和草稿
        fs::write(settings_file(&root), r#"{"v":2}"#).unwrap();
        fs::write(root.join("settings/draft.json"), r#"{"d":2}"#).unwrap();

        let name = first.file_name().unwrap().to_string_lossy().to_string();
        restore(&root, &name).unwrap();
        assert_eq!(fs::read_to_string(settings_file(&root)).unwrap(), r#"{"v":1}"#);
        assert_eq!(
            fs::read_to_string(root.join("settings/draft.json")).unwrap(),
            r#"{"d":1}"#
        );
        // 恢复前自动存了一份当前状态（{"v":2}），出事还能回去
        let all = list(&root).unwrap();
        assert!(all.len() >= 2, "恢复前应该多出一份手动备份");
        let _ = fs::remove_dir_all(&root);
    }

    /// 恢复最老的那份时，恢复前自动存的那份会把最老的挤掉（prune 只留 3 份）——
    /// 内容要先读进内存再存，否则会「恢复失败，备份还被删了」
    #[test]
    fn restore_oldest_still_works_when_prune_drops_it() {
        let root = std::env::temp_dir().join("smartcalc_test_backup_prune");
        seed(&root);
        let dir = root.join("backup");
        fs::create_dir_all(&dir).unwrap();
        for (name, body) in [
            ("manual-2026-01-01-0001.json", r#"{"v":1}"#),
            ("manual-2026-01-02-0002.json", r#"{"v":2}"#),
            ("manual-2026-01-03-0003.json", r#"{"v":3}"#),
        ] {
            fs::write(dir.join(name), body).unwrap();
        }

        // 最老那份正好是「再多一份就会被 prune 掉」的位置
        restore(&root, "manual-2026-01-01-0001.json").unwrap();
        assert_eq!(fs::read_to_string(settings_file(&root)).unwrap(), r#"{"v":1}"#);
        // 恢复前的当前状态仍然另存了一份可回退
        assert!(list(&root).unwrap().len() >= 3);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn remove_deletes_pair_and_rejects_bad_names() {        let root = std::env::temp_dir().join("smartcalc_test_backup_remove");
        seed(&root);
        let path = manual_backup(&root).unwrap();
        let name = path.file_name().unwrap().to_string_lossy().to_string();

        remove(&root, &name).unwrap();
        assert!(!path.exists());
        assert!(!super::draft_sidecar(&path).exists());

        assert!(remove(&root, "../settings/settings.json").is_err());
        assert!(remove(&root, "nope.json").is_err());
        let _ = fs::remove_dir_all(&root);
    }
}
