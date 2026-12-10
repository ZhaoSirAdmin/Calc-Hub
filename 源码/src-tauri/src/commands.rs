use crate::backup;
use crate::error::{guard, AppError, AppResult};
use crate::logging;
use crate::paths;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;

const DRAFT_KEYS: [&str; 8] = [
    "tax",
    "security",
    "cost",
    "income_tax",
    "score",
    "sheet",
    "general",
    "__templates__",
];

/// 主窗口与独立模块窗口共享的当前计算数据（只在内存里，不落盘）
#[derive(Default)]
pub struct DraftStore {
    data: Mutex<HashMap<String, Value>>,
}

fn validate_draft_key(key: &str) -> AppResult<()> {
    if DRAFT_KEYS.contains(&key) {
        Ok(())
    } else {
        Err(AppError::BadData(format!("未知模块：{key}")))
    }
}

#[tauri::command]
pub fn get_draft_state(store: State<'_, DraftStore>, key: String) -> AppResult<Option<Value>> {
    validate_draft_key(&key)?;
    let data = store
        .data
        .lock()
        .map_err(|_| AppError::Other("读取同步数据失败".into()))?;
    Ok(data.get(&key).cloned())
}

#[tauri::command]
pub fn set_draft_state(
    app: AppHandle,
    store: State<'_, DraftStore>,
    key: String,
    data: Value,
    source: String,
) -> AppResult<()> {
    guard("set_draft_state", || {
        validate_draft_key(&key)?;
        if !data.is_object() {
            return Err(AppError::BadData("同步数据格式不对".into()));
        }
        store
            .data
            .lock()
            .map_err(|_| AppError::Other("保存同步数据失败".into()))?
            .insert(key.clone(), data.clone());
        // 只广播 key，不把金额写日志
        if let Err(e) = app.emit(
            "draft-state",
            json!({ "key": key, "data": data, "source": source }),
        ) {
            logging::log_line_global("error", &format!("广播同步数据失败：{e}"));
        }
        Ok(())
    })
}

fn settings_path(root: &Path) -> PathBuf {
    root.join("settings").join("settings.json")
}

fn window_state_path(root: &Path) -> PathBuf {
    root.join("settings").join("window.json")
}

/// 各页当前输入的草稿：重启后接着用（settings.json 只存设置项和模板）
fn draft_path(root: &Path) -> PathBuf {
    root.join("settings").join("draft.json")
}

/// 先写临时文件再改名；rename 是原子的，不会留下半个 JSON
fn write_atomic(path: &Path, bytes: &[u8]) -> AppResult<()> {
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| AppError::BadData("文件名无效".into()))?;
    let tmp = path.with_file_name(format!("{name}.tmp"));
    {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
    }
    if let Err(e) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(AppError::Io(e));
    }
    Ok(())
}

fn read_json_file(path: &Path, label: &str) -> AppResult<Option<Value>> {
    let text = match fs::read_to_string(path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(AppError::Io(e)),
    };
    match serde_json::from_str::<Value>(&text) {
        Ok(value) => Ok(Some(value)),
        Err(e) => {
            // 坏文件不直接覆盖：改名留档，用户还能从备份里捞回来
            let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S").to_string();
            let file_name = path.file_name().unwrap_or_default().to_string_lossy();
            let bad = path.with_file_name(format!("{file_name}.bad-{stamp}"));
            let _ = fs::rename(path, bad);
            Err(AppError::BadData(format!("{label} 解析失败：{e}")))
        }
    }
}

#[tauri::command]
pub fn load_settings(app: AppHandle) -> AppResult<Value> {
    guard("load_settings", || {
        let root = paths::data_root(&app)?;
        let mut value = match read_json_file(&settings_path(&root), "settings.json") {
            Ok(Some(v)) => v,
            Ok(None) => Value::Object(Default::default()),
            Err(e) => {
                logging::log_line(&root, "error", &e.to_string());
                return Err(e);
            }
        };
        if !value.is_object() {
            value = Value::Object(Default::default());
        }
        if let Some(obj) = value.as_object_mut() {
            obj.entry("schema_version").or_insert(json!(1));
        }
        Ok(value)
    })
}

