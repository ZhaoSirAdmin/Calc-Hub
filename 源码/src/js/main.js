/* 主程序：无边框窗口、左侧导航与页面切换、四边四角缩放、设置保存/恢复
   （对应 Python 版 main.py） */
"use strict";

(function () {
  const el = App.util.el;

  // 默认模块顺序：[key, 是否显示]（批量混合运算页＝「自定义计算」，排在最后）
  const DEFAULT_NAV = [
    ["tax", true],
    ["security", true],
    ["cost", true],
    ["income_tax", true],
    ["score", true],
    ["sheet", true],
    ["general", true],
  ];

  // 导航顺序版本号：DEFAULT_NAV 调整顺序 / 改名时才 +1（会让老设置按新默认顺序重排一次）。
  // 只是删模块不用 +1：旧 nav 里不认识的 key 会被过滤掉，用户自己排的顺序仍然保留。
  const NAV_VERSION = 3;

  const PAGE_REGISTRY = {
    tax: { name: "税务计算", page: App.Pages.tax },
    security: { name: "保安公司", page: App.Pages.security },
    cost: { name: "成本测算", page: App.Pages.cost, wide: true },
    income_tax: { name: "个税计算", page: App.Pages.incomeTax },
    score: { name: "得分计算", page: App.Pages.score },
    sheet: { name: "扩展计算", page: App.Pages.sheet, fill: true },
    general: { name: "自定义计算", page: App.Pages.general },
  };
  // 拥有状态保存的模块（金额类临时数据不保存）
  const STATEFUL_KEYS = ["tax", "security", "cost", "income_tax", "score", "sheet"];

  const stackEl = document.getElementById("stack");
  const navEl = document.getElementById("nav");

  let navConfig = [];
  let navButtons = [];
  const holders = {}; // key -> 页面滚动容器
  let settingsData = {};

  const tauriWindow =
    window.__TAURI__ && window.__TAURI__.window ? window.__TAURI__.window.getCurrentWindow() : null;
  const tauriCore = window.__TAURI__ && window.__TAURI__.core ? window.__TAURI__.core : null;
  const tauriEvent = window.__TAURI__ && window.__TAURI__.event ? window.__TAURI__.event : null;

  // 独立模块窗口：label = module-<key>；浏览器预览用 ?module=<key>
  const winLabel = tauriWindow && tauriWindow.label ? String(tauriWindow.label) : "";
  const queryKey = (() => {
    try {
      return new URLSearchParams(location.search).get("module") || "";
    } catch (e) {
      return "";
    }
  })();
  const standaloneKey = winLabel.startsWith("module-")
    ? winLabel.slice("module-".length)
    : (!tauriWindow ? queryKey : "");
  const standalone = !!(standaloneKey && PAGE_REGISTRY[standaloneKey]);
  let tearOffEnabled = true;
  let exportDirSetting = "";
  let navDrag = null;
  let navDragGuardUntil = 0;

  // 主窗口 ↔ 独立窗口的当前数据同步（只在内存里，不写 data）
  let applyingRemote = false;
  let draftTimer = 0;
  const lastDraftJson = {};
  let lastTemplatesJson = "";

  if (standalone) {
    document.body.classList.add("standalone");
    const titleEl = document.querySelector(".tb-title");
    if (titleEl) titleEl.textContent = "智能计算器 · " + PAGE_REGISTRY[standaloneKey].name;
    document.title = "智能计算器 · " + PAGE_REGISTRY[standaloneKey].name;
  }

  /* ---------- 页面装配 ---------- */
  function buildPages() {
    const keys = standalone ? [standaloneKey] : Object.keys(PAGE_REGISTRY);
    for (const key of keys) {
      const scroll = el("div", "page-scroll hidden");
      const base = PAGE_REGISTRY[key].fill ? "page fill" : "page";
      const pageEl = el("div", base + (PAGE_REGISTRY[key].wide ? " wide" : ""));
      PAGE_REGISTRY[key].page.build(pageEl);
      scroll.appendChild(pageEl);
      stackEl.appendChild(scroll);
      holders[key] = scroll;
    }
  }

  function visibleKeys() {
    return navConfig.filter(([, v]) => v).map(([k]) => k);
  }

  /* ---------- 主窗口 ↔ 独立窗口：当前计算数据同步 ---------- */
  function canSync() {
    return !!(tauriCore && tauriEvent && winLabel);
  }

  function syncSource() {
    return winLabel || "main";
  }

  function pageDraftState(key) {
    const page = PAGE_REGISTRY[key] && PAGE_REGISTRY[key].page;
    if (!page || typeof page.getDraftState !== "function") return null;
    try {
      const data = page.getDraftState();
      return data && typeof data === "object" ? data : null;
    } catch (e) {
      return null;
    }
  }

  function applyPageDraft(key, data) {
    const page = PAGE_REGISTRY[key] && PAGE_REGISTRY[key].page;
    if (!page || typeof page.setDraftState !== "function") return false;
    applyingRemote = true;
    try {
      page.setDraftState(data);
      return true;
    } catch (e) {
      return false;
    } finally {
      applyingRemote = false;
    }
  }

  async function publishDraftNow(key) {
    if (!canSync() || applyingRemote) return;
    const target = key || (standalone ? standaloneKey : activeKey());
    if (!target || !PAGE_REGISTRY[target]) return;
    const data = pageDraftState(target);
    if (!data) return;
    let json = "";
    try {
      json = JSON.stringify(data);
    } catch (e) {
      return;
    }
    if (lastDraftJson[target] === json) return;
    try {
      await tauriCore.invoke("set_draft_state", {
        key: target,
        data,
        source: syncSource(),
      });
      lastDraftJson[target] = json;
    } catch (e) {
      /* 同步失败不打扰计算；本窗口数据仍然可用 */
    }
  }

  async function publishTemplatesNow() {
    if (!canSync() || applyingRemote) return;
    const data = App.templates.getAll();
    const json = JSON.stringify(data);
    if (json === lastTemplatesJson) return;
    try {
      await tauriCore.invoke("set_draft_state", {
        key: "__templates__",
        data,
        source: syncSource(),
      });
      lastTemplatesJson = json;
    } catch (e) {
      /* 忽略：模板仍会随设置落盘 */
    }
  }

  function scheduleDraftSync() {
    if (!canSync() || applyingRemote) return;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      draftTimer = 0;
      const key = standalone ? standaloneKey : activeKey();
      if (key) publishDraftNow(key);
      publishTemplatesNow();
    }, 180);
  }

  async function pullDraft(key) {
    if (!canSync()) return null;
    try {
      const value = await tauriCore.invoke("get_draft_state", { key });
      return value && typeof value === "object" ? value : null;
    } catch (e) {
      return null;
    }
  }

  async function pullDraftWithRetry(key) {
    for (let i = 0; i < 10; i++) {
      const value = await pullDraft(key);
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 160));
    }
    return null;
  }

  function onRemoteDraft(payload) {
    if (!payload || !payload.key || payload.source === syncSource()) return;
    if (payload.key === "__templates__") {
      if (!payload.data || typeof payload.data !== "object") return;
      applyingRemote = true;
      try {
        App.templates.load(payload.data);
        lastTemplatesJson = JSON.stringify(App.templates.getAll());
      } finally {
        applyingRemote = false;
      }
      if (!standalone) scheduleAutoSave();
      return;
    }
    if (!PAGE_REGISTRY[payload.key]) return;
    if (standalone && payload.key !== standaloneKey) return;
    if (!payload.data || typeof payload.data !== "object") return;
    if (!applyPageDraft(payload.key, payload.data)) return;
    lastDraftJson[payload.key] = JSON.stringify(payload.data);
    // 主窗口负责把独立窗口改过的设置项（税率、对齐方式等）和输入草稿落盘
    if (!standalone) {
      scheduleAutoSave();
      scheduleDraftSave();
    }
  }

  async function flushDraftSync() {
    if (!canSync()) return;
    clearTimeout(draftTimer);
    draftTimer = 0;
    const key = standalone ? standaloneKey : activeKey();
    if (key) await publishDraftNow(key);
    await publishTemplatesNow();
  }

  /* ---------- 各页输入的实时落盘（settings/draft.json）----------
     内存同步只让独立窗口跟上，重启就没了；这里再把当前输入防抖写盘，
     关窗 / 切后台时补一次，重启后按草稿恢复。只有主窗口写盘。 */
  const DRAFT_SAVE_DELAY = 700;
  let draftSaveTimer = 0;
  let lastSavedDraftJson = "";
  // 写盘请求排队执行：同一时刻只有一个在飞，后来的排在它后面。
  // 这样关窗时 await 到的一定是「最后一次改动」已经写完，而不是拿到一个提前返回的 promise。
  let draftSaveChain = Promise.resolve();

  function buildDraftSnapshot() {
    const pages = {};
    for (const key of Object.keys(PAGE_REGISTRY)) {
      const data = pageDraftState(key);
      if (data) pages[key] = data;
    }
    return { version: 1, pages };
  }

  function scheduleDraftSave() {
    if (standalone) return; // 独立窗口只镜像主窗口，写盘交给主窗口，避免互相覆盖
    clearTimeout(draftSaveTimer);
    draftSaveTimer = setTimeout(() => {
      draftSaveTimer = 0;
      flushDraftSave();
    }, DRAFT_SAVE_DELAY);
  }

  async function writeDraftOnce() {
    if (standalone) return;
    const snapshot = buildDraftSnapshot();
    let json = "";
    try {
      json = JSON.stringify(snapshot);
    } catch (e) {
      return;
    }
    if (!json || json === lastSavedDraftJson) return; // 内容没变不重复写盘
    try {
      const ok = await App.storage.saveDraft(snapshot);
      if (ok !== false) lastSavedDraftJson = json;
    } catch (e) {
      /* 写盘失败不打扰计算；下一次输入还会再试 */
    }
  }

  /** 立即落盘一次（排队）；返回的 promise 在这一次真正写完（或确认无需写）后 resolve */
  function flushDraftSave() {
    clearTimeout(draftSaveTimer);
    draftSaveTimer = 0;
    if (standalone) return Promise.resolve();
    draftSaveChain = draftSaveChain.then(writeDraftOnce, writeDraftOnce);
    return draftSaveChain;
  }

  /** 启动时把上次退出前的输入套回来；settings 里的设置项先恢复，草稿后套用所以优先 */
  async function restoreDraft() {
    if (standalone) return;
    let saved = null;
    try {
      saved = await App.storage.loadDraft();
    } catch (e) {
      return;
    }
    const pages = saved && typeof saved === "object" ? saved.pages : null;
    if (!pages || typeof pages !== "object") return;
    for (const key of Object.keys(pages)) {
      if (!PAGE_REGISTRY[key]) continue;
      const data = pages[key];
      if (!data || typeof data !== "object") continue;
      if (applyPageDraft(key, data)) {
        try {
          lastDraftJson[key] = JSON.stringify(data);
        } catch (e) {
          /* 忽略 */
        }
      }
    }
    try {
      lastSavedDraftJson = JSON.stringify(buildDraftSnapshot());
    } catch (e) {
      lastSavedDraftJson = "";
    }
  }

  function initDraftSave() {
    if (standalone) return;
    document.addEventListener("input", scheduleDraftSave, true);
    document.addEventListener("change", scheduleDraftSave, true);
    document.addEventListener("click", scheduleDraftSave, true);
    // 恢复默认 / 套用模板是代码直接改状态，不触发 input：由页面广播事件补一次
    document.addEventListener("page-state-applied", scheduleDraftSave, true);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) flushDraftSave();
    });
    window.addEventListener("pagehide", () => {
      flushDraftSave();
    });
  }

  async function initDraftSync() {
    if (!canSync()) return;
    if (tauriEvent && typeof tauriEvent.listen === "function") {
      try {
        await tauriEvent.listen("draft-state", (event) => onRemoteDraft(event.payload));
      } catch (e) {
        /* 事件权限异常时保持单窗口可用 */
      }
    }

    if (standalone) {
      // 独立窗口打开时先拿主窗口当前值，再开始接收后续变化
      pullDraftWithRetry(standaloneKey).then((data) => {
        if (data && applyPageDraft(standaloneKey, data)) {
          lastDraftJson[standaloneKey] = JSON.stringify(data);
        }
      });
      pullDraft("__templates__").then((data) => {
        if (!data) return;
        applyingRemote = true;
        try {
          App.templates.load(data);
          lastTemplatesJson = JSON.stringify(App.templates.getAll());
        } finally {
          applyingRemote = false;
        }
      });
    } else {
      // 主窗口把各页当前值发布到内存，独立窗口随时可以拉到
      Object.keys(PAGE_REGISTRY).forEach((key) => publishDraftNow(key));
      publishTemplatesNow();
    }

    document.addEventListener("input", scheduleDraftSync, true);
    document.addEventListener("change", scheduleDraftSync, true);
    document.addEventListener("click", scheduleDraftSync, true);
    // 页面代码直接改状态（套用模板、粘贴一片单元格）时不会触发 input，
    // 靠这个事件把独立窗口的改动同步过去
    document.addEventListener("page-state-applied", scheduleDraftSync, true);
    window.addEventListener("pagehide", () => {
      clearTimeout(draftTimer);
      flushDraftSync();
    });
  }

  /** 出厂默认状态：页面刚 build 完、还没套用存档时的 getState()。
      模板条的「恢复默认」用它把各页设置还原（金额是临时数据，本来就不在 getState 里） */
  function captureDefaults() {
    const map = {};
    const keys = standalone ? [standaloneKey] : STATEFUL_KEYS;
    for (const key of keys) {
      if (!STATEFUL_KEYS.includes(key)) continue;
      try {
        const page = PAGE_REGISTRY[key].page;
        // 模板的「恢复默认」需要完整默认值；settings 只存设置项
        map[key] = page.getTemplateState ? page.getTemplateState() : page.getState();
      } catch (e) {
        /* 取不到就跳过这一页，不要影响启动 */
      }
    }
    App.templates.setDefaults(map);
  }

  function selectNav(idx) {
    navButtons.forEach((b, i) => b.classList.toggle("active", i === idx));
    const key = visibleKeys()[idx];
    for (const [k, holder] of Object.entries(holders)) {
      holder.classList.toggle("hidden", k !== key);
    }
    const page = PAGE_REGISTRY[key] && PAGE_REGISTRY[key].page;
    if (page && page.onShow) page.onShow();
  }

  /* ---------- 导航配置（模块排序 / 隐藏） ---------- */
  async function loadNavConfig() {
    settingsData = (await App.storage.loadSettings()) || {};
    tearOffEnabled = settingsData.standaloneWindows !== false;
    exportDirSetting = typeof settingsData.exportDir === "string" ? settingsData.exportDir : "";
    App.storage.setExportDir(exportDirSetting);
    if (standalone) {
      navConfig = [[standaloneKey, true]];
      return;
    }
    const cfg = settingsData.nav;
    const saved = [];
    const savedVis = new Map(); // key -> 用户勾选的显示/隐藏
    if (Array.isArray(cfg)) {
      const seen = new Set();
      for (const item of cfg) {
        if (Array.isArray(item) && item.length === 2 && PAGE_REGISTRY[item[0]] && !seen.has(item[0])) {
          saved.push([item[0], !!item[1]]);
          seen.add(item[0]);
          savedVis.set(item[0], !!item[1]);
        }
      }
    }
    let valid;
    if (saved.length && settingsData.navVersion === NAV_VERSION) {
      // 顺序是用户自己在设置里排的，原样沿用；新增的模块补到末尾
      valid = saved;
      for (const [key, vis] of DEFAULT_NAV) {
        if (!savedVis.has(key)) valid.push([key, vis]);
      }
    } else {
      // 首次运行，或默认顺序已升级（改名 / 换位）：按新默认顺序排，
      // 但保留用户勾选过的显示/隐藏，不让「重排」顺手把隐藏的模块显示出来
      valid = DEFAULT_NAV.map(([key, vis]) => [key, savedVis.has(key) ? savedVis.get(key) : vis]);
    }
    navConfig = valid.some(([, v]) => v) ? valid : DEFAULT_NAV.map((p) => p.slice());
  }

  /** 当前选中的模块 key（保存设置前后用它把用户留在原页面） */
  function activeKey() {
    const i = navButtons.findIndex((b) => b.classList.contains("active"));
    return i >= 0 ? visibleKeys()[i] || null : null;
  }

  function applyTearOffToNav() {
    const on = tearOffEnabled && !standalone;
    navButtons.forEach((b) => {
      b.title = on ? "点击切换；按住拖出窗口或双击可独立打开" : "点击切换";
    });
  }

  function dragLeftWindow(e) {
    const sx = Number(e.screenX);
    const sy = Number(e.screenY);
    if (!Number.isFinite(sx) || !Number.isFinite(sy)) return false;
    const left = window.screenX;
    const top = window.screenY;
    return sx < left || sy < top || sx > left + window.outerWidth || sy > top + window.outerHeight;
  }

  function createNavGhost(text) {
    const ghost = el("div", "nav-tear-ghost", text);
    document.body.appendChild(ghost);
    return ghost;
  }

  function moveNavGhost(ghost, x, y) {
    if (!ghost) return;
    ghost.style.left = x + 12 + "px";
    ghost.style.top = y + 12 + "px";
  }

  function removeNavGhost(ghost) {
    if (ghost && ghost.parentNode) ghost.parentNode.removeChild(ghost);
  }

  function finishNavTearOff(open) {
    const drag = navDrag;
    if (!drag) return;
    drag.cleanup();
    drag.btn.classList.remove("tearing");
    document.body.classList.remove("nav-tearing");
    removeNavGhost(drag.ghost);
    navDrag = null;
    if (drag.active) navDragGuardUntil = Date.now() + 250;
    if (open && drag.active && tearOffEnabled && !standalone) {
      App.storage.openModuleWindow(drag.key);
    }
  }

  function startNavTearOff(btn, key, e) {
    if (!tearOffEnabled || standalone || e.button !== 0 || navDrag) return;
    const drag = { key, btn, startX: e.clientX, startY: e.clientY, active: false, ghost: null };
    navDrag = drag;

    const onMove = (ev) => {
      if (navDrag !== drag) return;
      if (!drag.active) {
        if (Math.abs(ev.clientX - drag.startX) < 6 && Math.abs(ev.clientY - drag.startY) < 6) return;
        drag.active = true;
        btn.classList.add("tearing");
        document.body.classList.add("nav-tearing");
        drag.ghost = createNavGhost(PAGE_REGISTRY[key].name);
        // 兜底：WebView 里鼠标移出窗口后可能收不到 mousemove/mouseleave，轮询系统光标
        if (tauriWindow && tauriWindow.cursorPosition && tauriWindow.outerPosition && tauriWindow.outerSize) {
          drag.poll = setInterval(async () => {
            if (navDrag !== drag || !drag.active) return;
            try {
              // 光标和窗口都用物理坐标，避免 125% / 150% 缩放下算错边界
              const [cursor, pos, size] = await Promise.all([
                tauriWindow.cursorPosition(),
                tauriWindow.outerPosition(),
                tauriWindow.outerSize(),
              ]);
              if (
                cursor.x < pos.x || cursor.y < pos.y ||
                cursor.x > pos.x + size.width || cursor.y > pos.y + size.height
              ) {
                finishNavTearOff(true);
              }
            } catch (e) {
              /* 取不到光标位置就继续靠鼠标事件 */
            }
          }, 100);
        }
      }
      moveNavGhost(drag.ghost, ev.clientX, ev.clientY);
      if (
        ev.clientX < 0 || ev.clientY < 0 ||
        ev.clientX > window.innerWidth || ev.clientY > window.innerHeight ||
        dragLeftWindow(ev)
      ) {
        finishNavTearOff(true);
      }
    };

    const onUp = (ev) => {
      if (navDrag !== drag) return;
      const outside =
        ev.clientX < 0 || ev.clientY < 0 ||
        ev.clientX > window.innerWidth || ev.clientY > window.innerHeight ||
        dragLeftWindow(ev);
      finishNavTearOff(drag.active && outside);
    };

    const onLeave = () => {
      if (navDrag !== drag) return;
      finishNavTearOff(drag.active);
    };

    drag.cleanup = () => {
      if (drag.poll) clearInterval(drag.poll);
      document.removeEventListener("mousemove", onMove, true);
      document.removeEventListener("mouseup", onUp, true);
      document.documentElement.removeEventListener("mouseleave", onLeave, true);
    };
    document.addEventListener("mousemove", onMove, true);
    document.addEventListener("mouseup", onUp, true);
    document.documentElement.addEventListener("mouseleave", onLeave, true);
  }

  function buildNav(preferKey) {
    navEl.textContent = "";
    navButtons = [];
    visibleKeys().forEach((key, idx) => {
      const b = el("button", "nav-btn", PAGE_REGISTRY[key].name);
      b.type = "button";
      b.dataset.key = key;
      b.addEventListener("click", () => {
        if (Date.now() < navDragGuardUntil) return;
        selectNav(idx);
      });
      b.addEventListener("mousedown", (e) => startNavTearOff(b, key, e));
      b.addEventListener("dblclick", () => {
        if (!tearOffEnabled || standalone) return;
        App.storage.openModuleWindow(key);
      });
      navEl.appendChild(b);
      navButtons.push(b);
    });
    applyTearOffToNav();
    // 优先回到原来的页面；该页被隐藏时退回第一个可见模块
    const idx = preferKey ? visibleKeys().indexOf(preferKey) : -1;
    if (navButtons.length) selectNav(idx >= 0 ? idx : 0);
  }

  function buildSettingsObject() {
    const s = {};
    for (const key of STATEFUL_KEYS) {
      try {
        s[key] = PAGE_REGISTRY[key].page.getState();
      } catch (e) {
        // 单个模块取状态失败时沿用上次读到的内容，别让整次保存落空
        s[key] = (settingsData && settingsData[key]) || {};
      }
    }
    s.nav = navConfig.map(([k, v]) => [k, v]);
    s.navVersion = NAV_VERSION; // 记住这份顺序是用哪版默认规则排的
    s.standaloneWindows = tearOffEnabled;
    s.exportDir = exportDirSetting;
    s.templates = App.templates.getAll(); // 各页存下的公式模板（只存配置，不存金额）
    return s;
  }

  function openSettings() {
    const modules = navConfig.map(([key, vis]) => ({
      key,
      name: PAGE_REGISTRY[key].name,
      visible: vis,
    }));
    App.openSettingsDialog(
      modules,
      (result) => {
        if (result && result.length) {
          const keep = activeKey();
          navConfig = result;
          buildNav(keep); // 保存设置后留在原页面，别跳回第一个模块
          saveAllSettings(); // 走统一入口，顺带更新 lastSavedJson，避免紧接着的自动保存又写一遍
        }
      },
      {
        enabled: tearOffEnabled,
        onStandaloneChange: (enabled) => {
          tearOffEnabled = !!enabled;
          applyTearOffToNav();
          saveAllSettings();
        },
        exportDir: exportDirSetting,
        onExportDirChange: (dir) => {
          exportDirSetting = typeof dir === "string" ? dir : "";
          App.storage.setExportDir(exportDirSetting);
          saveAllSettings();
        },
      }
    );
  }

  /* ---------- 本地设置保存 / 恢复 ---------- */
  function restoreSettings() {
    const keys = standalone ? [standaloneKey] : STATEFUL_KEYS;
    for (const key of keys) {
      if (!STATEFUL_KEYS.includes(key)) continue;
      try {
        const st = settingsData[key];
        if (st && typeof st === "object") PAGE_REGISTRY[key].page.setState(st);
      } catch (e) {
        /* 单个模块恢复失败不影响其他模块 */
      }
    }
  }

  async function saveAllSettings() {
    clearTimeout(autoSaveTimer); // 关窗前不再等防抖
    settingsSaveChain = settingsSaveChain.then(writeSettingsOnce, writeSettingsOnce);
    return settingsSaveChain;
  }

  /* ---------- 自动保存（防抖）----------
     以前只在「关窗」时才写盘：中途崩溃、任务管理器强杀、断电就等于全丢。
     现在任何输入/点击后 0.4 秒自动落盘一次，关窗时再补一次。
     写盘同样排队：关窗时 await 到的是最后一次改动确实写完，而不是被提前返回。 */
  const AUTOSAVE_DELAY = 400;
  let autoSaveTimer = 0;
  let lastSavedJson = ""; // 内容没变就不重复写盘
  let settingsSaveChain = Promise.resolve();

  function scheduleAutoSave() {
    clearTimeout(autoSaveTimer);
    autoSaveTimer = setTimeout(() => {
      autoSaveTimer = 0;
      flushAutoSave();
    }, AUTOSAVE_DELAY);
  }

  async function writeSettingsOnce() {
    const snapshot = buildSettingsObject();
    let json = "";
    try {
      json = JSON.stringify(snapshot);
    } catch (e) {
      return;
    }
    if (!json || json === lastSavedJson) return; // 与上次落盘内容一致，无需再写
    try {
      const ok = await App.storage.saveSettings(snapshot);
      if (ok !== false) {
        lastSavedJson = json;
        settingsData = snapshot;
      }
    } catch (e) {
      /* 自动保存失败不打扰用户，关窗时还会再存一次 */
    }
  }

  /** 立即落盘一次（排队）；返回的 promise 在这一次真正写完（或确认无需写）后 resolve */
  function flushAutoSave() {
    clearTimeout(autoSaveTimer);
    autoSaveTimer = 0;
    settingsSaveChain = settingsSaveChain.then(writeSettingsOnce, writeSettingsOnce);
    return settingsSaveChain;
  }

  function initAutoSave() {
    // 独立模块窗口只做计算/导出，不写主设置，避免多窗口互相覆盖
    if (standalone) return;
    document.addEventListener("input", scheduleAutoSave, true);
    document.addEventListener("change", scheduleAutoSave, true);
    document.addEventListener("click", scheduleAutoSave, true);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) flushAutoSave();
    });
    window.addEventListener("pagehide", () => {
      flushAutoSave();
    });
  }

  /* ---------- 窗口控制 ---------- */
  function initWindowControls() {
    document.getElementById("dotMin").addEventListener("click", () => {
      if (tauriWindow) tauriWindow.minimize();
    });

    document.getElementById("dotMax").addEventListener("click", async () => {
      if (!tauriWindow) return;
      if (await tauriWindow.isMaximized()) await tauriWindow.unmaximize();
      else await tauriWindow.maximize();
    });

    document.getElementById("dotClose").addEventListener("click", () => {
      if (tauriWindow) tauriWindow.close();
    });

    const pinBtn = document.getElementById("btnPin");
    pinBtn.addEventListener("click", async () => {
      if (!tauriWindow) return;
      const on = await tauriWindow.isAlwaysOnTop();
      await tauriWindow.setAlwaysOnTop(!on);
      pinBtn.classList.toggle("checked", !on);
    });

    document.getElementById("btnSettings").addEventListener("click", openSettings);
  }

  /* ---------- 最大化时去掉窗口圆角 ---------- */
  function initMaximizeSync() {
    if (!tauriWindow) return;
    const shell = document.querySelector(".main-card");
    if (!shell) return;
    const sync = async () => {
      try {
        const max = await tauriWindow.isMaximized();
        shell.dataset.maximized = max ? "true" : "false";
        document.body.dataset.maximized = max ? "true" : "false";
      } catch (e) {
        /* 取不到就维持原样 */
      }
    };
    sync();
    if (tauriWindow.onResized) tauriWindow.onResized(sync);
  }

  /* ---------- 窗口位置记忆 ---------- */
  async function restoreWindowState() {
    if (!tauriWindow || standalone) return;
    let saved = null;
    try {
      saved = await App.storage.loadWindowState();
    } catch (e) {
      return;
    }
    if (!saved || typeof saved !== "object") return;
    const x = Number(saved.x);
    const y = Number(saved.y);
    const w = Number(saved.w);
    const h = Number(saved.h);
    if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return;
    const api = window.__TAURI__ && window.__TAURI__.window;
    if (!api) return;

    const aw = window.screen.availWidth;
    const ah = window.screen.availHeight;
    // availLeft / availTop 是主屏可用区左上角：主屏不一定从 0,0 开始（副屏摆左边时就是负的），
    // 只拿 0 当边界会把合法的位置判成「跑到屏幕外」，每次启动都被掰回中间
    const ax = Number.isFinite(window.screen.availLeft) ? window.screen.availLeft : 0;
    const ay = Number.isFinite(window.screen.availTop) ? window.screen.availTop : 0;
    const W = Math.min(w, Math.round(aw * 0.95));
    const H = Math.min(h, Math.round(ah * 0.95));
    const size = api.LogicalSize ? new api.LogicalSize(W, H) : { type: "Logical", width: W, height: H };
    const pos = api.LogicalPosition ? new api.LogicalPosition(x, y) : { type: "Logical", x, y };
    try {
      await tauriWindow.setSize(size);
      const outside = x < ax || y < ay || x + W > ax + aw || y + H > ay + ah;
      if (outside) await tauriWindow.center();
      else await tauriWindow.setPosition(pos);
    } catch (e) {
      /* 恢复失败就保持配置里的居中 */
    }
  }

  async function saveWindowStateBeforeClose() {
    if (!tauriWindow) return;
    try {
      if (tauriWindow.isMaximized && (await tauriWindow.isMaximized())) return;
      if (tauriWindow.isMinimized && (await tauriWindow.isMinimized())) return;
      const x = Math.round(window.screenX);
      const y = Math.round(window.screenY);
      const w = Math.round(window.outerWidth);
      const h = Math.round(window.outerHeight);
      if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return;
      await App.storage.saveWindowState({ x, y, w, h });
    } catch (e) {
      /* 记不住窗口位置不影响关闭 */
    }
  }

  /* ---------- 关闭前保存（对应 Python 版 closeEvent） ---------- */
  /** 等待一件事，最多等 ms 毫秒：写盘卡住时不能让「关闭」按钮变成死的 */
  function withTimeout(promise, ms) {
    return Promise.race([promise, new Promise((resolve) => setTimeout(resolve, ms))]);
  }

  async function initCloseHandler() {
    if (!tauriWindow || !tauriWindow.onCloseRequested) return;
    await tauriWindow.onCloseRequested(async (event) => {
      event.preventDefault();
      if (standalone) {
        await withTimeout(flushDraftSync(), 2000);
        await tauriWindow.destroy();
        return;
      }
      // 依次：同步给独立窗口、草稿落盘、设置落盘、记窗口位置；整体最多等 4 秒
      const saving = (async () => {
        await flushDraftSync();
        await flushDraftSave();
        await saveAllSettings();
        await saveWindowStateBeforeClose();
      })();
      await withTimeout(saving, 4000);
      try {
        await App.storage.quitApp();
      } catch (e) {
        await tauriWindow.destroy();
      }
    });
  }

  /* ---------- 无边框窗口缩放（四条边与四角均可拖拽） ---------- */
  function initResize() {
    if (!tauriWindow || !tauriWindow.startResizeDragging) return;
    const EDGE = 8; // 与 Python 版一致：贴近窗口边缘 8px 内生效

    let resizing = false;

    function edgeAt(x, y) {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const hh = x <= EDGE ? 1 : x >= w - EDGE ? 2 : 0;
      const vv = y <= EDGE ? 1 : y >= h - EDGE ? 2 : 0;
      return [hh, vv];
    }

    function cursorFor([hh, vv]) {
      if (hh && vv) return hh === vv ? "nwse-resize" : "nesw-resize";
      if (hh) return "ew-resize";
      return "ns-resize";
    }

    function dirFor([hh, vv]) {
      if (hh && vv) {
        if (hh === 1) return vv === 1 ? "NorthWest" : "SouthWest";
        return vv === 1 ? "NorthEast" : "SouthEast";
      }
      if (hh) return hh === 1 ? "West" : "East";
      return vv === 1 ? "North" : "South";
    }

    document.addEventListener("mousemove", (e) => {
      if (resizing) return;
      const edge = edgeAt(e.clientX, e.clientY);
      document.body.style.cursor = edge[0] || edge[1] ? cursorFor(edge) : "";
    });

    document.addEventListener(
      "mousedown",
      (e) => {
        if (e.button !== 0) return;
        const edge = edgeAt(e.clientX, e.clientY);
        if (edge[0] || edge[1]) {
          e.preventDefault();
          resizing = true;
          tauriWindow.startResizeDragging(dirFor(edge)).finally(() => {
            resizing = false;
          });
        }
      },
      true
    );
  }

  /* ---------- 启动 ---------- */
  async function bootstrap() {
    // 先读设置：模板条要在页面构建时就带上已存的模板，所以这里必须早于 buildPages
    await loadNavConfig();
    App.templates.load(settingsData.templates);
    buildPages();
    captureDefaults(); // 必须在 restoreSettings 之前：先拿到出厂默认，再套用存档
    initWindowControls();
    initResize();
    initMaximizeSync();
    await initCloseHandler();
    initAutoSave();
    buildNav();
    restoreSettings();
    if (!standalone) {
      // 设置项先套用，再把上次退出前的输入草稿套回来（草稿更新，优先）
      await restoreDraft();
      // 默认顺序升级后（老设置文件里还是旧顺序）立刻按新顺序落盘一次，
      // 之后用户再在设置里排序就按用户自己的来
      if (settingsData.navVersion !== NAV_VERSION) await saveAllSettings();
    } else if (PAGE_REGISTRY[standaloneKey].page.load) {
      await PAGE_REGISTRY[standaloneKey].page.load();
    }
    initDraftSync();
    initDraftSave();
    // 恢复备份后前端是自己 reload 的：把「恢复到哪一份」的提示带过来（只在本次会话有效）
    try {
      const restored = sessionStorage.getItem("smartcalc.restored");
      if (restored) {
        sessionStorage.removeItem("smartcalc.restored");
        App.util.toast(`已恢复到 ${restored} 的备份`);
      }
    } catch (e) {
      /* 隐私模式拿不到 sessionStorage，少一句提示而已 */
    }
    // 窗口配置为 visible:false，前端装配完再恢复位置并显示，避免白屏闪一下
    await restoreWindowState();
    if (tauriWindow && tauriWindow.show) {
      requestAnimationFrame(() => {
        tauriWindow.show().catch(() => {});
        if (standalone && tauriWindow.setFocus) tauriWindow.setFocus().catch(() => {});
      });
    }
  }

  // 3 秒兜底：初始化异常或隐藏窗口里 rAF 不触发时，也要把窗口显示出来
  setTimeout(() => {
    if (tauriWindow && tauriWindow.show) tauriWindow.show().catch(() => {});
  }, 3000);

  bootstrap().catch((e) => {
    console.error("[boot] 初始化失败", e);
    if (tauriWindow && tauriWindow.show) tauriWindow.show().catch(() => {});
    App.util.toast("初始化失败：" + ((e && e.message) || e), "error");
  });
})();
