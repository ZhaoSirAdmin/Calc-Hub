/* 本地数据读写：Tauri 环境走 Rust 命令（settings.json）；
   普通浏览器打开 index.html 预览时退回 localStorage，便于无 Rust 环境试界面 */
"use strict";

App.storage = (function () {
  const tauri = window.__TAURI__ && window.__TAURI__.core ? window.__TAURI__.core : null;
  const { toast } = App.util;
  let exportDirOverride = "";

  function setExportDir(dir) {
    exportDirOverride = typeof dir === "string" ? dir : "";
  }

  function getExportDir() {
    return exportDirOverride;
  }

  function errText(e) {
    if (e && typeof e === "object") return e.message || String(e);
    return String(e);
  }

  function warn(prefix, e) {
    toast(prefix + errText(e), "error");
  }

  function lsGet(key, dft) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : dft;
    } catch (e) {
      return dft;
    }
  }

  function lsSet(key, obj) {
    try {
      localStorage.setItem(key, JSON.stringify(obj));
      return true;
    } catch (e) {
      return false;
    }
  }

  async function loadSettings() {
    if (tauri) {
      try {
        return (await tauri.invoke("load_settings")) || {};
      } catch (e) {
        warn("读取设置失败：", e);
        return {};
      }
    }
    return lsGet("smartcalc.settings", {});
  }

  async function saveSettings(obj) {
    if (tauri) {
      try {
        // 命令返回 Result<()>，invoke 解析出来是 null —— 不能拿返回值判成功，
        // 否则调用方会一直当成「没写成功」，去重和 settingsData 刷新都失效
        await tauri.invoke("save_settings", { value: obj });
        return true;
      } catch (e) {
        warn("保存设置失败：", e);
        return false;
      }
    }
    return lsSet("smartcalc.settings", obj);
  }

  /** 各页当前输入的草稿（settings/draft.json）：重启后接着用 */
  async function loadDraft() {
    if (tauri) {
      try {
        return (await tauri.invoke("load_draft")) || {};
      } catch (e) {
        return {};
      }
    }
    return lsGet("smartcalc.draft", {});
  }

  async function saveDraft(obj) {
    if (tauri) {
      try {
        // 同上：Result<()> 解析成 null，写成 !!(await ...) 会永远判失败、草稿反复重写
        await tauri.invoke("save_draft", { value: obj });
        return true;
      } catch (e) {
        return false;
      }
    }
    return lsSet("smartcalc.draft", obj);
  }

  /**
   * 导出文件（Excel / 模板 JSON）。
   * Tauri 里写到数据目录下的 folder（如「导出」），导出后不弹资源管理器；
   * 浏览器预览时直接触发下载。
   */
  async function exportFile(folder, name, bytes) {
    if (tauri) {
      try {
        const useOverride = exportDirOverride && (!folder || folder === "export" || folder === "导出");
        const path = await tauri.invoke("export_file", {
          folder: useOverride ? exportDirOverride : (folder || "export"),
          name,
          data: Array.from(bytes),
        });
        return { ok: true, path: String(path || "") };
      } catch (e) {
        return { ok: false, error: (e && e.message) || String(e) };
      }
    }
    try {
      const blob = new Blob([bytes], { type: "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      return { ok: true, path: name };
    } catch (e) {
      return { ok: false, error: (e && e.message) || String(e) };
    }
  }

  /**
   * 导出目录（绝对路径）：设置弹窗里展示用。
   * 浏览器预览没有本地目录概念，返回空串由调用方说明。
   */
  async function exportDir() {
    if (exportDirOverride) return exportDirOverride;
    if (tauri) {
      try {
        return String((await tauri.invoke("export_dir")) || "");
      } catch (e) {
        return "";
      }
    }
    return "";
  }

  async function loadWindowState() {
    if (!tauri) return null;
    try {
      return await tauri.invoke("load_window_state");
    } catch (e) {
      return null;
    }
  }

  async function saveWindowState(value) {
    if (!tauri) return false;
    try {
      await tauri.invoke("save_window_state", { value });
      return true;
    } catch (e) {
      return false;
    }
  }

  /** 选择自定义导出文件夹；取消返回 null */
  async function pickExportDir() {
    if (!tauri) {
      toast("浏览器预览模式不支持选择本地文件夹", "error");
      return null;
    }
    try {
      const dir = await tauri.invoke("pick_export_dir");
      return dir ? String(dir) : null;
    } catch (e) {
      toast("选择文件夹失败：" + errText(e), "error");
      return null;
    }
  }

  /** 打开独立模块窗口（Tauri）；浏览器预览退化为新标签页 */
  async function openModuleWindow(key) {
    if (!tauri) {
      const url = location.pathname + "?module=" + encodeURIComponent(key);
      const w = window.open(url, "_blank");
      return !!w;
    }
    try {
      await tauri.invoke("open_module_window", { key });
      return true;
    } catch (e) {
      toast("打开独立窗口失败：" + errText(e), "error");
      return false;
    }
  }

  /** 关闭整个应用（主窗口关闭时用，独立窗口也一起退出） */
  async function quitApp() {
    if (!tauri) return false;
    try {
      await tauri.invoke("quit_app");
      return true;
    } catch (e) {
      return false;
    }
  }

  /** 手动备份设置：写到数据目录 backup/manual-YYYY-MM-DD-HHmm.json */
  async function backupSettings() {
    if (!tauri) {
      toast("浏览器预览模式不支持本地备份", "error");
      return { ok: false, error: "浏览器预览模式不支持本地备份" };
    }
    try {
      const path = await tauri.invoke("backup_settings");
      return { ok: true, path: String(path || "") };
    } catch (e) {
      const message = errText(e);
      toast("备份失败：" + message, "error");
      return { ok: false, error: message };
    }
  }

  /** 备份列表（新的在前）：浏览器预览下没有本地备份，返回空表 */
  async function listBackups() {
    if (!tauri) return [];
    try {
      return (await tauri.invoke("list_backups")) || [];
    } catch (e) {
      return [];
    }
  }

  /** 恢复某份备份；返回 path = 恢复前自动存的那份（恢复错了还能再回去） */
  async function restoreBackup(name) {
    if (!tauri) return { ok: false, error: "浏览器预览下没有本地备份" };
    try {
      const path = await tauri.invoke("restore_backup", { name });
      return { ok: true, path: String(path || "") };
    } catch (e) {
      return { ok: false, error: errText(e) };
    }
  }

  async function deleteBackup(name) {
    if (!tauri) return { ok: false, error: "浏览器预览下没有本地备份" };
    try {
      await tauri.invoke("delete_backup", { name });
      return { ok: true };
    } catch (e) {
      return { ok: false, error: errText(e) };
    }
  }

  /** 在资源管理器里打开备份文件夹，返回目录路径 */
  async function openBackupDir() {
    if (!tauri) return "";
    try {
      return String((await tauri.invoke("open_backup_dir")) || "");
    } catch (e) {
      return "";
    }
  }

  return { loadSettings, saveSettings, loadDraft, saveDraft, exportFile, exportDir, backupSettings, listBackups, restoreBackup, deleteBackup, openBackupDir, loadWindowState, saveWindowState, openModuleWindow, quitApp, setExportDir, getExportDir, pickExportDir };
})();