#[tauri::command]
pub fn save_settings(app: AppHandle, value: Value) -> AppResult<()> {
    guard("save_settings", || {
        let root = paths::data_root(&app)?;
        if !value.is_object() {
            return Err(AppError::BadData("设置内容必须是对象".into()));
        }
        let mut value = value;
        if let Some(obj) = value.as_object_mut() {
            obj.insert("schema_version".into(), json!(1));
        }
        let text =
            serde_json::to_string_pretty(&value).map_err(|e| AppError::BadData(e.to_string()))?;
        let path = settings_path(&root);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        if let Err(e) = write_atomic(&path, text.as_bytes()) {
            logging::log_line(&root, "error", &format!("保存 settings.json 失败：{e}"));
            return Err(e);
        }
        Ok(())
    })
}

#[tauri::command]
pub fn load_window_state(app: AppHandle) -> AppResult<Value> {
    guard("load_window_state", || {
        let root = paths::data_root(&app)?;
        match read_json_file(&window_state_path(&root), "window.json") {
            Ok(Some(value)) if value.is_object() => Ok(value),
            Ok(_) => Ok(Value::Null),
            Err(e) => {
                logging::log_line(&root, "error", &format!("读取 window.json 失败：{e}"));
                Ok(Value::Null)
            }
        }
    })
}

#[tauri::command]
pub fn save_window_state(app: AppHandle, value: Value) -> AppResult<()> {
    guard("save_window_state", || {
        let root = paths::data_root(&app)?;
        if !value.is_object() {
            return Err(AppError::BadData("窗口状态必须是对象".into()));
        }
        let text =
            serde_json::to_string_pretty(&value).map_err(|e| AppError::BadData(e.to_string()))?;
        let path = window_state_path(&root);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        if let Err(e) = write_atomic(&path, text.as_bytes()) {
            logging::log_line(&root, "error", &format!("保存 window.json 失败：{e}"));
            return Err(e);
        }
        Ok(())
    })
}

/// 读取上次退出时各页的输入草稿。
/// 文件不存在或读坏了都返回空对象：草稿只是「省一次重填」，不该拦住启动；
/// 坏文件已被 read_json_file 改名留档，不会把用户数据直接冲掉。
#[tauri::command]
pub fn load_draft(app: AppHandle) -> AppResult<Value> {
    guard("load_draft", || {
        let root = paths::data_root(&app)?;
        let value = load_draft_from(&root)?;
        Ok(value)
    })
}

/// 各页当前输入实时落盘；只关心能不能写进去，写失败不打扰计算
#[tauri::command]
pub fn save_draft(app: AppHandle, value: Value) -> AppResult<()> {
    guard("save_draft", || {
        let root = paths::data_root(&app)?;
        match save_draft_to(&root, value) {
            Ok(()) => Ok(()),
            Err(e) => {
                // 只记「写失败」，不把金额写进日志
                logging::log_line(&root, "error", &format!("保存 draft.json 失败：{e}"));
                Err(e)
            }
        }
    })
}

/// 草稿读盘（不碰 Tauri，方便单测）：
/// 读不到 / 读坏了都当成「没有草稿」，坏文件由 read_json_file 改名留档
fn load_draft_from(root: &Path) -> AppResult<Value> {
    match read_json_file(&draft_path(root), "draft.json") {
        Ok(Some(v)) if v.is_object() => Ok(v),
        Ok(_) => Ok(Value::Object(Default::default())),
        Err(e) => {
            logging::log_line(root, "error", &format!("读取 draft.json 失败（已改名留档）：{e}"));
            Ok(Value::Object(Default::default()))
        }
    }
}

/// 草稿写盘（不碰 Tauri，方便单测）：补上 schema_version / saved_at 后原子写入
fn save_draft_to(root: &Path, value: Value) -> AppResult<()> {
    if !value.is_object() {
        return Err(AppError::BadData("草稿内容必须是对象".into()));
    }
    let mut value = value;
    if let Some(obj) = value.as_object_mut() {
        obj.insert("schema_version".into(), json!(1));
        obj.insert(
            "saved_at".into(),
            json!(chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string()),
        );
    }
    let text = serde_json::to_string_pretty(&value).map_err(|e| AppError::BadData(e.to_string()))?;
    let path = draft_path(root);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    write_atomic(&path, text.as_bytes())
}

