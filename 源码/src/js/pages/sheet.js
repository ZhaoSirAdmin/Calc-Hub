/* 扩展计算页（Excel 式表格）：
   第一行为抬头行，其余单元格可直接输入数值、文字或公式。
   公式以 = 开头，支持 + − × ÷ ^、括号、百分号、单元格引用（A1）、
   区间（A1:B5）与常用函数 SUM/AVERAGE/MAX/MIN/COUNT（含中文别名，如 求和/平均/最大/最小/计数）。
   输入 = 后按关键字（含"包含"匹配：=和 → 求和）会弹出函数候选，回车或 Tab 补全。
   行列可增减（默认 5×5，最多 100×100）；整表对齐方式在设置弹窗中切换。
   **单元格内容是每次临时填写的数据，不保存、不恢复**（与其它页面的金额一致）；
   只保存表格尺寸与对齐方式这类设置。

   键盘导航（对齐 Excel）：
   · 回车 / Shift+回车：下移 / 上移一格；在末行回车会自动补一行，可一直往下录入
   · Tab / Shift+Tab：右移 / 左移一格，行末折到下一行行首，整表末尾自动补一行
   · 方向键：单元格内容处于「全选」或光标贴边时移动到相邻单元格，否则照常编辑文字
   · Esc：撤销本次编辑；输入法组合中（拼音选字）的按键不拦截
   · 键盘跳转后内容自动全选，直接输入即覆盖原值 */
"use strict";

App.Pages = App.Pages || {};

