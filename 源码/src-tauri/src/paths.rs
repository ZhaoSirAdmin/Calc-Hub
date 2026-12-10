use crate::error::{AppError, AppResult};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use tauri::Manager;

pub const DATA_SUBDIRS: [&str; 8] = [
    "settings", "db", "backup", "export", "asset", "log", "resource", "bin",
];

/// 数据根在进程生命周期内不会变；缓存一份，避免每次命令（尤其草稿每秒写盘）都重复
/// 建 8 个目录 + 跑一遍旧布局迁移
static DATA_ROOT: OnceLock<PathBuf> = OnceLock::new();

/// 便携标记：<exe目录>/data/.portable
pub fn is_portable(exe_dir: &Path) -> bool {
    exe_dir.join("data").join(".portable").is_file()
}

/// 老便携包只有 data 目录、没有 .portable；靠里面的旧文件识别，识别到就补标记
fn looks_like_legacy_portable(exe_dir: &Path) -> bool {
    let data = exe_dir.join("data");
    data.is_dir()
        && (data.join("settings.json").is_file()
            || data.join("formulas.json").is_file()
            || data.join("说明.txt").is_file()
            || data.join("导出").is_dir())
}

/// 开发期覆盖：启动开发.bat 把 SMARTCALC_DATA_DIR 指到便携版的 data
fn dev_data_override() -> Option<PathBuf> {
    if !cfg!(debug_assertions) {
        return None;
    }
    let dir = std::env::var_os("SMARTCALC_DATA_DIR")?;
    let path = PathBuf::from(dir);
    if path.as_os_str().is_empty() {
        None
    } else {
        Some(path)
    }
}

/// 全项目唯一的数据根判定：安装版走 app_data_dir，便携版走 <exe目录>/data
pub fn data_root(app: &tauri::AppHandle) -> AppResult<PathBuf> {
    if let Some(root) = DATA_ROOT.get() {
        return Ok(root.clone());
    }
    let root = resolve_data_root(app)?;
    let _ = DATA_ROOT.set(root.clone());
    Ok(root)
}

fn resolve_data_root(app: &tauri::AppHandle) -> AppResult<PathBuf> {
    if let Some(root) = dev_data_override() {
        for sub in DATA_SUBDIRS {
            fs::create_dir_all(root.join(sub))?;
        }
        migrate_legacy(&root);
        return Ok(root);
    }

    let exe_dir = std::env::current_exe()
        .map_err(AppError::Io)?
        .parent()
        .ok_or_else(|| AppError::Other("取不到 exe 目录".into()))?
        .to_path_buf();

    let root = if is_portable(&exe_dir) {
        exe_dir.join("data")
    } else if looks_like_legacy_portable(&exe_dir) {
        let data = exe_dir.join("data");
        // 升级不能把老用户的数据写回 %APPDATA%：补上阳性标记
        if let Err(e) = fs::write(data.join(".portable"), "portable legacy\n") {
            eprintln!("写便携标记失败：{e}");
        }
        data
    } else {
        app.path()
            .app_data_dir()
            .map_err(|e| AppError::Other(e.to_string()))?
    };

    for sub in DATA_SUBDIRS {
        fs::create_dir_all(root.join(sub))?;
    }
    migrate_legacy(&root);
    Ok(root)
}

/// 旧布局（settings.json 在根、导出目录叫「导出」）迁到新布局；同盘 rename，失败则保留旧文件
fn migrate_legacy(root: &Path) {
    let settings_dir = root.join("settings");
    for name in ["settings.json", "formulas.json"] {
        let src = root.join(name);
        if src.is_file() {
            let dst = settings_dir.join(name);
            if !dst.exists() && fs::rename(&src, &dst).is_err() {
                let _ = fs::copy(&src, &dst);
            }
        }
    }

    let old_export = root.join("导出");
    let new_export = root.join("export");
    if old_export.is_dir() {
        if !new_export.exists() {
            let _ = fs::rename(&old_export, &new_export);
        } else if let Ok(entries) = fs::read_dir(&old_export) {
            // 新版启动前已建好 export 空目录：把旧导出逐个并进去
            for entry in entries.filter_map(|e| e.ok()) {
                let dst = new_export.join(entry.file_name());
                if !dst.exists() {
                    let _ = fs::rename(entry.path(), dst);
                }
            }
            let _ = fs::remove_dir(&old_export);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{is_portable, looks_like_legacy_portable, migrate_legacy};
    use std::fs;

    #[test]
    fn portable_needs_marker_file() {
        let base = std::env::temp_dir().join("smartcalc_test_portable");
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(base.join("data")).unwrap();
        assert!(!is_portable(&base));
        fs::write(base.join("data/.portable"), "portable\n").unwrap();
        assert!(is_portable(&base));
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn legacy_data_dir_is_recognized_by_old_files() {
        let base = std::env::temp_dir().join("smartcalc_test_legacy");
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(base.join("data")).unwrap();
        assert!(!looks_like_legacy_portable(&base));
        fs::write(base.join("data/settings.json"), "{}").unwrap();
        assert!(looks_like_legacy_portable(&base));
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn legacy_portable_with_only_readme_is_recognized() {
        let base = std::env::temp_dir().join("smartcalc_test_readme");
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(base.join("data")).unwrap();
        fs::write(base.join("data/说明.txt"), "old").unwrap();
        assert!(looks_like_legacy_portable(&base));
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn dev_data_override_reads_env() {
        std::env::set_var("SMARTCALC_DATA_DIR", "C:/tmp/smartcalc-dev-data");
        assert_eq!(
            super::dev_data_override(),
            Some(std::path::PathBuf::from("C:/tmp/smartcalc-dev-data"))
        );
        std::env::remove_var("SMARTCALC_DATA_DIR");
        assert_eq!(super::dev_data_override(), None);
    }

    #[test]
    fn legacy_layout_moves_settings_and_merges_export() {
        let root = std::env::temp_dir().join("smartcalc_test_migrate");
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("settings")).unwrap();
        fs::create_dir_all(root.join("export")).unwrap();
        fs::create_dir_all(root.join("导出")).unwrap();
        fs::write(root.join("settings.json"), r#"{"a":1}"#).unwrap();
        fs::write(root.join("导出/旧文件.txt"), b"x").unwrap();
        migrate_legacy(&root);
        assert!(root.join("settings/settings.json").is_file());
        assert!(root.join("export/旧文件.txt").is_file());
        assert!(!root.join("导出").exists());
        let _ = fs::remove_dir_all(&root);
    }
}