/// 把某个模块拆成独立窗口：label = module-<key>，同一模块只保留一个窗口
#[tauri::command]
pub async fn open_module_window(app: AppHandle, key: String) -> AppResult<()> {
    guard("open_module_window", || {
        logging::log_line_global("info", &format!("打开独立窗口：{key}"));
        let (title, width, height) = match key.as_str() {
            "tax" => ("智能计算器 · 税务计算", 620.0, 760.0),
            "security" => ("智能计算器 · 保安公司", 620.0, 760.0),
            "cost" => ("智能计算器 · 成本测算", 1280.0, 820.0),
            "income_tax" => ("智能计算器 · 个税计算", 620.0, 780.0),
            "score" => ("智能计算器 · 得分计算", 620.0, 760.0),
            "sheet" => ("智能计算器 · 扩展计算", 1040.0, 780.0),
            "general" => ("智能计算器 · 自定义计算", 620.0, 780.0),
            _ => return Err(AppError::BadData(format!("未知模块：{key}"))),
        };
        let label = format!("module-{key}");
        if let Some(window) = app.get_webview_window(&label) {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
            return Ok(());
        }
        let window = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("index.html".into()))
            .title(title)
            .inner_size(width, height)
            .min_inner_size(480.0, 520.0)
            .resizable(true)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .center()
            .visible(false)
            .build()
            .map_err(|e| {
                logging::log_line_global("error", &format!("创建独立窗口失败：{e}"));
                AppError::Other(format!("打开独立窗口失败：{e}"))
            })?;
        logging::log_line_global("info", &format!("独立窗口已创建：{label}"));
        let _ = window.set_focus();
        Ok(())
    })
}

/// 主窗口关闭时退出整个应用（独立窗口一起关）
#[tauri::command]
pub fn quit_app(app: AppHandle) {
    app.exit(0);
}

/// 让用户选一个导出目录；取消返回 None
#[tauri::command]
pub async fn pick_export_dir(app: AppHandle) -> AppResult<Option<String>> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog().file().pick_folder(move |folder| {
        let _ = tx.send(folder);
    });
    // 对话框是模态的，回调要等用户点完才来。直接在 async 命令里 rx.recv() 会把一个
    // 异步运行时的工作线程占住整个对话框期间（这期间别的 IPC 命令都在排队），
    // 所以把「干等」挪到阻塞线程池。
    let picked = tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .map_err(|e| AppError::Other(format!("等待选择文件夹失败：{e}")))?;
    Ok(picked
        .and_then(|p| p.into_path().ok())
        .map(|p| p.to_string_lossy().to_string()))
}

#[tauri::command]
pub fn export_dir(app: AppHandle) -> AppResult<String> {
    guard("export_dir", || {
        let root = paths::data_root(&app)?;
        Ok(root.join("export").to_string_lossy().to_string())
    })
}

#[tauri::command]
pub fn export_file(
    app: AppHandle,
    folder: String,
    name: String,
    data: Vec<u8>,
) -> AppResult<String> {
    guard("export_file", || {
        let root = paths::data_root(&app)?;
        let dir = resolve_export_dir(&root, &folder);
        fs::create_dir_all(&dir)?;

        let safe_name = Path::new(&name)
            .file_name()
            .and_then(|s| s.to_str())
            .filter(|s| !s.is_empty())
            .unwrap_or("导出文件");
        let path = unique_path(dir.join(safe_name));
        if let Err(e) = write_atomic(&path, &data) {
            logging::log_line(&root, "error", &format!("导出失败：{e}"));
            return Err(e);
        }

        Ok(path.to_string_lossy().to_string())
    })
}

#[tauri::command]
pub fn backup_settings(app: AppHandle) -> AppResult<String> {
    guard("backup_settings", || {
        let root = paths::data_root(&app)?;
        match backup::manual_backup(&root) {
            Ok(path) => {
                logging::log_line(&root, "info", &format!("手动备份：{}", path.display()));
                Ok(path.to_string_lossy().to_string())
            }
            Err(e) => {
                logging::log_line(&root, "error", &format!("手动备份失败：{e}"));
                Err(e)
            }
        }
    })
}

#[tauri::command]
pub fn list_backups(app: AppHandle) -> AppResult<Vec<backup::BackupInfo>> {
    guard("list_backups", || {
        let root = paths::data_root(&app)?;
        backup::list(&root)
    })
}

