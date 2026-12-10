/* 设置弹窗：左右分栏（模块管理 / 表格对齐 / 导出位置 / 关于程序）
   模块管理：用 ↑ ↓ 调整模块顺序、勾选控制显示/隐藏（至少保留一个）
   （对应 Python 版 data/settings_dialog.py，另加「表格对齐」页用于扩展计算表格）
   所有修改即时生效，点关闭或 Esc 即可；不再有「保存 / 取消」。 */
"use strict";

App.openSettingsDialog = (function () {
  const { el } = App.util;
  const { Segmented } = App.components;
  const ALIGNS = ["center", "left", "right"];

  function open(modules, onChange, options) {
    const mask = document.getElementById("modalMask");
    // 已经开着就别再叠一层：否则每次打开都多挂一个 Esc 监听，关一次只清掉最后一个
    if (mask.querySelector(".settings-dialog")) return;
    mask.textContent = "";
    mask.classList.remove("hidden");

    const dlg = el("div", "settings-dialog");

    /* ---------- 顶部标题栏 ---------- */
    const head = el("div", "title-bar");
    head.appendChild(el("div", "tb-title", "设置"));
    const actions = el("div", "tb-actions");
    const closeDot = el("span", "dot dot-close");
    closeDot.title = "关闭";
    closeDot.addEventListener("click", close);
    actions.appendChild(closeDot);
    head.appendChild(actions);
    dlg.appendChild(head);

    /* ---------- 主体：左右分栏 ---------- */
    const body = el("div", "body");
    const sidebar = el("aside", "sidebar");
    sidebar.appendChild(el("div", "section-title", "设置项"));
    const nav = el("nav", "nav");
    const sideBtns = ["模块管理", "表格对齐", "导出位置", "关于程序"].map((name, i) => {
      const b = el("button", "nav-btn", name);
      b.type = "button";
      b.addEventListener("click", () => switchPage(i));
      nav.appendChild(b);
      return b;
    });
    sidebar.appendChild(nav);
    body.appendChild(sidebar);

    // 模块管理页所需状态需先于 buildModulePage() 声明，避免 TDZ
    const items = modules.map((m) => ({ key: m.key, name: m.name, visible: m.visible }));
    const rowRefs = {}; // key -> {row, up, down, name, cb}
    let warnLabel, rowsBox;
    let alignSeg, alignPreview;

    const content = el("main", "stack");
    const pageModule = buildModulePage();
    const pageAlign = buildAlignPage();
    const pageExport = buildExportPage();
    const pageAbout = buildAboutPage();
    const pages = [pageModule, pageAlign, pageExport, pageAbout];
    content.append(pageModule, pageAlign, pageExport, pageAbout, buildButtons());
    body.appendChild(content);
    dlg.appendChild(body);
    mask.appendChild(dlg);

    switchPage(0);
    refreshRows();

    /* ---------- 页面切换 ---------- */
    function switchPage(idx) {
      sideBtns.forEach((b, i) => b.classList.toggle("active", i === idx));
      pages.forEach((p, i) => p.classList.toggle("hidden", i !== idx));
    }

    /* ---------- 页面一：模块管理 ---------- */
    function buildModulePage() {
      const page = el("div", "dialog-panel");
      page.appendChild(el("div", "page-title", "模块管理"));
      page.appendChild(
        el("div", "formula", "用 ↑ ↓ 调整模块在左侧导航中的顺序；取消勾选即可隐藏该模块（至少保留一个）。修改即时生效。")
      );

      const opt = el("div", "settings-switch");
      opt.appendChild(el("div", "row-title", "允许把左侧模块拖出为独立窗口"));
      const swLabel = el("label", "checkbox");
      const sw = el("input");
      sw.type = "checkbox";
      sw.checked = !!(options && options.enabled);
      swLabel.append(sw, el("span", "box"), document.createTextNode("启用"));
      opt.appendChild(swLabel);
      page.appendChild(opt);
      page.appendChild(
        el("div", "formula", "关闭后侧栏模块不能再拖出；已打开的独立窗口不受影响。独立窗口只做计算和导出，不写主设置。")
      );
      sw.addEventListener("change", () => {
        if (options && typeof options.onStandaloneChange === "function") {
          options.onStandaloneChange(sw.checked);
        }
      });

      rowsBox = el("div", "dialog-rows");
      page.appendChild(rowsBox);

      warnLabel = el("div", "warn");
      page.appendChild(warnLabel);
      return page;
    }

    /* ---------- 底部按钮（各页面共用，固定于弹窗下方） ---------- */
    function buildButtons() {
      const btns = el("div", "dialog-btns");
      const bClose = el("button", "btn-plain", "关闭");
      bClose.type = "button";
      bClose.addEventListener("click", close);
      btns.appendChild(bClose);
      return btns;
    }

    function notifyChange() {
      if (typeof onChange === "function") onChange(items.map((it) => [it.key, it.visible]));
    }

    /* ---------- 页面二：表格对齐 ---------- */
    function buildAlignPage() {
      const page = el("div", "dialog-panel hidden");
      page.appendChild(el("div", "page-title", "表格对齐"));
      page.appendChild(
        el("div", "formula", "「扩展计算」表格内文字的对齐方式（整表统一）。切换即时生效。")
      );

      alignSeg = Segmented(["居中", "左对齐", "右对齐"], () => {
        syncAlignPreview();
        if (App.Pages.sheet) App.Pages.sheet.setAlign(ALIGNS[alignSeg.index()]);
      });
      page.appendChild(alignSeg.el);

      alignPreview = el("div", "align-preview");
      [
        ["项目", "数量", "金额"],
        ["工时", "12", "3,600"],
      ].forEach((rowData, ri) => {
        rowData.forEach((t) => alignPreview.appendChild(el("div", "pcell" + (ri === 0 ? " head" : ""), t)));
      });
      page.appendChild(alignPreview);
      page.appendChild(el("div", "formula", "上方预览即表格实际显示效果。"));

      const cur = App.Pages.sheet ? ALIGNS.indexOf(App.Pages.sheet.getAlign()) : 0;
      alignSeg.setIndex(cur < 0 ? 0 : cur);
      syncAlignPreview();
      return page;
    }

    function syncAlignPreview() {
      alignPreview.className = "align-preview ta-" + ALIGNS[alignSeg.index()];
    }

    function buildRow(key) {
      const row = el("div", "settings-row");
      const up = el("button", "mini-btn", "↑");
      up.type = "button";
      up.title = "上移一位";
      up.addEventListener("click", () => moveByKey(key, -1));
      const down = el("button", "mini-btn", "↓");
      down.type = "button";
      down.title = "下移一位";
      down.addEventListener("click", () => moveByKey(key, 1));
      const name = el("div", "row-title");
      const box = el("label", "checkbox");
      const cb = el("input");
      cb.type = "checkbox";
      box.append(cb, el("span", "box"), document.createTextNode("显示"));
      cb.addEventListener("change", () => toggleVisibleByKey(key));
      row.append(up, down, name, box);
      rowRefs[key] = { row, up, down, name, cb };
      return row;
    }

    function refreshRows() {
      rowsBox.textContent = "";
      const n = items.length;
      items.forEach((it, i) => {
        if (!rowRefs[it.key]) buildRow(it.key);
        const refs = rowRefs[it.key];
        const vis = it.visible;
        refs.row.className = "settings-row" + (vis ? "" : " hidden-module");
        refs.name.className = "row-title" + (vis ? "" : " dim");
        refs.name.textContent = `${i + 1}. ${it.name}${vis ? "" : "　（已隐藏）"}`;
        refs.cb.checked = vis;
        refs.up.disabled = i === 0;
        refs.down.disabled = i === n - 1;
        rowsBox.appendChild(refs.row);
      });
    }

    function moveByKey(key, step) {
      const idx = items.findIndex((it) => it.key === key);
      if (idx < 0) return;
      const j = idx + step;
      const name = items[idx].name;
      if (j < 0) {
        warnLabel.textContent = `「${name}」已经排在最前面了`;
        return;
      }
      if (j >= items.length) {
        warnLabel.textContent = `「${name}」已经排在最后面了`;
        return;
      }
      [items[idx], items[j]] = [items[j], items[idx]];
      warnLabel.textContent = "";
      refreshRows();
      flashRow(j);
      notifyChange();
    }

    function flashRow(idx) {
      if (!(idx >= 0 && idx < items.length)) return;
      const refs = rowRefs[items[idx].key];
      refs.row.classList.add("flash");
      refs.row.scrollIntoView({ block: "nearest" });
      setTimeout(() => refs.row.classList.remove("flash"), 450);
    }

    function toggleVisibleByKey(key) {
      const idx = items.findIndex((it) => it.key === key);
      if (idx < 0) return;
      const refs = rowRefs[key];
      const visibleCnt = items.filter((it) => it.visible).length;
      if (items[idx].visible && visibleCnt <= 1) {
        warnLabel.textContent = "至少保留一个可见模块";
        refs.cb.checked = true;
        return;
      }
      items[idx].visible = !items[idx].visible;
      warnLabel.textContent = "";
      refreshRows();
      notifyChange();
    }

    /* ---------- 页面三：导出位置 ---------- */
    function buildExportPage() {
      const page = el("div", "dialog-panel hidden");
      page.appendChild(el("div", "page-title", "导出位置"));
      page.appendChild(
        el(
          "div",
          "formula",
          "扩展计算的 Excel、模板条的 json、成本测算表都导到这个文件夹（同名自动加序号，导出后不再弹出资源管理器）。默认在数据目录的 export，也可以选别的文件夹。"
        )
      );

      const pathBox = el("div", "path-box muted", "正在读取…");
      page.appendChild(pathBox);

      const actions = el("div", "export-actions");
      const bPick = el("button", "btn-plain", "选择文件夹…");
      bPick.type = "button";
      const bReset = el("button", "btn-plain", "恢复默认");
      bReset.type = "button";
      actions.append(bPick, bReset);
      page.appendChild(actions);
      page.appendChild(
        el("div", "formula", "选择其它文件夹后，所有导出都会写到那里；恢复默认回到数据目录下的 export。")
      );

      function showPath(dir) {
        if (dir) {
          pathBox.textContent = dir;
          pathBox.classList.remove("muted");
        } else if (window.__TAURI__) {
          pathBox.textContent = "读取导出目录失败，请检查程序所在目录是否可写。";
          pathBox.classList.add("muted");
        } else {
          pathBox.textContent = "浏览器预览模式：没有本地保存目录，文件会下载到浏览器默认的下载目录。";
          pathBox.classList.add("muted");
        }
      }

      const custom = options && typeof options.exportDir === "string" ? options.exportDir : "";
      if (custom) showPath(custom);
      else App.storage.exportDir().then(showPath);

      bPick.addEventListener("click", async () => {
        const dir = await App.storage.pickExportDir();
        if (!dir) return;
        if (options && typeof options.onExportDirChange === "function") options.onExportDirChange(dir);
        showPath(dir);
        App.util.toast("导出位置已改为：" + dir);
      });

      bReset.addEventListener("click", async () => {
        if (options && typeof options.onExportDirChange === "function") options.onExportDirChange("");
        const dir = await App.storage.exportDir();
        showPath(dir);
        App.util.toast("已恢复默认导出位置");
      });

      return page;
    }

    /* ---------- 页面四：关于程序 ---------- */
    function buildAboutPage() {
      const page = el("div", "dialog-panel hidden");
      page.appendChild(el("div", "page-title", "关于程序"));
      const info = el("div", "row-title");
      info.style.whiteSpace = "pre-line";
      info.textContent =
        "智能计算器 · 金额 / 税务 / 计算\n" +
        "作者：ZhaoSirAdmin\n\n" +
        "苹果风格桌面计算工具集，集成税务、个税、保安公司、\n" +
        "成本测算、评标得分、自定义计算、扩展计算等实用功能。\n\n" +
        "版本：1.5.13（Tauri 重构版）";
      page.appendChild(info);

      /* ---------- 备份与恢复 ---------- */
      page.appendChild(el("div", "backup-title", "备份与恢复"));

      const bar = el("div", "backup-bar");
      const bNow = el("button", "btn-plain", "立即备份");
      bNow.type = "button";
      bNow.title = "把设置、模板和页面里填的内容复制一份到 backup 文件夹";
      const bOpen = el("button", "btn-plain", "打开备份文件夹");
      bOpen.type = "button";
      bOpen.title = "在资源管理器里打开备份目录（可以自己拷走或清空）";
      bar.append(bNow, bOpen);
      page.appendChild(bar);

      const listEl = el("div", "backup-list");
      page.appendChild(listEl);

      page.appendChild(
        el(
          "div",
          "formula backup-hint",
          "自动备份：每次启动留一份，保留最近 7 份；手动备份保留最近 3 份。「恢复」会把设置、模板和页面里填的内容一起还原到那份备份，恢复前系统会先把当前状态另存一份。"
        )
      );

      function fmtSize(bytes) {
        const n = Number(bytes) || 0;
        if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + " MB";
        if (n >= 1024) return Math.round(n / 1024) + " KB";
        return n + " B";
      }

      /** auto-2026-12-08 → 12-08；manual-2026-12-08-1730 → 12-08 17:30 */
      function fmtLabel(item) {
        const text = String(item.label || "");
        const m = /^(\d{4})-(\d{2})-(\d{2})(?:-(\d{2})(\d{2}))?/.exec(text);
        if (!m) return text || item.name;
        const day = `${m[2]}-${m[3]}`;
        if (!m[4]) return day;
        const hh = m[4];
        const mm = m[5];
        return `${day} ${hh}:${mm}`;
      }

      const kindName = (kind) => (kind === "auto" ? "自动" : kind === "manual" ? "手动" : "其他");

      /** 两段式确认：第一次点变成「确认X？」，3 秒内再点才执行（不叠第二层弹窗） */
      function armClick(btn, label, run) {
        let timer = null;
        btn.addEventListener("click", () => {
          if (btn.dataset.armed === "1") {
            clearTimeout(timer);
            btn.dataset.armed = "";
            btn.textContent = label;
            run();
            return;
          }
          btn.dataset.armed = "1";
          btn.textContent = "确认" + label + "？";
          timer = setTimeout(() => {
            btn.dataset.armed = "";
            btn.textContent = label;
          }, 3000);
        });
      }

      function buildBackupRow(item) {
        const row = el("div", "backup-row");
        row.dataset.name = item.name;
        row.appendChild(
          el("span", "backup-tag is-" + (item.kind === "auto" ? "auto" : "manual"), kindName(item.kind))
        );
        const main = el("div", "backup-main");
        main.appendChild(el("span", "backup-time", fmtLabel(item)));
        main.appendChild(
          el(
            "span",
            "backup-meta",
            fmtSize(item.size) + (item.has_draft ? " · 含填写内容" : " · 仅设置与模板")
          )
        );
        row.appendChild(main);

        const acts = el("div", "backup-acts");
        const bOk = el("button", "btn-plain backup-act", "恢复");
        bOk.type = "button";
        bOk.title = "还原这份备份里的设置、模板和页面内容";
        const bDel = el("button", "btn-plain backup-act is-danger", "删除");
        bDel.type = "button";
        bDel.title = "删掉这份备份（当前正在用的数据不受影响）";
        acts.append(bOk, bDel);
        row.appendChild(acts);

        armClick(bOk, "恢复", () => {
          App.storage.restoreBackup(item.name).then((res) => {
            if (!res.ok) {
              App.util.toast("恢复失败：" + (res.error || "未知错误"), "error");
              return;
            }
            // 立刻重载：不留给草稿 / 设置的防抖写盘时间，否则刚恢复的文件会被内存里的旧内容覆盖
            try {
              sessionStorage.setItem("smartcalc.restored", fmtLabel(item));
            } catch (e) {
              /* 拿不到 sessionStorage 就算了，只是少一句提示 */
            }
            window.location.reload();
          });
        });

        armClick(bDel, "删除", () => {
          App.storage.deleteBackup(item.name).then((res) => {
            if (!res.ok) {
              App.util.toast("删除失败：" + (res.error || "未知错误"), "error");
              return;
            }
            row.remove();
            if (!listEl.querySelector(".backup-row")) renderList([]);
            App.util.toast("已删除这份备份");
          });
        });

        return row;
      }

      function renderList(items) {
        listEl.textContent = "";
        if (!items || !items.length) {
          listEl.appendChild(
            el(
              "div",
              "backup-empty",
              window.__TAURI__
                ? "还没有备份。点「立即备份」存一份，之后可以在这里恢复或删除。"
                : "浏览器预览模式：备份要在 exe 里用，这里只做界面展示。"
            )
          );
          return;
        }
        for (const item of items) listEl.appendChild(buildBackupRow(item));
      }

      function loadBackups() {
        App.storage.listBackups().then(renderList).catch(() => renderList([]));
      }

      bNow.addEventListener("click", () => {
        App.storage.backupSettings().then((res) => {
          if (!res.ok) return;
          App.util.toast("已备份");
          loadBackups();
        });
      });

      bOpen.addEventListener("click", () => {
        App.storage.openBackupDir().then((dir) => {
          if (dir) App.util.toast("已打开：" + dir);
          else App.util.toast("浏览器预览模式下没有备份目录", "error");
        });
      });

      loadBackups();
      return page;
    }

    function close() {
      mask.classList.add("hidden");
      mask.textContent = "";
      document.removeEventListener("keydown", onKeydown);
    }

    function onKeydown(e) {
      if (e.key === "Escape") close();
    }
    document.addEventListener("keydown", onKeydown);
  }

  return open;
})();
