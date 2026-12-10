/* 模板条：把当前页的「公式配置」存成命名模板，点一下即套用（各页独立存放）
   —— 只存配置（模式 / 税率 / 系数 / 小数位等，即各页 getState 的内容），
      不存填写的金额，与「填写的数据不落盘」的约定一致。
   数据随 settings.json 一起保存（key = 页面 key）；页面上填的内容另走 draft.json 草稿自动保存。 */
"use strict";

App.templates = (function () {
  const { el } = App.util;
  const MAX_PER_PAGE = 50; // 每页模板上限，防设置文件无限膨胀
  const NAME_MAX = 24;

  let store = {}; // key -> [{ name, state }]
  let defaults = {}; // key -> 出厂默认状态（main.js 在页面构建完、套用存档前灌入）
  const bars = []; // 已挂载到页面上的模板条

  // 哪些页面有模板条：不在表里的 key 在加载时会被清掉（删掉的模块不留旧模板）
  const PAGE_NAMES = {
    tax: "税务计算",
    security: "保安公司",
    cost: "成本测算",
    income_tax: "个税计算",
    score: "得分计算",
    sheet: "扩展计算",
  };

  /* ---------- 数据 ---------- */
  function sanitize(raw) {
    const out = {};
    if (!raw || typeof raw !== "object") return out;
    for (const key of Object.keys(raw)) {
      if (!PAGE_NAMES[key]) continue;
      const arr = raw[key];
      if (!Array.isArray(arr)) continue;
      const clean = [];
      for (const it of arr) {
        if (!it || typeof it !== "object") continue;
        const name = typeof it.name === "string" ? it.name.trim().slice(0, NAME_MAX) : "";
        if (!name) continue;
        const state = it.state && typeof it.state === "object" ? it.state : null;
        if (!state) continue;
        if (clean.some((t) => t.name === name)) continue; // 同名只留第一个
        clean.push({ name, state });
        if (clean.length >= MAX_PER_PAGE) break;
      }
      if (clean.length) out[key] = clean;
    }
    return out;
  }

  function listOf(key) {
    if (!store[key]) store[key] = [];
    return store[key];
  }

  /** 启动时灌入设置文件里的模板数据 */
  function load(raw) {
    store = sanitize(raw);
    bars.forEach(render);
  }

  /** 出厂默认状态：由 main.js 在 buildPages 之后、restoreSettings 之前采集 */
  function setDefaults(map) {
    defaults = map && typeof map === "object" ? map : {};
  }

  /** 交给 main.js 写进 settings.json */
  function getAll() {
    const out = {};
    for (const key of Object.keys(store)) {
      if (store[key] && store[key].length) {
        out[key] = store[key].map((t) => ({ name: t.name, state: t.state }));
      }
    }
    return out;
  }

  /* ---------- 导入 / 导出 ---------- */
  /** 把某一页的模板打包成 JSON 文本 */
  function exportJson(key) {
    return JSON.stringify(
      { app: "smartcalc", kind: "templates", v: 1, page: key, pageName: PAGE_NAMES[key] || key, templates: listOf(key) },
      null,
      2
    );
  }

  /** 导入模板：同名的覆盖，其余追加（受每页上限约束），返回实际处理条数 */
  function importList(key, list) {
    const arr = listOf(key);
    let n = 0;
    for (const it of list) {
      if (!it || typeof it !== "object") continue;
      const name = typeof it.name === "string" ? it.name.trim().slice(0, NAME_MAX) : "";
      if (!name) continue;
      const state = it.state && typeof it.state === "object" ? it.state : null;
      if (!state) continue;
      const i = arr.findIndex((t) => t.name === name);
      if (i >= 0) arr[i] = { name, state };
      else if (arr.length < MAX_PER_PAGE) arr.push({ name, state });
      else continue;
      n += 1;
    }
    return n;
  }

  /* ---------- 恢复默认 ---------- */
  /** 页面状态被代码直接改写（恢复默认 / 套用模板）时通知主程序：
      这类改动不产生 input 事件，自动保存和草稿落盘要靠这个事件补一次 */
  function notifyStateApplied(key) {
    try {
      document.dispatchEvent(new CustomEvent("page-state-applied", { detail: { key } }));
    } catch (e) {
      /* 老 WebView 没有 CustomEvent 构造器时忽略：下一次点输入框还会存 */
    }
  }

  /** 把这一页退回出厂默认（模板本身保留，只取消选中高亮）；
      扩展计算这类页面可用 confirmReset / afterReset 自定义确认文案与收尾提示 */
  function resetToDefault(entry) {
    const st = defaults[entry.key];
    if (!st) return; // 默认状态未采集到（正常启动不会发生）
    const run = () => {
      try {
        // 深拷贝：页面可能就地改状态，别把默认值本身改脏
        entry.api.setState(JSON.parse(JSON.stringify(st)));
      } catch (e) {
        return;
      }
      entry.activeName = null;
      syncActive(entry);
      if (typeof entry.api.afterReset === "function") entry.api.afterReset();
      notifyStateApplied(entry.key);
    };
    if (typeof entry.api.confirmReset === "function") entry.api.confirmReset(run);
    else
      confirmBox(
        "恢复默认",
        `「${PAGE_NAMES[entry.key] || entry.key}」的设置会恢复到默认值（已保存的模板不受影响）。`,
        "恢复",
        run
      );
  }

  /* ---------- 挂载 ---------- */
  /** 在页面 body 末尾插入模板条（各页都在 build 的最后调用，所以落在页面最下面）；
      api 需提供 getState / setState，可选 beforeSave / confirmApply / confirmReset / afterReset / saveHint */
  function attach(container, key, api) {
    const root = el("div", "tpl-bar");
    root.appendChild(el("span", "tpl-label", "模板"));

    const listEl = el("div", "tpl-list");
    root.appendChild(listEl);

    // 右侧：恢复默认 / 导出模板 / 导入模板
    const tools = el("div", "tpl-tools");
    const bReset = el("button", "tpl-tool tpl-reset", "恢复默认");
    bReset.type = "button";
    bReset.title = "把这一页的设置恢复到默认值（已保存的模板不受影响）";
    bReset.addEventListener("click", () => resetToDefault(entry));
    const bExport = el("button", "tpl-tool", "导出模板");
    bExport.type = "button";
    bExport.title = "把这一页保存的模板导出成 json 文件（不是计算结果）";
    bExport.addEventListener("click", () => doExport(entry));
    const bImport = el("button", "tpl-tool", "导入模板");
    bImport.type = "button";
    bImport.title = "从 json 文件导入模板（同名覆盖；不是导入计算结果）";
    bImport.addEventListener("click", () => doImport(entry));
    tools.append(bReset, bExport, bImport);
    root.appendChild(tools);

    const entry = { key, api, listEl, activeName: null, applyTimer: 0, pendingChip: null };
    bars.push(entry);

    container.appendChild(root);

    // 只要页面上有改动（输入、切换模式、点按钮），就说明当前参数已经和模板不同了，
    // 撤掉「正在使用」高亮；点模板条本身不算改动
    const drop = () => clearActive(entry);
    container.addEventListener("input", drop, true);
    container.addEventListener("change", drop, true);
    container.addEventListener(
      "click",
      (e) => {
        if (root.contains(e.target)) return;
        drop();
      },
      true
    );

    // 模板多了可以横向滚动：滚轮直接横推（不必按 Shift）
    listEl.addEventListener(
      "wheel",
      (e) => {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
          listEl.scrollLeft += e.deltaY;
          e.preventDefault();
        }
      },
      { passive: false }
    );

    render(entry);
    return root;
  }

  function doExport(entry) {
    const list = listOf(entry.key);
    if (!list.length) {
      confirmBox("没有模板", "这一页还没有存过模板；底部这里是导出模板，不是导出计算结果。", "好", () => {}, true);
      return;
    }
    const text = exportJson(entry.key);
    const bytes = new TextEncoder().encode(text);
    const name = `智能计算器_${PAGE_NAMES[entry.key] || entry.key}模板_${App.util.fileStamp()}.json`;
    App.storage.exportFile("export", name, bytes).then((res) => {
      if (res.ok) {
        confirmBox("已导出", `模板已导出到：\n${res.path}`, "好", () => {}, true);
      } else {
        confirmBox("导出失败", (res.error || "未知错误") + "", "好", () => {}, true);
      }
    });
  }

  function doImport(entry) {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json";
    input.addEventListener("change", () => {
      const file = input.files && input.files[0];
      if (file) readImportFile(entry, file);
    });
    input.click();
  }

  function readImportFile(entry, file) {
    file
      .text()
      .then((text) => {
        let data = null;
        try {
          data = JSON.parse(text);
        } catch (e) {
          confirmBox("导入失败", "这个文件不是有效的模板文件（JSON 解析失败）。", "好", () => {}, true);
          return;
        }
        const list = Array.isArray(data) ? data : data && data.templates;
        if (!Array.isArray(list) || !list.length) {
          confirmBox("导入失败", "文件里没有找到模板数据。", "好", () => {}, true);
          return;
        }
        const n = importList(entry.key, list);
        render(entry);
        const from = data && data.pageName ? `（来自「${data.pageName}」）` : "";
        confirmBox("导入完成", `已导入 ${n} 个模板${from}：同名的覆盖，新的追加在后面。`, "好", () => {}, true);
      })
      .catch(() => {
        confirmBox("导入失败", "读取文件时出错了。", "好", () => {}, true);
      });
  }

  function render(entry) {
    clearTimeout(entry.applyTimer);
    entry.pendingChip = null;
    entry.listEl.textContent = "";
    listOf(entry.key).forEach((tpl, idx) => entry.listEl.appendChild(makeChip(entry, tpl, idx)));

    const add = el("button", "tpl-chip add", "＋ 存为模板");
    add.type = "button";
    add.title = entry.api.saveHint || "把当前的模式与参数存成模板（不存金额）";
    add.addEventListener("click", () => saveCurrent(entry));
    entry.listEl.appendChild(add);
  }

  function makeChip(entry, tpl, idx) {
    const chip = el("button", "tpl-chip" + (entry.activeName === tpl.name ? " active" : ""));
    chip.type = "button";
    chip.title = tpl.name + "（单击套用，双击改名）";

    const nameEl = el("span", "tpl-name", tpl.name);
    const x = el("span", "tpl-x", "✕");
    x.title = "删除模板";
    x.addEventListener("click", (e) => {
      e.stopPropagation(); // 别把删除当成套用
      askRemove(entry, idx);
    });
    chip.append(nameEl, x);

    // 单击套用要等一小会儿：双击改名时不能先把模板（连同旧数字）套上去
    chip.addEventListener("click", () => {
      clearTimeout(entry.applyTimer);
      entry.pendingChip = chip;
      entry.applyTimer = setTimeout(() => {
        if (entry.pendingChip === chip && chip.isConnected) apply(entry, idx);
        entry.pendingChip = null;
      }, 220);
    });
    chip.addEventListener("dblclick", (e) => {
      e.preventDefault();
      clearTimeout(entry.applyTimer);
      entry.pendingChip = null;
      askRename(entry, idx);
    });
    return chip;
  }

  function clearActive(entry) {
    if (!entry.activeName) return;
    entry.activeName = null;
    entry.listEl.querySelectorAll(".tpl-chip").forEach((c) => c.classList.remove("active"));
  }

  /* ---------- 套用 / 保存 / 改名 / 删除 ---------- */
  function apply(entry, idx) {
    const tpl = listOf(entry.key)[idx];
    if (!tpl) return;
    const run = () => {
      try {
        // 深拷贝一份再喂给页面，避免页面改到模板本体
        entry.api.setState(JSON.parse(JSON.stringify(tpl.state)));
      } catch (e) {
        return;
      }
      entry.activeName = tpl.name;
      syncActive(entry); // 只切高亮，不重建 chip —— 重建会让紧接着的双击改名点空
      notifyStateApplied(entry.key);
    };
    // 页面可以插一道确认（如扩展计算：套用会覆盖表格里现有内容）
    if (typeof entry.api.confirmApply === "function") entry.api.confirmApply(tpl.state, run);
    else run();
  }

  /** 按 activeName 同步 chip 高亮 */
  function syncActive(entry) {
    const list = listOf(entry.key);
    const chips = entry.listEl.querySelectorAll(".tpl-chip:not(.add)");
    chips.forEach((chip, i) => {
      chip.classList.toggle("active", !!list[i] && list[i].name === entry.activeName);
    });
  }

  function saveCurrent(entry) {
    if (typeof entry.api.beforeSave === "function" && entry.api.beforeSave() === false) return;
    let state;
    try {
      state = entry.api.getState();
    } catch (e) {
      return;
    }
    if (!state || typeof state !== "object") return;
    const arr = listOf(entry.key);
    // 默认名取第一个没被占用的「模板 N」：删掉中间某个再新建时，arr.length+1 可能撞上已有名字，
    // 而同名保存是覆盖，会把旧模板悄悄替换掉
    let n = 1;
    while (arr.some((t) => t.name === "模板 " + n)) n += 1;
    const dft = "模板 " + n;

    promptName("存为模板", dft, (name) => {
      const snap = JSON.parse(JSON.stringify(state));
      const i = arr.findIndex((t) => t.name === name);
      if (i >= 0) {
        arr[i] = { name, state: snap }; // 同名直接覆盖
      } else {
        if (arr.length >= MAX_PER_PAGE) {
          confirmBox("模板已满", `每页最多保存 ${MAX_PER_PAGE} 个模板，请先删掉不用的。`, "知道了", () => {}, true);
          return;
        }
        arr.push({ name, state: snap });
      }
      entry.activeName = name;
      render(entry);
    });
  }

  function askRename(entry, idx) {
    const arr = listOf(entry.key);
    const tpl = arr[idx];
    if (!tpl) return;
    promptName("重命名模板", tpl.name, (name) => {
      if (name === tpl.name) return;
      const dup = arr.findIndex((t) => t.name === name);
      if (dup >= 0 && dup !== idx) {
        // 新名字撞车：就把原来的那个覆盖掉，避免出现两个同名模板
        arr.splice(dup, 1);
      }
      const i = arr.findIndex((t) => t.name === tpl.name);
      if (i >= 0) arr[i] = { name, state: arr[i].state };
      if (entry.activeName === tpl.name) entry.activeName = name;
      render(entry);
    });
  }

  function askRemove(entry, idx) {
    const arr = listOf(entry.key);
    const tpl = arr[idx];
    if (!tpl) return;
    confirmBox("删除模板", `确定删除模板「${tpl.name}」吗？删除后不能恢复。`, "删除", () => {
      const i = arr.findIndex((t) => t.name === tpl.name);
      if (i >= 0) arr.splice(i, 1);
      if (entry.activeName === tpl.name) entry.activeName = null;
      render(entry);
    });
  }

  /* ---------- 弹窗（复用设置弹窗的遮罩与样式） ---------- */
  function dialog(build) {
    const mask = document.getElementById("modalMask");
    if (!mask) return;
    mask.textContent = "";
    mask.classList.remove("hidden");

    const dlg = el("div", "prompt-dialog");

    function close() {
      mask.classList.add("hidden");
      mask.textContent = "";
      document.removeEventListener("keydown", onKeydown);
    }
    function onKeydown(e) {
      if (e.isComposing || e.keyCode === 229) return; // 输入法正在选字，Esc 是给输入法的
      if (e.key === "Escape") close();
    }
    document.addEventListener("keydown", onKeydown);

    build(dlg, close);
    mask.appendChild(dlg);
  }

  function promptName(title, defaultValue, onSubmit) {
    let inputEl = null;
    dialog((dlg, close) => {
      dlg.appendChild(el("div", "page-title", title));

      const row = el("div", "row");
      row.appendChild(el("span", "row-title", "模板名称"));
      inputEl = el("input", "input");
      inputEl.type = "text";
      inputEl.value = defaultValue;
      inputEl.maxLength = NAME_MAX;
      inputEl.placeholder = "如 保安-差额 3%";
      row.appendChild(inputEl);
      dlg.appendChild(row);

      const btns = el("div", "dialog-btns");
      const bCancel = el("button", "btn-plain", "取消");
      bCancel.type = "button";
      bCancel.addEventListener("click", close);
      const bOk = el("button", "btn-wide", "确定");
      bOk.type = "button";
      bOk.style.height = "42px";
      bOk.style.fontSize = "14px";
      bOk.addEventListener("click", submit);
      btns.append(bCancel, bOk);
      dlg.appendChild(btns);

      function submit() {
        const v = inputEl.value.trim().slice(0, NAME_MAX);
        if (!v) {
          inputEl.focus();
          return; // 名称不能为空
        }
        close();
        onSubmit(v);
      }

      inputEl.addEventListener("keydown", (e) => {
        // 输入法选字时的回车不能当成「确定」，否则中文名字会没打完就提交
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter") {
          e.preventDefault();
          submit();
        }
      });
      setTimeout(() => {
        inputEl.focus();
        inputEl.select();
      }, 0);
    });
  }

  function confirmBox(title, message, okText, onOk, okOnly) {
    dialog((dlg, close) => {
      dlg.appendChild(el("div", "page-title", title));

      const msg = el("div", "formula", message);
      msg.style.fontSize = "13px";
      msg.style.color = "var(--text-muted)";
      dlg.appendChild(msg);

      const btns = el("div", "dialog-btns");
      const bOk = el("button", "btn-wide", okText);
      bOk.type = "button";
      bOk.style.height = "42px";
      bOk.style.fontSize = "14px";
      // 确认只走这一条路：按钮点击和回车都从这里进，免得回车先触发原生 click 再跑一次
      const submit = () => {
        close();
        onOk();
      };
      bOk.addEventListener("click", submit);
      let bCancel = null;
      if (!okOnly) {
        bCancel = el("button", "btn-plain", "取消");
        bCancel.type = "button";
        bCancel.addEventListener("click", close);
        btns.appendChild(bCancel);
      }
      btns.appendChild(bOk);
      dlg.appendChild(btns);

      // 回车＝确定（弹窗里没有输入框，整块都能接；Esc 仍由 dialog() 关掉）
      dlg.addEventListener("keydown", (e) => {
        if (e.isComposing || e.keyCode === 229) return; // 输入法选字中的回车不算
        if (e.key !== "Enter") return;
        // 焦点在「取消」上时回车＝取消，交给按钮自己的 click，别抢
        if (bCancel && e.target === bCancel) return;
        e.preventDefault();
        submit();
      });
      // 打开就把确定键聚焦：回车直接能用，Tab 也能在两个按钮之间切
      setTimeout(() => {
        try {
          bOk.focus();
        } catch (err) {
          /* 忽略 */
        }
      }, 0);
    });
  }

  return { load, setDefaults, getAll, attach, confirm: confirmBox };
})();