/// 恢复某份备份：先把当前状态存一份，再覆盖 settings.json（有草稿则一起）
#[tauri::command]
pub fn restore_backup(app: AppHandle, name: String) -> AppResult<String> {
    guard("restore_backup", || {
        let root = paths::data_root(&app)?;
        let safety = backup::restore(&root, &name)?;
        logging::log_line(&root, "info", &format!("恢复备份：{name}"));
        Ok(safety.to_string_lossy().to_string())
    })
}

#[tauri::command]
pub fn delete_backup(app: AppHandle, name: String) -> AppResult<()> {
    guard("delete_backup", || {
        let root = paths::data_root(&app)?;
        backup::remove(&root, &name)?;
        logging::log_line(&root, "info", &format!("删除备份：{name}"));
        Ok(())
    })
}

/// 在资源管理器里打开备份文件夹（Windows 自带 explorer，不额外引依赖）
#[tauri::command]
pub fn open_backup_dir(app: AppHandle) -> AppResult<String> {
    guard("open_backup_dir", || {
        let root = paths::data_root(&app)?;
        let dir = root.join("backup");
        fs::create_dir_all(&dir)?;
        #[cfg(target_os = "windows")]
        {
            std::process::Command::new("explorer")
                .arg(dir.as_os_str())
                .spawn()
                .map_err(AppError::Io)?;
        }
        Ok(dir.to_string_lossy().to_string())
    })
}

/// 导出目录：默认 data/export；设置里选了绝对路径就用它；相对名仍落在数据根下
fn resolve_export_dir(root: &Path, folder: &str) -> PathBuf {
    let text = folder.trim();
    if text.is_empty() || text == "export" || text == "导出" {
        return root.join("export");
    }
    let path = PathBuf::from(text);
    if path.is_absolute() {
        path
    } else {
        root.join(
            path.file_name()
                .and_then(|s| s.to_str())
                .filter(|s| !s.is_empty())
                .unwrap_or("export"),
        )
    }
}

/// 同名文件已存在时加序号：表格.xlsx → 表格-2.xlsx
///
/// 名字自带序号的（如「成本测算-1.xlsx」）接着往后数：成本测算-2、成本测算-3……
/// 这样用户拿到的一批导出文件是 成本测算-1、-2、-3 连着的，不会出现 -1-2 这种叠序号。
fn unique_path(path: PathBuf) -> PathBuf {
    if !path.exists() {
        return path;
    }
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("export")
        .to_string();
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_string();
    let dir = path.parent().map(Path::to_path_buf).unwrap_or_default();
    // 「成本测算-1」→ ("成本测算", 2)；没有尾部序号的按老规矩从 2 开始
    let (base, first) = split_trailing_number(&stem)
        .map(|(b, n)| (b.to_string(), n + 1))
        .unwrap_or((stem.clone(), 2));
    for i in first..1000 {
        let name = if ext.is_empty() {
            format!("{base}-{i}")
        } else {
            format!("{base}-{i}.{ext}")
        };
        let candidate = dir.join(name);
        if !candidate.exists() {
            return candidate;
        }
    }
    path
}

/// 拆出结尾的「-数字」：成本测算-1 → ("成本测算", 1)
fn split_trailing_number(stem: &str) -> Option<(&str, u32)> {
    let (base, num) = stem.rsplit_once('-')?;
    if base.is_empty() || num.is_empty() || num.len() > 4 {
        return None;
    }
    if !num.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let n: u32 = num.parse().ok()?;
    Some((base, n))
}

#[cfg(test)]
mod tests {
    use super::{unique_path, write_atomic};
    use std::fs;
    use std::path::{Path, PathBuf};

