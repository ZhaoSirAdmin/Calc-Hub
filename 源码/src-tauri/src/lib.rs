mod backup;
mod commands;
mod error;
mod logging;
mod paths;

use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        // 单实例必须第一个注册：第二次双击只把已有窗口拉到前台
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .manage(commands::DraftStore::default())
        .setup(|app| {
            let handle = app.handle().clone();
            match paths::data_root(&handle) {
                Ok(root) => {
                    logging::init(&root);
                    logging::log_line(
                        &root,
                        "info",
                        &format!(
                            "智能计算器 {} 启动；数据根：{}",
                            env!("CARGO_PKG_VERSION"),
                            root.display()
                        ),
                    );
                    if let Err(e) = backup::auto_backup(&root) {
                        logging::log_line(&root, "error", &format!("自动备份失败：{e}"));
                    }
                }
                Err(e) => {
                    // 数据目录建不出来（例如便携版放进了 Program Files）：
                    // 不静默退出，命令层会把错误回给前端提示，同时留一份临时日志
                    logging::log_to_temp("error", &format!("初始化数据目录失败：{e}"));
                    eprintln!("初始化数据目录失败：{e}");
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::load_settings,
            commands::save_settings,
            commands::get_draft_state,
            commands::set_draft_state,
            commands::load_window_state,
            commands::save_window_state,
            commands::load_draft,
            commands::save_draft,
            commands::pick_export_dir,
            commands::open_module_window,
            commands::quit_app,
            commands::export_dir,
            commands::export_file,
            commands::backup_settings,
            commands::list_backups,
            commands::restore_backup,
            commands::delete_backup,
            commands::open_backup_dir,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