App.Pages.sheet = (function () {
  const { el, numStr, parseNum, fileStamp } = App.util;

  const DEFAULT_ROWS = 5;
  const DEFAULT_COLS = 5;
  const MIN_ROWS = 2; // 抬头行 + 至少 1 行数据
  const MIN_COLS = 1;
  const MAX_ROWS = 100;
  const MAX_COLS = 100;

  const ALIGN_VALUES = ["center", "left", "right"];

  // 函数别名（大小写不敏感；中文别名原样查表）-> 规范名
  // 注意：SUGGESTS 中出现的写法都必须能在这里查到，否则补全会带出无效函数名
  const FUNCS = {
    SUM: "SUM", "求和": "SUM", "合计": "SUM", "总和": "SUM", "相加": "SUM", "加总": "SUM",
    AVERAGE: "AVERAGE", AVG: "AVERAGE", "平均": "AVERAGE", "平均值": "AVERAGE", "均值": "AVERAGE",
    MAX: "MAX", "最大": "MAX", "最大值": "MAX",
    MIN: "MIN", "最小": "MIN", "最小值": "MIN",
    COUNT: "COUNT", "计数": "COUNT", "个数": "COUNT",
  };

  const ERR_TEXT = { cycle: "#循环", ref: "#越界", value: "#文本", div0: "#除0", name: "#函数", parse: "#格式" };
  const ERR_MSG = {
    cycle: "循环引用，请检查公式",
    ref: "引用的单元格超出表格范围",
    value: "公式引用了文本单元格",
    div0: "除数为 0",
    name: "未知的函数名",
    parse: "公式格式有误",
  };

  // 「示例与用法」面板：左列写法 / 右列结果说明（与下方示例表格的数据对应）
  const EXAMPLES = [
    ["=B2*C2", "单元格相乘：单价 × 数量 → 600"],
    ["=SUM(D2:D4)", "区间求和：金额合计 → 2070"],
    ["=AVERAGE(D2:D4)", "区间平均值 → 690"],
    ["=MAX(B2:B4)", "区间最大值 → 200（MIN 最小 / COUNT 计数同用法）"],
    ["=D2*10%", "百分号：金额的 10% → 60"],
    ["=2^3", "乘方：2 的 3 次方 → 8（^ 与 Excel 一致，也支持 =2^0.5 开方）"],
    ["=(B2+C2)*2", "括号可改变运算优先级 → 406"],
    ["=和 / =平 / =大 / =小 / =计数", "输入 = 加任意关键字即弹函数候选，回车或 Tab 直接补全"],
    ["A1 里写文字", "第一行当抬头，文字不参与计算"],
  ];

  // 「一键填入示例表格」的数据（覆盖表格左上角 5 行 × 4 列）
  const SAMPLE = [
    ["人员", "单价", "数量", "金额"],
    ["张三", "200", "3", "=B2*C2"],
    ["李四", "150", "5", "=B3*C3"],
    ["王五", "180", "4", "=B4*C4"],
    ["合计", "", "", "=SUM(D2:D4)"],
  ];

  // 公式函数候选（输入 = 后按关键字浮现；alts 为可匹配、可填入的各种写法，
  // 支持"包含"匹配：如 =和 / =求 / =合计 都能命中求和）
  const SUGGESTS = [
    { main: "SUM", alts: ["SUM", "求和", "合计", "总和", "相加", "加总"], zh: "求和：区间或数字相加" },
    { main: "AVERAGE", alts: ["AVERAGE", "AVG", "平均", "平均值", "均值"], zh: "求平均值" },
    { main: "MAX", alts: ["MAX", "最大", "最大值"], zh: "取最大值" },
    { main: "MIN", alts: ["MIN", "最小", "最小值"], zh: "取最小值" },
    { main: "COUNT", alts: ["COUNT", "计数", "个数"], zh: "统计数字个数" },
  ];

  /* ---------- 状态 ---------- */
  let rows = DEFAULT_ROWS;
  let cols = DEFAULT_COLS;
  let cellData = []; // 原始输入内容（字符串）
  let align = "center";
  let curR = 0;
  let curC = 0; // 编辑栏定位（0 基）

  let gridEl = null;
  let cellRefs = []; // [r][c] -> input 元素
  // 正在整表重建：这期间 gridEl.textContent = "" 会让焦点掉下来触发 blur -> renderAll，
  // 此时 rows/cols 已经改了、cellRefs 还没铺满，直接渲染会越界（见 1.4.7 修复）
  let buildingGrid = false;
  let cellDivs = []; // [r][c] -> 单元格容器（框选引用时打高亮用）
  let pick = null; // 正在鼠标框选单元格做引用：{box, ar, ac, r, c}
  let selPainted = []; // 框选中已打上高亮的单元格容器
  let sheetSel = null; // 非编辑状态下拖选的区域 { r0, c0, r1, c1 }（复制/粘贴用）
  let sheetDrag = null; // 正在拖选区域
  let rangePainted = []; // 区域选区已打上高亮的单元格容器
  let sheetLastCell = null; // 最近点过的单元格，粘贴落点
  let lastRangeKey = ""; // 上次画的选区范围（矩形没变就不重画）
  let refBox = null;
  let fxInput = null;
  let sizeLabel = null;
  let statusEl = null;
  let btnRowMinus = null;
  let btnRowPlus = null;
  let btnColMinus = null;
  let btnColPlus = null;
  let btnExample = null;
  let btnFill = null;
  let examplePanel = null;
  let exampleShown = false;

  let sugBox = null; // 函数候选浮层
  let sugList = []; // [{row, alt}]
  let sugIndex = 0;
  let sugCtx = null; // {source:"fx"|"cell", r, c, start}
  let sugOpen = false;

  let editSnapshot = ""; // 当前编辑单元格获得焦点时的原文（Esc 恢复用）
  let pendingDel = null; // "row" | "col" | null（删末行/列的两步确认）
  let autoCols = 0; // Tab 在抬头行自动补出来的列数（这些列没填内容就自动收回）
  let pendingTimer = 0;
  let pendingFill = false; // 一键填入示例的两步确认（表格非空时）
  let fillTimer = 0;
  let recalcTimer = 0;
  let statusTimer = 0;
  let statusKind = null;

  initData();

  function initData() {
    cellData = [];
    for (let r = 0; r < rows; r++) cellData.push(new Array(cols).fill(""));
  }

  /** 保持 cellData 恰好为 rows × cols 的字符串矩阵 */
  function ensureData() {
    while (cellData.length < rows) cellData.push(new Array(cols).fill(""));
    if (cellData.length > rows) cellData.length = rows;
    for (let r = 0; r < rows; r++) {
      if (!Array.isArray(cellData[r])) cellData[r] = [];
      const row = cellData[r];
      while (row.length < cols) row.push("");
      if (row.length > cols) row.length = cols;
      for (let c = 0; c < cols; c++) {
        if (typeof row[c] !== "string") row[c] = row[c] == null ? "" : String(row[c]);
      }
    }
  }

  function rawOf(r, c) {
    const row = cellData[r];
    return row && typeof row[c] === "string" ? row[c] : "";
  }

  function clampInt(v, lo, hi, dflt) {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
  }

  /* ---------- 列号 <-> 引用 ---------- */
  function colName(c) {
    let s = "";
    let n = c + 1;
    while (n > 0) {
      s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  function refName(r, c) {
    return colName(c) + (r + 1);
  }

  function refToRC(letters, digits) {
    let n = 0;
    for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
    return { r: parseInt(digits, 10) - 1, c: n - 1 };
  }

  /* ---------- 公式引擎 ---------- */
  function normalizeExpr(s) {
    return String(s)
      .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
      .replace(/[×✕]/g, "*")
      .replace(/[÷]/g, "/")
      .replace(/[−–—]/g, "-");
  }

  function isFormula(raw) {
    const t = raw.trim();
    return t.startsWith("=") || t.startsWith("＝");
  }

  function getCellValue(r, c, ctx) {
    const key = r + "," + c;
    const hit = ctx.memo.get(key);
    if (hit) {
      if (hit.e) throw new Error(hit.e);
      return hit.v;
    }
    if (ctx.visiting.has(key)) throw new Error("cycle");
    ctx.visiting.add(key);
    let entry;
    try {
      entry = { v: computeValue(r, c, ctx) };
    } catch (err) {
      entry = { e: (err && err.message) || "parse" };
    }
    ctx.visiting.delete(key);
    ctx.memo.set(key, entry);
    if (entry.e) throw new Error(entry.e);
    return entry.v;
  }

  function computeValue(r, c, ctx) {
    const raw = rawOf(r, c).trim();
    if (!raw) return 0;
    if (isFormula(raw)) return evalFormula(raw.slice(1), ctx);
    const n = parseNum(raw);
    if (n !== null) return n;
    throw new Error("value");
  }

  function evalFormula(src, ctx) {
    const s = normalizeExpr(src);
    let i = 0;

    const skip = () => {
      while (i < s.length && /\s/.test(s[i])) i++;
    };

    function parseExpr() {
      let v = parseTerm();
      for (;;) {
        skip();
        const ch = s[i];
        if (ch === "+" || ch === "-") {
          i++;
          const r = parseTerm();
          v = ch === "+" ? v + r : v - r;
        } else return v;
      }
    }

    function parseTerm() {
      let v = parsePower();
      for (;;) {
        skip();
        const ch = s[i];
        if (ch === "*" || ch === "/") {
          i++;
          const r = parsePower();
          if (ch === "/") {
            if (r === 0) throw new Error("div0");
            v = v / r;
          } else v = v * r;
        } else return v;
      }
    }

    /** 乘方 ^：优先级高于 × ÷、低于一元负号，且右结合（2^3^2 = 2^(3^2)），与 Excel 一致；
        `-2^2` 因此算 4（负号先结合），Excel 也是这么算的 */
    function parsePower() {
      let v = parseUnary();
      skip();
      if (s[i] === "^") {
        i++;
        const r = parsePower();
        v = Math.pow(v, r);
        // 负数开分数次方在 Excel 里是 #NUM!：这里当成「算不出来」，别显示成 NaN
        if (Number.isNaN(v)) throw new Error("value");
      }
      return v;
    }

    function parseUnary() {
      skip();
      const ch = s[i];
      if (ch === "+") {
        i++;
        return parseUnary();
      }
      if (ch === "-") {
        i++;
        return -parseUnary();
      }
      return parsePostfix();
    }

    function parsePostfix() {
      let v = parsePrimary();
      for (;;) {
        skip();
        if (s[i] === "%") {
          i++;
          v = v / 100;
        } else return v;
      }
    }

    function parsePrimary() {
      skip();
      const ch = s[i];
      if (ch === "(") {
        i++;
        const v = parseExpr();
        skip();
        if (s[i] !== ")") throw new Error("parse");
        i++;
        return v;
      }
      const rest = s.slice(i);

      const fn = /^([A-Za-z\u4e00-\u9fff]{1,10})\s*\(/.exec(rest);
      if (fn) {
        const canonical = FUNCS[fn[1].toUpperCase()];
        if (!canonical) throw new Error("name");
        i += fn[0].length;
        return applyFunc(canonical, parseArgs());
      }

      const ref = /^([A-Za-z]{1,4})([0-9]{1,4})(?![0-9A-Za-z])/.exec(rest);
      if (ref) {
        i += ref[0].length;
        skip();
        if (s[i] === ":") throw new Error("parse"); // 区间只能作为函数参数
        const rc = refToRC(ref[1], ref[2]);
        if (rc.r < 0 || rc.r >= rows || rc.c < 0 || rc.c >= cols) throw new Error("ref");
        return getCellValue(rc.r, rc.c, ctx);
      }

      const num = /^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(rest);
      if (num) {
        i += num[0].length;
        return Number(num[0]);
      }

      throw new Error("parse");
    }

    /** 函数实参：区间（A1:B5）或表达式，返回数字列表（文本与空格跳过） */
    function parseArgs() {
      skip();
      if (s[i] === ")") {
        i++;
        return [];
      }
      const nums = [];
      for (;;) {
        skip();
        const range = tryRange();
        if (range) {
          collectRange(range, nums, ctx);
        } else {
          nums.push(parseExpr());
        }
        skip();
        const ch = s[i];
        if (ch === ",") {
          i++;
          continue;
        }
        if (ch === ")") {
          i++;
          return nums;
        }
        throw new Error("parse");
      }
    }

    function tryRange() {
      const m = /^([A-Za-z]{1,4})([0-9]{1,4})\s*:\s*([A-Za-z]{1,4})([0-9]{1,4})/.exec(s.slice(i));
      if (!m) return null;
      const a = refToRC(m[1], m[2]);
      const b = refToRC(m[3], m[4]);
      if (a.r < 0 || a.r >= rows || a.c < 0 || a.c >= cols || b.r < 0 || b.r >= rows || b.c < 0 || b.c >= cols) {
        throw new Error("ref");
      }
      i += m[0].length;
      return {
        r1: Math.min(a.r, b.r),
        r2: Math.max(a.r, b.r),
        c1: Math.min(a.c, b.c),
        c2: Math.max(a.c, b.c),
      };
    }

    function collectRange(range, nums, ctx) {
      for (let rr = range.r1; rr <= range.r2; rr++) {
        for (let cc = range.c1; cc <= range.c2; cc++) {
          const raw = rawOf(rr, cc).trim();
          if (!raw) continue;
          if (isFormula(raw)) {
            nums.push(getCellValue(rr, cc, ctx));
          } else {
            const n = parseNum(raw);
            if (n !== null) nums.push(n); // 文本跳过
          }
        }
      }
    }

    function applyFunc(name, nums) {
      switch (name) {
        case "SUM":
          return nums.reduce((a, b) => a + b, 0);
        case "AVERAGE":
          if (!nums.length) throw new Error("div0");
          return nums.reduce((a, b) => a + b, 0) / nums.length;
        case "MAX":
          return nums.length ? Math.max(...nums) : 0;
        case "MIN":
          return nums.length ? Math.min(...nums) : 0;
        case "COUNT":
          return nums.length;
        default:
          throw new Error("name");
      }
    }

    const v = parseExpr();
    skip();
    if (i !== s.length) throw new Error("parse");
    if (!isFinite(v)) throw new Error("value");
    return v;
  }

  /** 单元格显示文本；错误时返回红色错误码 */
  function cellText(r, c, ctx) {
    const raw = rawOf(r, c).trim();
    if (!raw) return { text: "" };
    if (isFormula(raw)) {
      try {
        return { text: numStr(getCellValue(r, c, ctx)) };
      } catch (e) {
        const code = (e && e.message) || "parse";
        return { text: ERR_TEXT[code] || ERR_TEXT.parse, err: true, code };
      }
    }
    const n = parseNum(raw);
    if (n !== null) return { text: numStr(n) };
    return { text: raw };
  }

  /* ---------- 状态栏 ---------- */
  function setStatus(msg, kind) {
    clearTimeout(statusTimer);
    statusKind = kind || "info";
    statusEl.textContent = msg;
    statusEl.classList.toggle("err", statusKind === "error");
    if (statusKind !== "error") {
      statusTimer = setTimeout(() => {
        statusEl.textContent = "";
        statusKind = null;
      }, 4000);
    }
  }

  function clearErrStatus() {
    if (statusKind === "error") {
      clearTimeout(statusTimer);
      statusEl.textContent = "";
      statusKind = null;
      statusEl.classList.remove("err");
    }
  }

  function showCellStatus(r, c) {
    const ctx = { memo: new Map(), visiting: new Set() };
    const res = cellText(r, c, ctx);
    if (res.err) setStatus(`${refName(r, c)}：${ERR_MSG[res.code] || ERR_MSG.parse}`, "error");
  }

  /* ---------- 渲染 ---------- */
  function buildGrid() {
    ensureData();
    // 重建期间 gridEl.textContent = "" 会把焦点踢掉、触发 blur -> renderAll，
    // 而这时 rows/cols 已经变了、cellRefs 还没铺满 —— 用标记挡住，finally 里一定要复位
    buildingGrid = true;
    try {
      gridEl.textContent = "";
      gridEl.className = "sheet-grid ta-" + align;
      gridEl.style.gridTemplateColumns = `34px repeat(${cols}, minmax(84px, 1fr))`;
      cellRefs = [];
      cellDivs = [];
      // DOM 整个重建了：旧的选区元素已失效，下次画选区时要重来一遍
      rangePainted = [];
      lastRangeKey = "";
      sheetSel = null;

      gridEl.appendChild(el("div", "sheet-gutter corner"));
      for (let c = 0; c < cols; c++) {
        gridEl.appendChild(el("div", "sheet-gutter col-letter", colName(c)));
      }

      for (let r = 0; r < rows; r++) buildRow(r);
    } finally {
      buildingGrid = false;
    }
  }

  /** 只追加一行 DOM（行序递增，故可直接 push 进 cellRefs，索引与行号一致） */
  function buildRow(r) {
    gridEl.appendChild(el("div", "sheet-gutter row-num", String(r + 1)));
    const refs = [];
    const divs = [];
    for (let c = 0; c < cols; c++) {
      const cell = el("div", "sheet-cell" + (r === 0 ? " head" : ""));
      cell.dataset.r = r;
      cell.dataset.c = c;
      const inp = el("input", "sheet-input");
      inp.type = "text";
      inp.spellcheck = false;
      inp.autocomplete = "off";
      inp.dataset.r = r;
      inp.dataset.c = c;
      inp.addEventListener("focus", () => onCellFocus(r, c));
      inp.addEventListener("input", (e) => onCellInput(r, c, e));
      inp.addEventListener("blur", () => onCellBlur(r, c));
      inp.addEventListener("keydown", (e) => onCellKeydown(e, r, c));
      inp.addEventListener("paste", (e) => onSheetPaste(e, r, c));
      cell.appendChild(inp);
      gridEl.appendChild(cell);
      refs.push(inp);
      divs.push(cell);
    }
    cellRefs.push(refs);
    cellDivs.push(divs);
  }

  function renderAll() {
    if (!gridEl || buildingGrid) return;
    const fxEditing = document.activeElement === fxInput;
    const ctx = { memo: new Map(), visiting: new Set() };
    let firstErr = null;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const rowRefs = cellRefs[r];
        if (!rowRefs) continue; // 表格正在重建（rows 已改、DOM 还没铺满）时容错，别崩
        const inp = rowRefs[c];
        if (!inp) continue;
        // 正在编辑的格子一律保留原文：粘贴、清空选区之后的刷新也不能把它冲成计算结果，
        // 否则紧接着 blur 的 commitCell 会把输入框里的数字写回数据，公式就被静默改成了数字
        if (document.activeElement === inp) continue;
        if (fxEditing && r === curR && c === curC) {
          // 在编辑栏输入时，当前单元格跟随显示原文
          if (inp.value !== rawOf(r, c)) inp.value = rawOf(r, c);
          inp.classList.remove("err");
          continue;
        }
        const res = cellText(r, c, ctx);
        inp.value = res.text;
        inp.classList.toggle("err", !!res.err);
        if (res.err && !firstErr) firstErr = { r, c, code: res.code };
      }
    }
    // 状态栏：当前单元格出错优先提示，其次全表第一个错误
    let curErr = null;
    const curInp = cellRefs[curR] && cellRefs[curR][curC];
    if (curInp && document.activeElement !== curInp) {
      const res = cellText(curR, curC, ctx);
      if (res.err) curErr = { r: curR, c: curC, code: res.code };
    }
    const err = curErr || firstErr;
    if (err) setStatus(`${refName(err.r, err.c)}：${ERR_MSG[err.code] || ERR_MSG.parse}`, "error");
    else clearErrStatus();
  }

  function updateToolbar() {
    sizeLabel.textContent = `${rows} 行 × ${cols} 列`;
    btnRowMinus.disabled = rows <= MIN_ROWS;
    btnRowMinus.title = rows <= MIN_ROWS ? `最少保留 ${MIN_ROWS} 行` : "删除最后一行";
    btnRowPlus.disabled = rows >= MAX_ROWS;
    btnRowPlus.title = rows >= MAX_ROWS ? `最多 ${MAX_ROWS} 行` : "在末尾增加一行";
    btnColMinus.disabled = cols <= MIN_COLS;
    btnColMinus.title = cols <= MIN_COLS ? `最少保留 ${MIN_COLS} 列` : "删除最后一列";
    btnColPlus.disabled = cols >= MAX_COLS;
    btnColPlus.title = cols >= MAX_COLS ? `最多 ${MAX_COLS} 列` : "在末尾增加一列";
  }

  function syncBar() {
    if (!refBox) return;
    refBox.textContent = refName(curR, curC);
    fxInput.value = rawOf(curR, curC);
  }

  function rebuildAndRender() {
    resetPending();
    resetFillPending();
    hideSuggest();
    buildGrid();
    updateToolbar();
    syncBar();
    renderAll();
  }

  /* ---------- 单元格交互 ---------- */
  function onCellFocus(r, c) {
    curR = r;
    curC = c;
    const inp = cellRefs[r][c];
    const raw = rawOf(r, c);
    editSnapshot = raw;
    if (inp.value !== raw) inp.value = raw; // 显示值切回原文（内容相同则不动，保留光标）
    inp.classList.remove("err"); // 编辑时先收起红字，改动后由 renderAll 重新判定
    refBox.textContent = refName(r, c);
    if (fxInput.value !== raw) fxInput.value = raw;
    showCellStatus(r, c);
  }

  function onCellInput(r, c, e) {
    if (e && e.isComposing) return; // 中文输入法组合期间不弹候选
    const box = cellRefs[r][c];
    const v = box.value;
    cellData[r][c] = v;
    if (fxInput.value !== v) fxInput.value = v;
    updateSuggest(v, caretOf(box), "cell", r, c);
    scheduleRender();
  }

  function onCellBlur(r, c) {
    commitCell(r, c, false); // 离开单元格时补齐括号；这里不扩表格，免得重建 DOM 抢走刚点的焦点
    hideSuggest();
    renderAll();
    // 焦点真正离开表格后，把 Tab 补出来但没填内容的空列收回去（等焦点落定再判断）
    setTimeout(() => {
      if (sheetDrag) return; // 正在拖选，这时候收列会重建 DOM，把选区打断
      const a = document.activeElement;
      if (a === fxInput) return; // 在编辑栏里，还在表格操作
      if (a && a.classList && a.classList.contains("sheet-input")) return; // 还在单元格之间移动
      trimAutoCols();
    }, 0);
  }

  /* ---------- 鼠标框选单元格 → 写入引用（Excel 式） ----------
     编辑公式时（单元格或编辑栏里的内容以 = 开头），在别的单元格上按下并拖到另一格，
     松开后把「A1」或「A1:A2」写到公式的光标位置；不拖直接点，就写单个 A1。
     正在编辑的公式框保持焦点，不会被抢走。 */
  /** 当前处于「编辑公式」的输入框（单元格输入框或编辑栏），否则 null */
  function formulaEditor() {
    const a = document.activeElement;
    if (!a) return null;
    if (a === fxInput) return isFormula(a.value) ? a : null;
    if (!a.classList || !a.classList.contains("sheet-input")) return null;
    return isFormula(a.value) ? a : null; // 全角「＝」也算公式，和计算引擎保持一致
  }

  /** 事件目标属于哪个单元格 */
  function cellAt(target) {
    const cell = target && target.closest ? target.closest(".sheet-cell") : null;
    if (!cell || !gridEl || !gridEl.contains(cell)) return null;
    const r = parseInt(cell.dataset.r, 10);
    const c = parseInt(cell.dataset.c, 10);
    return Number.isInteger(r) && Number.isInteger(c) ? { r, c } : null;
  }

  function clearSelPaint() {
    selPainted.forEach((d) => d.classList.remove("sel"));
    selPainted = [];
  }

  function paintSel(ar, ac, r, c) {
    clearSelPaint();
    const r0 = Math.min(ar, r);
    const r1 = Math.max(ar, r);
    const c0 = Math.min(ac, c);
    const c1 = Math.max(ac, c);
    for (let i = r0; i <= r1; i++) {
      for (let j = c0; j <= c1; j++) {
        const d = cellDivs[i] && cellDivs[i][j];
        if (d) {
          d.classList.add("sel");
          selPainted.push(d);
        }
      }
    }
  }

  /** 框选范围的引用写法：单格 A1，多格 A1:B2（左上:右下） */
  function pickRefText(p) {
    const r0 = Math.min(p.ar, p.r);
    const r1 = Math.max(p.ar, p.r);
    const c0 = Math.min(p.ac, p.c);
    const c1 = Math.max(p.ac, p.c);
    if (r0 === r1 && c0 === c1) return refName(r0, c0);
    return refName(r0, c0) + ":" + refName(r1, c1);
  }

  /* ---------- 不在编辑公式时：拖选一片单元格 → 复制 / 粘到别处 ---------- */
  function rangeRect() {
    if (!sheetSel) return null;
    return {
      r0: Math.min(sheetSel.r0, sheetSel.r1),
      r1: Math.max(sheetSel.r0, sheetSel.r1),
      c0: Math.min(sheetSel.c0, sheetSel.c1),
      c1: Math.max(sheetSel.c0, sheetSel.c1),
    };
  }

  function paintRange() {
    const rect = rangeRect();
    // 拖动时 mousemove 很密，矩形没变就不用反复刷类名（大表能省不少）
    const key = rect ? `${rect.r0},${rect.c0},${rect.r1},${rect.c1}` : "";
    if (key === lastRangeKey) return;
    lastRangeKey = key;
    rangePainted.forEach((d) => d.classList.remove("range"));
    rangePainted = [];
    if (!rect) return;
    for (let r = rect.r0; r <= rect.r1; r++) {
      for (let c = rect.c0; c <= rect.c1; c++) {
        const d = cellDivs[r] && cellDivs[r][c];
        if (d) {
          d.classList.add("range");
          rangePainted.push(d);
        }
      }
    }
  }

  function setRange(r0, c0, r1, c1) {
    sheetSel = { r0, c0, r1, c1 };
    paintRange();
  }

  function clearRange() {
    if (!sheetSel) return;
    sheetSel = null;
    paintRange();
  }

  /** 是否选中了一片（多格）；只有多格才接管 Ctrl+C / Delete，单格仍按输入框来 */
  function rangeIsMulti() {
    const rect = rangeRect();
    return !!rect && (rect.r1 > rect.r0 || rect.c1 > rect.c0);
  }

  function rangeCopyText() {
    const rect = rangeRect();
    if (!rect) return "";
    const lines = [];
    for (let r = rect.r0; r <= rect.r1; r++) {
      const cells = [];
      for (let c = rect.c0; c <= rect.c1; c++) cells.push(rawOf(r, c));
      lines.push(cells.join("\t"));
    }
    return lines.join("\r\n");
  }

  function copyRange() {
    const rect = rangeRect();
    const text = rangeCopyText();
    if (!rect || !text) return Promise.resolve(false);
    if (gridEl) gridEl.dataset.lastCopy = text;
    const rowsN = rect.r1 - rect.r0 + 1;
    const colsN = rect.c1 - rect.c0 + 1;
    const done = (ok) => {
      if (ok) setStatus(`已复制 ${rowsN} 行 × ${colsN} 列，点目标格后粘贴`, "info");
      else setStatus("系统剪贴板被占用，已记在表内：点目标格按 Ctrl+V 仍可粘贴", "error");
      return ok;
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard
        .writeText(text)
        .then(() => done(true))
        .catch(() => done(fallbackCopy(text)));
    }
    return Promise.resolve(done(fallbackCopy(text)));
  }

  /** 复制到系统剪贴板失败时的兜底（textarea + execCommand） */
  function fallbackCopy(text) {
    const ta = el("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    ta.style.top = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch (e) {
      ok = false;
    }
    document.body.removeChild(ta);
    return ok;
  }

  function parseSheetLines(text) {
    const lines = String(text).replace(/\r\n?/g, "\n").split("\n");
    while (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
    return lines.map((line) => line.split("\t"));
  }

  /** 纯数字里的千分位、货币符号洗掉，公式原样保留；中间有空格的不猜，原样留着 */
  function cleanSheetValue(raw) {
    const text = String(raw == null ? "" : raw).trim();
    if (!text || isFormula(text)) return text;
    if (/\s/.test(text)) return text;
    if (/^[¥￥]?[+-]?[\d,，]+(\.\d+)?%?$/.test(text)) return text.replace(/[¥￥,，]/g, "");
    return text;
  }

  /** 选中一片后直接敲字符：落到选区左上角、替换原内容，焦点交给这个格子 */
  function typeIntoRange(ch) {
    const rect = rangeRect();
    if (!rect) return;
    const inp = cellRefs[rect.r0] && cellRefs[rect.r0][rect.c0];
    if (!inp) return;
    clearRange();
    // 先 focus 再写值：onCellFocus 会把输入框重置成单元格原文，
    // 反过来写就会被它清掉，敲进去的字等于没敲
    try {
      inp.focus();
    } catch (err) {
      /* 忽略 */
    }
    inp.value = ch;
    try {
      inp.setSelectionRange(ch.length, ch.length);
    } catch (err) {
      /* 忽略 */
    }
    inp.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function clearRangeValues() {
    const rect = rangeRect();
    if (!rect) return;
    for (let r = rect.r0; r <= rect.r1; r++) {
      for (let c = rect.c0; c <= rect.c1; c++) {
        if (cellData[r]) cellData[r][c] = "";
      }
    }
    renderAll();
    syncBar();
    document.dispatchEvent(new Event("page-state-applied"));
  }

  function pasteRange(lines, r0, c0) {
    if (!lines.length) return;
    const maxCols = lines.reduce((m, line) => Math.max(m, line.length), 0);
    const wantR = r0 + lines.length;
    const wantC = c0 + maxCols;
    const needR = Math.min(wantR, MAX_ROWS);
    const needC = Math.min(wantC, MAX_COLS);
    if (needR > rows || needC > cols) {
      rows = Math.max(rows, needR);
      cols = Math.max(cols, needC);
      ensureData();
      buildGrid();
      updateToolbar();
    }
    let filled = 0;
    lines.forEach((line, dr) => {
      const r = r0 + dr;
      if (r < 0 || r >= rows) return;
      line.forEach((raw, dc) => {
        const c = c0 + dc;
        if (c < 0 || c >= cols) return;
        cellData[r][c] = cleanSheetValue(raw);
        filled += 1;
      });
    });
    renderAll();
    // 正在编辑的那个格子（粘贴时焦点就在这）要保持原文，否则失焦时 commitCell
    // 会把输入框里剩下的旧值写回数据，刚粘进去的公式就被冲掉了
    const live = document.activeElement;
    if (live && live.classList && live.classList.contains("sheet-input")) {
      const lr = parseInt(live.dataset.r, 10);
      const lc = parseInt(live.dataset.c, 10);
      if (Number.isInteger(lr) && Number.isInteger(lc)) live.value = rawOf(lr, lc);
    }
    syncBar();
    setRange(r0, c0, Math.min(r0 + lines.length - 1, rows - 1), Math.min(c0 + maxCols - 1, cols - 1));
    const cut = wantR > MAX_ROWS || wantC > MAX_COLS;
    setStatus(
      cut ? `已粘贴 ${filled} 个单元格，超出 ${MAX_ROWS} 行 / ${MAX_COLS} 列的部分没粘` : `已粘贴 ${filled} 个单元格`,
      cut ? "error" : "info"
    );
    // 粘贴是直接改的数据，补一次事件让草稿落盘
    document.dispatchEvent(new Event("page-state-applied"));
  }

  function onRangeMove(e) {
    if (!sheetDrag) return;
    if (!sheetDrag.moved) {
      if (Math.abs(e.clientX - sheetDrag.x) < 4 && Math.abs(e.clientY - sheetDrag.y) < 4) return;
      sheetDrag.moved = true;
      document.body.classList.add("sheet-selecting");
      hideSuggest();
      const active = document.activeElement;
      if (active && active.blur) active.blur();
      try {
        window.getSelection().removeAllRanges();
      } catch (err) {
        /* 拿不到选区就算了 */
      }
    }
    const hit = cellAt(e.target);
    if (!hit) return;
    setRange(sheetDrag.r, sheetDrag.c, hit.r, hit.c);
  }

  function onRangeUp() {
    if (!sheetDrag) return;
    const moved = sheetDrag.moved;
    sheetDrag = null;
    document.body.classList.remove("sheet-selecting");
    if (!moved) clearRange(); // 只是点一下：取消选区，照常编辑
  }

  function onSheetPaste(e, r, c) {
    const cd = e.clipboardData || window.clipboardData;
    const raw = cd ? cd.getData("text/plain") || cd.getData("text") : "";
    // 系统剪贴板拿不到时，退回表内最近一次复制的内容
    const text = raw || (gridEl && gridEl.dataset.lastCopy) || "";
    if (!text) {
      if (!(e && e.clipboardData)) setStatus("没读到剪贴板内容：先点一下目标格再按 Ctrl+V", "error");
      return;
    }
    const lines = parseSheetLines(text);
    if (lines.length === 1 && lines[0].length === 1) return; // 单个值按普通粘贴处理
    e.preventDefault();
    pasteRange(lines, r, c);
  }

  /** 粘贴落点：有选区用左上角（Excel 习惯），否则用最近点过的格子 */
  function sheetPasteAnchor() {
    if (sheetSel) {
      return { r: Math.min(sheetSel.r0, sheetSel.r1), c: Math.min(sheetSel.c0, sheetSel.c1) };
    }
    return sheetLastCell ? { r: sheetLastCell.r, c: sheetLastCell.c } : null;
  }

  /**
   * 焦点不在格子上时的粘贴：拖选一片之后焦点已经被主动 blur 掉，
   * 这时 Ctrl+V 不会落到任何输入框，只能由 document 接住，
   * 否则就是「复制了粘不进来」且毫无提示。
   */
  function onDocPaste(e) {
    if (!gridEl || gridEl.getClientRects().length === 0) return; // 页面不在当前
    const t = e.target;
    if (t && t.tagName && /^(INPUT|TEXTAREA)$/.test(t.tagName)) return; // 编辑栏等自己处理
    if (!sheetSel && !sheetLastCell) return;
    const cd = e.clipboardData || window.clipboardData;
    let raw = "";
    try {
      raw = cd ? cd.getData("text/plain") || cd.getData("text") || "" : "";
    } catch (err) {
      raw = "";
    }
    const text = raw || (gridEl && gridEl.dataset.lastCopy) || "";
    if (!text) return;
    const anchor = sheetPasteAnchor();
    if (!anchor) return;
    e.preventDefault();
    pasteRange(parseSheetLines(text), anchor.r, anchor.c);
  }

  function onGridMouseDown(e) {
    if (e.button !== 0) return;
    const hit = cellAt(e.target);
    if (!hit) return;
    const box = formulaEditor();
    if (!box) {
      // 不是在编辑公式：记下起点，拖动就框选一片（复制/粘贴用），单击照常进格子编辑
      sheetDrag = { r: hit.r, c: hit.c, x: e.clientX, y: e.clientY, moved: false };
      sheetLastCell = { r: hit.r, c: hit.c };
      return;
    }
    if (box === cellRefs[hit.r][hit.c]) return; // 点自己正在编辑的格子：正常编辑
    e.preventDefault(); // 别让焦点离开公式框
    hideSuggest(); // 框选时收起函数候选，免得挡住单元格
    pick = { box, ar: hit.r, ac: hit.c, r: hit.r, c: hit.c };
    paintSel(hit.r, hit.c, hit.r, hit.c);
    setStatus(`已选 ${refName(hit.r, hit.c)}：按住拖到另一个单元格可框选区域，松开即写入公式`, "info");
    document.addEventListener("mousemove", onPickMove, true);
    document.addEventListener("mouseup", onPickUp, true);
    document.addEventListener("keydown", onPickKeydown, true);
    window.addEventListener("blur", onPickAbort);
  }

  function onPickMove(e) {
    if (!pick) return;
    const hit = cellAt(e.target);
    if (!hit || (hit.r === pick.r && hit.c === pick.c)) return;
    pick.r = hit.r;
    pick.c = hit.c;
    paintSel(pick.ar, pick.ac, pick.r, pick.c);
    setStatus(`已选 ${pickRefText(pick)}`, "info");
  }

  function onPickUp() {
    if (!pick) return;
    endPick();
    const p = pick;
    pick = null;
    insertRefAtCaret(p.box, pickRefText(p));
  }

  function onPickKeydown(e) {
    if (!pick) return;
    if (e.key === "Escape") {
      // 框选途中按 Esc：放弃这次框选，不动公式。
      // 必须拦住事件，否则单元格/编辑栏自己的 Esc 处理会把本次编辑也撤销掉
      e.preventDefault();
      e.stopPropagation();
      pick = null;
      endPick();
      setStatus("已取消框选", "info");
    }
  }

  /** 窗口失焦（Alt+Tab、点任务栏）时收不到 mouseup，兜底收尾，别让监听和选框一直挂着 */
  function onPickAbort() {
    if (!pick) return;
    pick = null;
    endPick();
  }

  function endPick() {
    document.removeEventListener("mousemove", onPickMove, true);
    document.removeEventListener("mouseup", onPickUp, true);
    document.removeEventListener("keydown", onPickKeydown, true);
    window.removeEventListener("blur", onPickAbort);
    clearSelPaint();
  }

  /** 把引用写到公式框光标处；光标前正在敲的不完整引用一并替换掉 */
  function insertRefAtCaret(box, ref) {
    if (!box) return;
    const val = String(box.value);
    let start = box.selectionStart == null ? val.length : box.selectionStart;
    const end = box.selectionEnd == null ? start : box.selectionEnd;
    let before = val.slice(0, start);
    const after = val.slice(end);

    // 光标前可能是刚敲到一半的引用（如 "=SUM(A" / "=A1:"），替换掉而不是叠加
    const tail = /([A-Za-z]{1,3}\d{0,4}:?[A-Za-z]{0,3}\d{0,4})$/.exec(before);
    if (tail) before = before.slice(0, before.length - tail[1].length);

    // 光标在末尾且有没闭合的左括号：自动补右括号，光标停在括号内，
    // 继续敲「,B1:B2」就是第二个参数，不用再找括号
    const open = (before.match(/\(/g) || []).length - (before.match(/\)/g) || []).length;
    const ins = !after && open > 0 ? ref + ")".repeat(open) : ref;

    box.value = before + ins + after;
    if (document.activeElement !== box) {
      try { box.focus(); } catch (err) { /* 忽略 */ }
    }
    const caret = before.length + ref.length;
    try { box.setSelectionRange(caret, caret); } catch (err) { /* 忽略 */ }
    // 单元格窄，长公式会显示不全：滚到末尾，让刚插入的引用和补上的括号露出来
    try { box.scrollLeft = box.scrollWidth; } catch (err) { /* 忽略 */ }

    applyEditValue(box);
  }

  /** 改动编辑框之后同步数据、刷新其它单元格的计算结果 */
  function applyEditValue(box) {
    if (box === fxInput) {
      cellData[curR][curC] = box.value;
      const cell = cellRefs[curR] && cellRefs[curR][curC];
      if (cell) cell.value = box.value;
    } else {
      const r = parseInt(box.dataset.r, 10);
      const c = parseInt(box.dataset.c, 10);
      if (Number.isInteger(r) && Number.isInteger(c) && cellData[r]) {
        cellData[r][c] = box.value;
        if (fxInput.value !== box.value) fxInput.value = box.value;
      }
    }
    scheduleRender();
  }

  /* ---------- 单元格键盘导航 ---------- */
  /** 公式末尾括号没闭合时自动补齐（像 Excel 一样，手敲 =SUM(A2:A10 不用自己补右括号） */
  function autoCloseParens(text) {
    const t = String(text);
    if (!isFormula(t)) return text;
    const open = (t.match(/[（(]/g) || []).length;
    const close = (t.match(/[）)]/g) || []).length;
    if (open <= close) return text;
    return t + ")".repeat(open - close);
  }

  /**
   * 公式引用了表格范围外的单元格时，自动把行列撑到能装下（上限 100×100）。
   * 例：表格只有 5 行时写 =SUM(A2:A100)，提交后自动补到 100 行，不用先手工加行。
   * 只多行时逐行追加（不动已有 DOM，焦点不丢）；需要多列时整表重建。
   */
  function autoGrowForRefs(text) {
    if (!isFormula(text)) return false;
    const re = /([A-Za-z]{1,4})(\d{1,4})/g;
    let needR = rows;
    let needC = cols;
    let m;
    while ((m = re.exec(text))) {
      const prev = m.index > 0 ? text[m.index - 1] : "";
      const next = text[m.index + m[0].length] || "";
      // 「1E5」这样的科学计数法、以及 A12345 这种超长行号都不是单元格引用，别把表格撑大
      if (/[0-9A-Za-z_.]/.test(prev) || /[0-9]/.test(next)) continue;
      const rc = refToRC(m[1], m[2]);
      if (rc.r < 0 || rc.c < 0 || rc.r >= MAX_ROWS || rc.c >= MAX_COLS) continue; // 超上限的不扩，照常报越界
      if (rc.r + 1 > needR) needR = rc.r + 1;
      if (rc.c + 1 > needC) needC = rc.c + 1;
    }
    if (needR === rows && needC === cols) return false;

    if (needC > cols) {
      // 列变了只能重建（网格按行铺开，插列要重排 DOM）
      rows = needR;
      cols = needC;
      ensureData();
      buildGrid();
      updateToolbar();
      renderAll();
      return true;
    }
    // 只加行：逐行追加，已有单元格和焦点都不受影响
    while (rows < needR) {
      cellData.push(new Array(cols).fill(""));
      buildRow(rows);
      rows += 1;
    }
    updateToolbar();
    return true;
  }

  /** 把输入框当前文本写回数据（输入法未提交或没收到 input 事件时兜底）；
      grow=true 时才按公式引用自动补行列（回车/切格提交时用，普通失焦不重建表格，免得抢焦点）。
      **前提：该单元格此刻确实在编辑**（输入框里是原文）。失焦后的输入框显示的是计算结果，
      按这里的写法会把公式冲成数字 —— 要拿原文请用 syncEditingRaw()。 */
  function commitCell(r, c, grow) {
    const inp = cellRefs[r] && cellRefs[r][c];
    if (!inp || !cellData[r]) return;
    const fixed = autoCloseParens(inp.value);
    if (cellData[r][c] !== fixed) cellData[r][c] = fixed;
    if (grow && autoGrowForRefs(fixed)) {
      // 表格刚被撑大过：重新取一次输入框（DOM 可能已重建）
      const again = cellRefs[r] && cellRefs[r][c];
      if (again && again.value !== fixed) again.value = fixed;
      renderAll();
      return;
    }
    if (inp.value !== fixed) inp.value = fixed; // 补上的括号直接显示出来
  }

  /** 只滚动表格容器本身，避免带动外层滚动 */
  function scrollCellIntoView(inp) {
    const wrap = gridEl && gridEl.parentElement;
    if (!wrap || !inp) return;
    const ir = inp.getBoundingClientRect();
    const wr = wrap.getBoundingClientRect();
    if (ir.top < wr.top) wrap.scrollTop -= wr.top - ir.top + 4;
    else if (ir.bottom > wr.bottom) wrap.scrollTop += ir.bottom - wr.bottom + 4;
    if (ir.left < wr.left) wrap.scrollLeft -= wr.left - ir.left + 4;
    else if (ir.right > wr.right) wrap.scrollLeft += ir.right - wr.right + 4;
  }

  /** 聚焦某个单元格；selectAll=true 时全选内容，直接输入即覆盖（表格风格） */
  function focusCell(r, c, selectAll) {
    const inp = cellRefs[r] && cellRefs[r][c];
    if (!inp) return false;
    if (document.activeElement === inp) {
      if (selectAll) {
        try { inp.select(); } catch (err) { /* 忽略 */ }
      }
      return true;
    }
    inp.focus();
    if (selectAll) {
      try { inp.select(); } catch (err) { /* 忽略 */ }
    }
    scrollCellIntoView(inp);
    return true;
  }

  /** 末行有内容时才自动补一行，避免空表被 Tab / 回车无限撑大 */
  function growRowForNav() {
    if (rows >= MAX_ROWS || !lastRowHasContent()) return false;
    rows += 1;
    cellData.push(new Array(cols).fill(""));
    buildRow(rows - 1);
    updateToolbar();
    renderAll();
    return true;
  }

  /** 回车：下移一行；已在末行时自动补一行继续往下 */
  function moveDown(r, c) {
    if (r + 1 < rows) return focusCell(r + 1, c, true);
    if (growRowForNav()) return focusCell(rows - 1, c, true);
    return focusCell(r, c, true); // 无法下移：留在原地，不丢焦点
  }

  function moveUp(r, c) {
    return focusCell(Math.max(0, r - 1), c, true);
  }

  /** Tab：右移一列。
     第一行（抬头行）在最后一列时自动补一列，可直接往右写表头；
     其它行到行末折到下一行行首；整表末尾自动补一行（到上限则回到 A1） */
  function moveRight(r, c) {
    if (c + 1 < cols) return focusCell(r, c + 1, true);
    if (r === 0 && cols < MAX_COLS) {
      addCol(true); // 抬头行末列：补一列，接着往右写
      return focusCell(0, cols - 1, true);
    }
    if (r + 1 < rows) return focusCell(r + 1, 0, true);
    if (growRowForNav()) return focusCell(rows - 1, 0, true);
    return focusCell(0, 0, true);
  }

  function moveLeft(r, c) {
    if (c - 1 >= 0) return focusCell(r, c - 1, true);
    if (r - 1 >= 0) return focusCell(r - 1, cols - 1, true);
    return focusCell(0, 0, true);
  }

  function onCellKeydown(e, r, c) {
    // 输入法组合中（如拼音按回车选字）不拦截，交还给输入法
    if (e.isComposing || e.keyCode === 229) return;
    if (handleSuggestKey(e)) return;

    const box = cellRefs[r][c];
    const key = e.key;

    // 框选了一片时：Esc 取消选区、Ctrl+C 复制、Delete 清空（单格仍按输入框自己的来）
    if (sheetSel) {
      if (key === "Escape") {
        e.preventDefault();
        clearRange();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && String(key).toLowerCase() === "c" && rangeIsMulti()) {
        e.preventDefault();
        copyRange();
        return;
      }
      if ((key === "Delete" || key === "Backspace") && rangeIsMulti()) {
        e.preventDefault();
        clearRangeValues();
        return;
      }
    }

    if (key === "Enter") {
      e.preventDefault();
      commitCell(r, c, true); // 回车确认：引用超范围时自动补行
      if (e.shiftKey) moveUp(r, c);
      else moveDown(r, c);
      return;
    }

    if (key === "Tab") {
      e.preventDefault();
      commitCell(r, c, true);
      if (e.shiftKey) moveLeft(r, c);
      else moveRight(r, c);
      return;
    }

    if (key === "Escape") {
      e.preventDefault();
      cellData[r][c] = editSnapshot;
      box.value = editSnapshot;
      fxInput.value = editSnapshot;
      renderAll();
      return;
    }

    // 方向键：内容全选或光标已贴边时移动单元格，否则留给文字编辑
    const len = box.value.length;
    const selAll = len > 0 && box.selectionStart === 0 && box.selectionEnd === len;
    const atStart = box.selectionStart === 0 && box.selectionEnd === 0;
    const atEnd = box.selectionStart === len && box.selectionEnd === len;
    if (key === "ArrowUp" && (selAll || atStart)) {
      e.preventDefault();
      commitCell(r, c, false);
      moveUp(r, c);
    } else if (key === "ArrowDown" && (selAll || atEnd)) {
      e.preventDefault();
      commitCell(r, c, false);
      moveDown(r, c);
    } else if (key === "ArrowLeft" && (selAll || atStart)) {
      e.preventDefault();
      commitCell(r, c, false);
      moveLeft(r, c);
    } else if (key === "ArrowRight" && (selAll || atEnd)) {
      e.preventDefault();
      commitCell(r, c, false);
      moveRight(r, c);
    }
  }

  function scheduleRender() {
    clearTimeout(recalcTimer);
    recalcTimer = setTimeout(renderAll, 140);
  }

  /* ---------- 编辑栏 ---------- */
  /** 编辑栏内容写回指定单元格（同样补齐没闭合的括号；grow=true 时按引用补行列） */
  function commitFx(r, c, grow) {
    const v = autoCloseParens(fxInput.value);
    if (fxInput.value !== v) fxInput.value = v;
    if (cellData[r] && cellData[r][c] !== v) cellData[r][c] = v;
    if (grow) autoGrowForRefs(v);
    const inp = cellRefs[r] && cellRefs[r][c];
    if (inp) inp.value = v;
  }

  function onFxInput(e) {
    if (e && e.isComposing) return;
    const v = fxInput.value;
    cellData[curR][curC] = v;
    cellRefs[curR][curC].value = v;
    updateSuggest(v, caretOf(fxInput), "fx", curR, curC);
    scheduleRender();
  }

  function onFxKeydown(e) {
    if (e.isComposing || e.keyCode === 229) return; // 输入法组合中不拦截
    if (handleSuggestKey(e)) return;
    if (e.key === "Enter") {
      e.preventDefault();
      commitFx(curR, curC, true); // 编辑栏未走 input 事件时兜底，顺带补右括号并按引用补行
      if (e.shiftKey) moveUp(curR, curC);
      else moveDown(curR, curC);
    } else if (e.key === "Tab") {
      e.preventDefault();
      commitFx(curR, curC, true);
      if (e.shiftKey) moveLeft(curR, curC);
      else moveRight(curR, curC);
    } else if (e.key === "Escape") {
      e.preventDefault();
      cellData[curR][curC] = editSnapshot;
      fxInput.value = editSnapshot;
      renderAll();
    }
  }

  /* ---------- 增删行列 ---------- */
  function lastRowHasContent() {
    const row = cellData[rows - 1] || [];
    return row.some((t) => t && t.trim());
  }

  function lastColHasContent() {
    return cellData.some((row) => row[cols - 1] && row[cols - 1].trim());
  }

  function updatePendingUI() {
    btnRowMinus.textContent = pendingDel === "row" ? "确认删行" : "− 行";
    btnRowMinus.classList.toggle("confirm", pendingDel === "row");
    btnColMinus.textContent = pendingDel === "col" ? "确认删列" : "− 列";
    btnColMinus.classList.toggle("confirm", pendingDel === "col");
  }

  function resetPending() {
    clearTimeout(pendingTimer);
    if (pendingDel) {
      pendingDel = null;
      if (btnRowMinus) updatePendingUI();
    }
  }

  function startPendingTimer() {
    pendingTimer = setTimeout(resetPending, 3500);
  }

  function addRow() {
    if (rows >= MAX_ROWS) return;
    rows += 1;
    cellData.push(new Array(cols).fill(""));
    rebuildAndRender();
    setStatus(`已在末尾增加一行，现在共 ${rows} 行`, "info");
  }

  function delRow() {
    if (rows <= MIN_ROWS) return;
    if (lastRowHasContent() && pendingDel !== "row") {
      pendingDel = "row";
      updatePendingUI();
      setStatus("最后一行含内容，再点一次「确认删行」才会删除", "info");
      startPendingTimer();
      return;
    }
    cellData.pop();
    rows -= 1;
    curR = Math.min(curR, rows - 1);
    rebuildAndRender();
    setStatus(`已删除最后一行，现在共 ${rows} 行`, "info");
  }

  /** 末尾加一列；auto=true 表示是 Tab 自动补的（空着就自动收回），手动点「+ 列」不算 */
  function addCol(auto) {
    if (cols >= MAX_COLS) return;
    cols += 1;
    for (const row of cellData) row.push("");
    autoCols = auto === true ? autoCols + 1 : 0; // 手动加列后不再自动收回
    rebuildAndRender();
    setStatus(`已在末尾增加一列，现在共 ${cols} 列`, "info");
  }

  /** 某一列是否整列为空 */
  function isColEmpty(c) {
    for (let r = 0; r < rows; r++) {
      if (rawOf(r, c).trim()) return false;
    }
    return true;
  }

  /** Tab 补出来的列如果还空着就收回去，恢复原来的列数（只在焦点真正离开表格时调用） */
  function trimAutoCols() {
    if (autoCols <= 0) return false;
    let n = 0;
    while (n < autoCols && cols - n > MIN_COLS && isColEmpty(cols - 1 - n)) n += 1;
    if (!n) return false;
    cols -= n;
    autoCols -= n;
    for (const row of cellData) row.length = cols;
    curC = Math.min(curC, cols - 1);
    rebuildAndRender();
    setStatus(`末尾 ${n} 个空列已收回，现在共 ${cols} 列`, "info");
    return true;
  }

  function delCol() {
    if (cols <= MIN_COLS) return;
    if (lastColHasContent() && pendingDel !== "col") {
      pendingDel = "col";
      updatePendingUI();
      setStatus("最后一列含内容，再点一次「确认删列」才会删除", "info");
      startPendingTimer();
      return;
    }
    for (const row of cellData) row.pop();
    cols -= 1;
    autoCols = Math.min(autoCols, cols - MIN_COLS);
    curC = Math.min(curC, cols - 1);
    rebuildAndRender();
    setStatus(`已删除最后一列，现在共 ${cols} 列`, "info");
  }

  /* ---------- 对齐 ---------- */
  function setAlign(a) {
    if (!ALIGN_VALUES.includes(a)) return;
    align = a;
    if (gridEl) {
      gridEl.classList.remove("ta-center", "ta-left", "ta-right");
      gridEl.classList.add("ta-" + align);
    }
  }

  function getAlign() {
    return align;
  }

  /* ---------- 公式函数候选提示 ---------- */
  function caretOf(box) {
    return typeof box.selectionStart === "number" ? box.selectionStart : box.value.length;
  }

  /** 仅当光标在末尾、处于公式内且光标前是可补全前缀时返回 {frag, start} */
  function suggestContext(text, caret) {
    if (caret !== text.length || !isFormula(text)) return null;
    const before = text.slice(0, caret);
    const m = /([A-Za-z\u4e00-\u9fff]{0,10})$/.exec(before);
    const frag = m ? m[1] : "";
    const start = before.length - frag.length;
    const prev = start > 0 ? before[start - 1] : "";
    if (frag) {
      return prev && /[=＝(,，+\-*/%:：]/.test(prev) ? { frag, start } : null;
    }
    return /[=＝]/.test(prev) ? { frag: "", start } : null;
  }

  function ensureSuggestBox() {
    if (sugBox) return;
    sugBox = el("div", "sheet-suggest hidden");
    document.body.appendChild(sugBox);
  }

  function hideSuggest() {
    sugOpen = false;
    sugCtx = null;
    if (sugBox) sugBox.classList.add("hidden");
  }

  /** 匹配打分：完全相等 3 > 前缀 2 > 包含 1 > 不匹配 0（中英文均忽略大小写） */
  function matchScore(alt, key) {
    const a = String(alt).toUpperCase();
    if (!key) return 2; // 刚敲完 = ：全部列出
    if (a === key) return 3;
    if (a.startsWith(key)) return 2;
    if (a.indexOf(key) > 0) return 1;
    return 0;
  }

  /** 取该函数里最贴合输入片段的写法（用于展示与补全，如输入"和"→"求和"） */
  function bestAlt(item, key) {
    let best = null;
    let bestScore = 0;
    for (const alt of item.alts) {
      const sc = matchScore(alt, key);
      if (sc > bestScore) {
        bestScore = sc;
        best = alt;
      }
    }
    return best;
  }

  function updateSuggest(text, caret, source, r, c) {
    const ctx = suggestContext(text, caret);
    if (!ctx) return hideSuggest();
    const key = ctx.frag.toUpperCase();
    const items = [];
    for (const s of SUGGESTS) {
      const alt = bestAlt(s, key);
      if (alt) items.push({ alt, zh: s.zh, score: matchScore(alt, key) });
    }
    if (!items.length) return hideSuggest();
    // 命中越精准排越前（精确 > 前缀 > 包含），同分保持原有顺序
    items.sort((a, b) => b.score - a.score);
    showSuggest(items, ctx, source, r, c);
  }

  function showSuggest(items, ctx, source, r, c) {
    ensureSuggestBox();
    const anchor = source === "fx" ? fxInput : cellRefs[r] && cellRefs[r][c];
    if (!anchor) return hideSuggest();
    sugCtx = { source, r, c, start: ctx.start };
    sugIndex = 0;
    sugBox.textContent = "";
    sugList = items.map((it) => {
      const row = el("div", "sug-item");
      row.append(el("span", "sug-fn", it.alt), el("span", "sug-zh", it.zh));
      row.addEventListener("mousedown", (e) => {
        e.preventDefault(); // 不夺焦点，输入框保持编辑态
        const hit = sugList.find((x) => x.row === row);
        acceptSuggest(hit && hit.alt);
      });
      sugBox.appendChild(row);
      return { row, alt: it.alt };
    });

    const rect = anchor.getBoundingClientRect();
    const width = Math.min(Math.max(rect.width, 250), Math.max(250, window.innerWidth - 24));
    const estH = sugList.length * 30 + 12;
    let top = rect.bottom + 4;
    if (window.innerHeight && top + estH > window.innerHeight - 8) {
      top = Math.max(8, rect.top - estH - 4);
    }
    const left = Math.min(rect.left, Math.max(8, window.innerWidth - width - 8));
    sugBox.style.left = left + "px";
    sugBox.style.top = top + "px";
    sugBox.style.width = width + "px";
    sugBox.classList.remove("hidden");
    sugOpen = true;
    syncSuggestActive();
  }

  function syncSuggestActive() {
    sugList.forEach((it, i) => it.row.classList.toggle("active", i === sugIndex));
    // 只滚动浮层自身：scrollIntoView 可能连带滚动根滚动容器，触发外部 scroll 误关浮层
    const cur = sugList[sugIndex];
    if (!cur || !sugBox) return;
    const top = cur.row.offsetTop;
    const bottom = top + cur.row.offsetHeight;
    if (top < sugBox.scrollTop) sugBox.scrollTop = top;
    else if (bottom > sugBox.scrollTop + sugBox.clientHeight) sugBox.scrollTop = bottom - sugBox.clientHeight;
  }

  function moveSuggest(step) {
    if (!sugOpen || !sugList.length) return;
    sugIndex = (sugIndex + step + sugList.length) % sugList.length;
    syncSuggestActive();
  }

  function acceptSuggest(altOverride) {
    if (!sugOpen || !sugCtx) return;
    const hit = sugList[sugIndex];
    const alt = altOverride || (hit && hit.alt);
    if (!alt) return hideSuggest();
    const { source, r, c, start } = sugCtx;
    const box = source === "fx" ? fxInput : cellRefs[r] && cellRefs[r][c];
    if (!box) return hideSuggest();
    const caret = caretOf(box);
    const insert = alt + "(";
    const next = box.value.slice(0, start) + insert + box.value.slice(caret);
    const pos = start + insert.length;
    box.value = next;
    if (source === "fx") {
      cellData[curR][curC] = next;
      const cell = cellRefs[curR] && cellRefs[curR][curC];
      if (cell) cell.value = next;
      fxInput.focus();
      try { fxInput.setSelectionRange(pos, pos); } catch (e) {}
    } else {
      cellData[r][c] = next;
      if (fxInput.value !== next) fxInput.value = next;
      try { box.setSelectionRange(pos, pos); } catch (e) {}
    }
    hideSuggest();
    scheduleRender();
  }

  /** 浮层打开时的按键处理；未消费的键返回 false 交给原有逻辑 */
  function handleSuggestKey(e) {
    if (!sugOpen) return false;
    if (e.key === "ArrowDown") { e.preventDefault(); moveSuggest(1); return true; }
    if (e.key === "ArrowUp") { e.preventDefault(); moveSuggest(-1); return true; }
    if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); acceptSuggest(); return true; }
    if (e.key === "Escape") { e.preventDefault(); hideSuggest(); return true; }
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") hideSuggest();
    return false;
  }

  /* ---------- 示例与用法 ---------- */
  /* ---------- 导入 / 导出 Excel ---------- */
  function onImportClick() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".xlsx,.csv,.txt";
    input.addEventListener("change", () => {
      const file = input.files && input.files[0];
      if (file) importFromFile(file);
    });
    input.click();
  }

  function importFromFile(file) {
    setStatus(`正在读取「${file.name}」…`, "info");
    App.excel
      .readFile(file)
      .then((matrix) => {
        if (!matrix.length) {
          setStatus("文件里没有内容", "error");
          return;
        }
        const run = () => applyImported(matrix, file.name);
        if (hasAnyContent()) {
          App.templates.confirm("导入表格", `当前表格里的内容会被「${file.name}」里的内容替换。`, "导入", run);
        } else {
          run();
        }
      })
      .catch((e) => setStatus((e && e.message) || "读取文件失败", "error"));
  }

  function applyImported(matrix, fileName) {
    endEditing(); // 先结束/提交正在编辑的单元格，别让它的 blur 把旧值写回刚导入的数据
    let needCols = 1;
    for (const line of matrix) needCols = Math.max(needCols, line.length);
    rows = Math.min(MAX_ROWS, Math.max(MIN_ROWS, matrix.length));
    cols = Math.min(MAX_COLS, Math.max(MIN_COLS, needCols));

    cellData = [];
    for (let r = 0; r < rows; r++) cellData.push(new Array(cols).fill(""));
    for (let r = 0; r < rows; r++) {
      const line = matrix[r] || [];
      for (let c = 0; c < cols; c++) {
        const v = line[c];
        if (typeof v === "number") cellData[r][c] = String(v);
        else if (typeof v === "string" && v !== "") cellData[r][c] = v;
      }
    }
    curR = 0;
    curC = 0;
    autoCols = 0; // 导入后按文件尺寸走，不再自动收回列
    rebuildAndRender();
    setStatus(`已从「${fileName}」导入：${rows} 行 × ${cols} 列`, "info");
  }

  function onExportClick() {
    if (!hasAnyContent()) {
      setStatus("表格里还没有内容，没什么可导出的", "error");
      return;
    }
    const cells = [];
    for (let r = 0; r < rows; r++) {
      const line = [];
      for (let c = 0; c < cols; c++) {
        const raw = rawOf(r, c);
        if (!raw.trim()) {
          line.push(null);
          continue;
        }
        if (isFormula(raw)) {
          // 公式写进 xlsx（Excel 能接着算），同时带上算好的值当缓存；
          // 缓存值直接取引擎算出来的数，别用显示文本（显示只有 10 位有效数字）
          let num = null;
          try {
            num = getCellValue(r, c, { memo: new Map(), visiting: new Set() });
            if (!isFinite(num)) num = null;
          } catch (e) {
            num = null;
          }
          line.push({ formula: raw, num });
        } else {
          const n = parseNum(raw);
          line.push(n !== null ? { num: n } : { text: raw });
        }
      }
      cells.push(line);
    }

    // 导出时把「表格对齐」也带上，Excel 里和屏幕上看到的一致
    const bytes = App.excel.buildXlsx(cells, "扩展计算", { align });
    const name = `智能计算器_扩展计算_${fileStamp()}.xlsx`;
    setStatus("正在导出…", "info");
    App.storage.exportFile("export", name, bytes).then((res) => {
      if (res.ok) setStatus(`已导出到：${res.path}`, "info");
      else setStatus("导出失败：" + (res.error || "未知错误"), "error");
    });
  }

  /* ---------- 一键清空 ---------- */
  function onClearClick() {
    if (!hasAnyContent()) {
      setStatus("表格本来就是空的", "info");
      return;
    }
    App.templates.confirm("清空表格", "表格里的内容会全部清掉（行列尺寸保留），清空后不能撤销。", "清空", clearAll);
  }

  function clearAll() {
    endEditing(); // 同上：先提交当前编辑，再清空数据
    for (let r = 0; r < rows; r++) {
      if (Array.isArray(cellData[r])) cellData[r].fill("");
    }
    curR = 0;
    curC = 0;
    autoCols = 0;
    resetPending();
    resetFillPending();
    rebuildAndRender();
    setStatus("表格内容已清空", "info");
  }

  function buildExamplePanel() {
    const panel = el("div", "sheet-example hidden");

    const head = el("div", "sheet-example-head");
    head.appendChild(el("div", "sheet-example-title", "用法与示例：左列是写法 / 操作，右列是说明"));
    btnFill = el("button", "btn-plain sheet-btn", "一键填入示例表格");
    btnFill.type = "button";
    btnFill.title = "把示例数据（人员 / 单价 / 数量 / 金额）填进表格";
    btnFill.addEventListener("click", onFillSample);
    head.appendChild(btnFill);
    panel.appendChild(head);

    const rowsBox = el("div", "sheet-example-rows");
    rowsBox.appendChild(el("div", "ex-in", "公式 / 函数"));
    rowsBox.appendChild(
      el(
        "div",
        "ex-out",
        "= 开头，支持 + − × ÷ ^、括号、百分号、A1 引用、A1:B5 区间；函数 SUM / AVERAGE / MAX / MIN / COUNT（中文：求和 / 平均 / 最大 / 最小 / 计数）"
      )
    );
    rowsBox.appendChild(el("div", "ex-in", "回车 / Tab"));
    rowsBox.appendChild(el("div", "ex-out", "下移 / 右移；Shift 反向；末行自动补行、行末折行"));
    rowsBox.appendChild(el("div", "ex-in", "方向键 / Esc"));
    rowsBox.appendChild(
      el("div", "ex-out", "在单元格间移动；Esc 撤销本次编辑；写公式时可在 =SUM( 后拖选单元格自动补引用）")
    );
    for (const [inp, out] of EXAMPLES) {
      rowsBox.appendChild(el("div", "ex-in", inp));
      rowsBox.appendChild(el("div", "ex-out", out));
    }
    panel.appendChild(rowsBox);
    return panel;
  }

  function toggleExample() {
    exampleShown = !exampleShown;
    if (examplePanel) examplePanel.classList.toggle("hidden", !exampleShown);
    if (btnExample) {
      btnExample.textContent = exampleShown ? "收起示例" : "示例";
      btnExample.classList.toggle("active", exampleShown);
    }
  }

  function hasAnyContent() {
    return cellData.some((row) => row.some((t) => t && t.trim()));
  }

  function resetFillPending() {
    clearTimeout(fillTimer);
    if (pendingFill) {
      pendingFill = false;
      if (btnFill) btnFill.textContent = "一键填入示例表格";
    }
  }

  function onFillSample() {
    if (hasAnyContent() && !pendingFill) {
      pendingFill = true;
      btnFill.textContent = "再点一次：覆盖现有内容";
      setStatus("表格中已有内容，再点一次「一键填入示例表格」将覆盖左上角 5 行 × 4 列", "info");
      fillTimer = setTimeout(resetFillPending, 3500);
      return;
    }
    resetFillPending();
    writeSample();
  }

  function writeSample() {
    endEditing(); // 提交正在编辑的单元格，避免重建后 blur 回写旧值
    resetPending();
    rows = Math.max(rows, SAMPLE.length);
    cols = Math.max(cols, 4);
    ensureData();
    for (let r = 0; r < SAMPLE.length; r++) {
      for (let c = 0; c < SAMPLE[r].length; c++) {
        cellData[r][c] = SAMPLE[r][c];
      }
    }
    curR = 0;
    curC = 0;
    rebuildAndRender();
    setStatus("已填入示例表格：直接修改数字，公式会自动重算", "info");
  }

  /* ---------- 模板：整张表（连同数字与公式） ---------- */
  /** 把「正在编辑」的输入框原文同步回数据：不动 DOM、不补括号。
      单元格失焦后输入框里显示的是**计算结果**，此时若按 commitCell 写回数据，
      公式就会被冲成数字（草稿快照 / 存模板都会走这里），所以只能读正在编辑的那个框。 */
  function syncEditingRaw() {
    const a = document.activeElement;
    if (!a) return;
    if (a === fxInput) {
      if (cellData[curR]) cellData[curR][curC] = fxInput.value;
      return;
    }
    if (a.classList && a.classList.contains("sheet-input")) {
      const r = parseInt(a.dataset.r, 10);
      const c = parseInt(a.dataset.c, 10);
      if (Number.isInteger(r) && Number.isInteger(c) && cellData[r]) cellData[r][c] = a.value;
    }
  }

  /* 其它页面的模板只存公式配置，这里把整张表都存下来（含金额），套用后直接改数字即可重算；
     空表也能存成模板（得到一张空表）。
     注意：单元格内容是「用户主动存模板」才落盘，平时编辑仍然不保存
     —— 与 getState 只返回 rows / cols / align 的约定不冲突。 */
  function tplGetState() {
    syncEditingRaw(); // 正在编辑的格子先落回原文，别漏掉刚敲的内容
    const cells = {};
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const v = rawOf(r, c);
        if (v) cells[r + "," + c] = v; // 只存有内容的格子，空表不占体积
      }
    }
    return { rows, cols, align, cells };
  }

  /** 结束正在进行的单元格编辑：先落数据再失焦，避免重建 DOM 时 blur 把旧值写回 */
  function endEditing() {
    const a = document.activeElement;
    if (!a) return;
    if (a === fxInput) {
      commitFx(curR, curC, false);
      try { a.blur(); } catch (e) { /* 忽略 */ }
      return;
    }
    if (a.classList && a.classList.contains("sheet-input")) {
      const r = parseInt(a.dataset.r, 10);
      const c = parseInt(a.dataset.c, 10);
      if (Number.isInteger(r) && Number.isInteger(c)) commitCell(r, c, false);
      try { a.blur(); } catch (e) { /* 忽略 */ }
    }
  }

  function tplSetState(st) {
    if (!st || typeof st !== "object") return;
    endEditing();
    rows = clampInt(st.rows, MIN_ROWS, MAX_ROWS, DEFAULT_ROWS);
    cols = clampInt(st.cols, MIN_COLS, MAX_COLS, DEFAULT_COLS);
    cellData = [];
    for (let r = 0; r < rows; r++) cellData.push(new Array(cols).fill(""));
    const cells = st.cells && typeof st.cells === "object" ? st.cells : {};
    for (const key of Object.keys(cells)) {
      const m = /^(\d+),(\d+)$/.exec(key);
      if (!m) continue;
      const r = parseInt(m[1], 10);
      const c = parseInt(m[2], 10);
      if (r < rows && c < cols && typeof cells[key] === "string") cellData[r][c] = cells[key];
    }
    if (ALIGN_VALUES.includes(st.align)) setAlign(st.align);
    curR = Math.min(curR, rows - 1);
    curC = Math.min(curC, cols - 1);
    autoCols = 0; // 尺寸整体换掉了，Tab 自动补列的回收账目作废
    if (gridEl) {
      rebuildAndRender();
      renderAll(); // 套用模板后刷新一遍（正在编辑的格子会跳过，光标停在编辑栏时按模板原文显示）
    }
  }

  /** 表格里有内容、且和模板不一样时先问一句，避免手一抖把填好的数冲掉 */
  function tplConfirmApply(state, run) {
    if (!hasAnyContent()) return run();
    let same = false;
    try {
      same = JSON.stringify(tplGetState()) === JSON.stringify(state);
    } catch (err) {
      same = false;
    }
    if (same) return run();
    App.templates.confirm("套用模板", "当前表格里的内容会被模板替换，替换后不能撤销。", "套用", run);
  }

  /** 「恢复默认」会把整表退回默认尺寸的空表，先问一句 */
  function tplConfirmReset(run) {
    App.templates.confirm(
      "恢复默认",
      "表格会恢复成默认的 5 行 × 5 列空表（对齐居中），当前内容和行列尺寸都会被清掉，恢复后不能撤销。",
      "恢复",
      run
    );
  }

  /* ---------- 装配 / 持久化 ---------- */
  function build(container) {
    const body = el("div", "page-body");

    const bar = el("div", "sheet-toolbar");
    const dims = el("div", "sheet-dims");

    const rowGrp = el("div", "sheet-dim-group");
    rowGrp.appendChild(el("span", "sheet-dim-label", "行"));
    btnRowMinus = mkMiniBtn("−", "删除最后一行", delRow);
    btnRowPlus = mkMiniBtn("+", "在末尾增加一行", addRow);
    rowGrp.append(btnRowMinus, btnRowPlus);

    const colGrp = el("div", "sheet-dim-group");
    colGrp.appendChild(el("span", "sheet-dim-label", "列"));
    btnColMinus = mkMiniBtn("−", "删除最后一列", delCol);
    btnColPlus = mkMiniBtn("+", "在末尾增加一列", () => addCol(false));
    colGrp.append(btnColMinus, btnColPlus);

    sizeLabel = el("span", "sheet-size");
    dims.append(rowGrp, colGrp, sizeLabel);

    const actions = el("div", "sheet-actions");
    btnExample = mkToolBtn("示例", "打开用法与示例面板，可一键填入示例表格", toggleExample);
    const btnImport = mkToolBtn("导入", "从 Excel（.xlsx）或 CSV 文件读入表格", onImportClick);
    const btnExport = mkToolBtn("导出", "把当前表格存成 Excel 文件（.xlsx）", onExportClick);
    const btnClear = mkToolBtn("清空", "清掉表格里的所有内容（行列尺寸保留）", onClearClick);
    btnClear.classList.add("sheet-btn-danger");
    actions.append(btnExample, btnImport, btnExport, btnClear);

    bar.append(dims, actions);
    body.appendChild(bar);

    const fxRow = el("div", "row");
    refBox = el("div", "sheet-ref", "A1");
    const fxTag = el("span", "sheet-fx", "fx");
    fxInput = el("input", "input left sheet-fx-input");
    fxInput.type = "text";
    fxInput.placeholder = "输入内容，或以 = 开头写公式，如 =SUM(B2:B5)";
    fxInput.addEventListener("input", onFxInput);
    fxInput.addEventListener("keydown", onFxKeydown);
    fxInput.addEventListener("blur", () => {
      commitFx(curR, curC, false); // 点了别处也顺手补括号（不扩表格）
      hideSuggest();
      renderAll();
    });
    fxRow.append(refBox, fxTag, fxInput);
    body.appendChild(fxRow);

    const hint = el(
      "div",
      "sheet-hint",
      "第一行抬头；= 开头为公式，支持 A1 引用、乘方 ^ 与 SUM / AVERAGE / MAX / MIN / COUNT。"
    );
    hint.title = hint.textContent;
    body.appendChild(hint);

    examplePanel = buildExamplePanel();
    body.appendChild(examplePanel);

    const board = el("div", "sheet-board");
    const wrap = el("div", "sheet-wrap");
    gridEl = el("div", "sheet-grid");
    // 编辑公式时用鼠标框选单元格来写引用（Excel 式）
    gridEl.addEventListener("mousedown", onGridMouseDown);
    // 不在编辑时：拖选一片单元格做复制/粘贴，拖选过程中焦点会离开输入框，
    // 所以复制、取消这些快捷键要挂在 document 上（输入框里的那一套仍照常工作）
    document.addEventListener("mousemove", onRangeMove);
    document.addEventListener("mouseup", onRangeUp);
    document.addEventListener("paste", onDocPaste, true);
    document.addEventListener(
      "mousedown",
      (e) => {
        if (!sheetSel) return;
        if (gridEl && gridEl.contains(e.target)) return; // 点表格里由 onGridMouseDown 处理
        clearRange();
      },
      true
    );
    document.addEventListener("keydown", (e) => {
      if (!sheetSel) return;
      if (!gridEl || gridEl.getClientRects().length === 0) {
        clearRange(); // 切到别的页面了，别再复制旧选区
        return;
      }
      const t = e.target;
      // 格子里由它自己处理；编辑栏和其它输入框也不能被当成选区操作
      if (t && t.tagName && /^(INPUT|TEXTAREA)$/.test(t.tagName)) return;
      if (e.key === "Escape") {
        clearRange();
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        if (rangeIsMulti()) {
          e.preventDefault();
          clearRangeValues();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && String(e.key || "").toLowerCase() === "c" && rangeIsMulti()) {
        e.preventDefault();
        copyRange();
        return;
      }
      // 选中一片后直接敲字（Excel 习惯）：字落到选区左上角并替换原内容
      if (!e.ctrlKey && !e.metaKey && !e.altKey && typeof e.key === "string" && e.key.length === 1) {
        e.preventDefault();
        typeIntoRange(e.key);
      }
    });
    wrap.appendChild(gridEl);
    board.appendChild(wrap);
    body.appendChild(board);

    statusEl = el("div", "sheet-status");
    body.appendChild(statusEl);

    // 浮层随滚动/缩放关闭，避免悬在与输入框错位的位置
    window.addEventListener("resize", hideSuggest);
    document.addEventListener(
      "scroll",
      (e) => {
        if (sugOpen && sugBox && !(e.target instanceof Node && sugBox.contains(e.target))) hideSuggest();
      },
      true
    );

    // 拖到窗口外松开、或 Alt+Tab 切走时收不到 mouseup，这里兜底收尾
    window.addEventListener("blur", () => {
      if (!sheetDrag) return;
      sheetDrag = null;
      document.body.classList.remove("sheet-selecting");
    });

    // 模板条放页面最下面，不占表格高度
    App.templates.attach(body, "sheet", {
      getState: tplGetState,
      setState: tplSetState,
      confirmApply: tplConfirmApply,
      confirmReset: tplConfirmReset,
      afterReset: () => setStatus("已恢复默认表格（5 行 × 5 列、居中）", "info"),
      saveHint: "把整张表（连同数字和公式）存成模板，以后套用后改数字即可重算；空表也可以存成空白模板",
    });

    container.appendChild(body);
    rebuildAndRender();
  }

  function mkToolBtn(text, title, fn) {
    const b = el("button", "btn-plain sheet-btn", text);
    b.type = "button";
    b.title = title;
    b.addEventListener("click", fn);
    return b;
  }

  function mkMiniBtn(text, title, fn) {
    const b = el("button", "sheet-mini", text);
    b.type = "button";
    b.title = title;
    b.addEventListener("click", fn);
    return b;
  }

  // 单元格内容属于「每次临时填写的数据」，与其它页面的金额一样不保存、不恢复；
  // 只保留表格尺寸与对齐方式这类设置
  function getState() {
    return { rows, cols, align };
  }

  function setState(st) {
    if (!st || typeof st !== "object") return;
    rows = clampInt(st.rows, MIN_ROWS, MAX_ROWS, DEFAULT_ROWS);
    cols = clampInt(st.cols, MIN_COLS, MAX_COLS, DEFAULT_COLS);
    cellData = [];
    for (let r = 0; r < rows; r++) cellData.push(new Array(cols).fill(""));
    if (ALIGN_VALUES.includes(st.align)) setAlign(st.align);
    curR = Math.min(curR, rows - 1);
    curC = Math.min(curC, cols - 1);
    if (gridEl) rebuildAndRender();
  }

  return {
    build,
    getState,
    setState,
    getAlign,
    setAlign,
    getDraftState: tplGetState,
    setDraftState: tplSetState,
    // 切回本页时清掉上次留下的框选，避免 Ctrl+C 复制到看不见的旧区域
    onShow() {
      clearRange();
      sheetLastCell = null;
    },
  };
})();