    #[test]
    fn atomic_write_replaces_existing_file() {
        let dir = std::env::temp_dir().join("smartcalc_test_atomic");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let target = dir.join("settings.json");

        assert!(write_atomic(&target, br#"{"a":1}"#).is_ok());
        assert_eq!(fs::read_to_string(&target).unwrap(), r#"{"a":1}"#);
        assert!(write_atomic(&target, br#"{"a":2}"#).is_ok());
        assert_eq!(fs::read_to_string(&target).unwrap(), r#"{"a":2}"#);
        assert!(!dir.join("settings.json.tmp").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn duplicate_export_name_gets_dash_number() {
        let dir = std::env::temp_dir().join("smartcalc_test_unique");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let first = dir.join("表格.xlsx");
        fs::write(&first, b"x").unwrap();
        assert_eq!(unique_path(first.clone()), dir.join("表格-2.xlsx"));
        fs::write(dir.join("表格-2.xlsx"), b"x").unwrap();
        assert_eq!(unique_path(first), dir.join("表格-3.xlsx"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn numbered_export_name_keeps_counting() {
        let dir = std::env::temp_dir().join("smartcalc_test_unique_numbered");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        // 成本测算-1 已存在 → 成本测算-2；-2 也在 → -3（不会出现「成本测算-1-2」）
        let base = dir.join("成本测算-1.xlsx");
        fs::write(&base, b"x").unwrap();
        assert_eq!(unique_path(base.clone()), dir.join("成本测算-2.xlsx"));
        fs::write(dir.join("成本测算-2.xlsx"), b"x").unwrap();
        assert_eq!(unique_path(base), dir.join("成本测算-3.xlsx"));
        // 没见过号、缺号的情况：-3 在 -5 之前先补
        fs::write(dir.join("成本测算-3.xlsx"), b"x").unwrap();
        assert_eq!(unique_path(dir.join("成本测算-1.xlsx")), dir.join("成本测算-4.xlsx"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn split_trailing_number_rules() {
        assert_eq!(super::split_trailing_number("成本测算-1"), Some(("成本测算", 1)));
        assert_eq!(super::split_trailing_number("a-12"), Some(("a", 12)));
        assert_eq!(super::split_trailing_number("成本测算"), None);
        assert_eq!(super::split_trailing_number("-1"), None);
        assert_eq!(super::split_trailing_number("a-"), None);
        assert_eq!(super::split_trailing_number("2026-12-08"), Some(("2026-12", 8)));
        assert_eq!(super::split_trailing_number("a-12345"), None);
    }

    #[test]
    fn export_dir_defaults_and_absolute() {
        let root = Path::new("C:/data");
        assert_eq!(super::resolve_export_dir(root, ""), root.join("export"));
        assert_eq!(super::resolve_export_dir(root, "export"), root.join("export"));
        assert_eq!(super::resolve_export_dir(root, "导出"), root.join("export"));
        assert_eq!(
            super::resolve_export_dir(root, "D:/自定义导出"),
            std::path::PathBuf::from("D:/自定义导出")
        );
    }

    #[test]
    fn unique_path_returns_original_when_free() {
        let dir = PathBuf::from("C:/not-exist-smartcalc");
        assert_eq!(unique_path(dir.join("a.xlsx")), dir.join("a.xlsx"));
    }

    #[test]
    fn draft_roundtrip_keeps_pages_and_meta() {
        let root = std::env::temp_dir().join("smartcalc_test_draft");
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("settings")).unwrap();

        let value = serde_json::json!({
            "version": 1,
            "pages": { "cost": { "maxPrice": "3537408", "positions": [{ "name": "管理岗" }] } }
        });
        super::save_draft_to(&root, value).unwrap();

        let got = super::load_draft_from(&root).unwrap();
        assert_eq!(got["pages"]["cost"]["maxPrice"], "3537408");
        assert_eq!(got["pages"]["cost"]["positions"][0]["name"], "管理岗");
        assert_eq!(got["schema_version"], 1);
        assert!(got["saved_at"].is_string());
        // 非对象内容拒绝写入
        assert!(super::save_draft_to(&root, serde_json::json!([1, 2])).is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn broken_draft_is_kept_as_bad_copy() {
        let root = std::env::temp_dir().join("smartcalc_test_draft_bad");
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("settings")).unwrap();
        fs::write(root.join("settings").join("draft.json"), "{ broken").unwrap();

        let got = super::load_draft_from(&root).unwrap();
        assert!(got.as_object().map(|o| o.is_empty()).unwrap_or(false));
        let kept_bad = fs::read_dir(root.join("settings"))
            .unwrap()
            .filter_map(|e| e.ok())
            .any(|e| e.file_name().to_string_lossy().contains(".bad-"));
        assert!(kept_bad, "坏草稿应改名留档");
        // 没有草稿时也返回空对象，不报错
        assert!(super::load_draft_from(&root).unwrap().is_object());
        let _ = fs::remove_dir_all(&root);
    }
}
