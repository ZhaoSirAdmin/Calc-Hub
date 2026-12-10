/* 成本测算页：保安服务项目成本测算表
   对应《保安服务项目成本测算表.xlsx》：
   项目参数 → 分岗位成本 → 三档报价与差额/一般计税对比 → 口径说明。
   金额与岗位填写后自动存到本机草稿（data/settings/draft.json），重启接着用；
   常用项目仍可存成模板。增值税率、附加税费率、差额率、两项进项税率属于设置，随设置保存。 */
"use strict";

App.Pages = App.Pages || {};

App.Pages.cost = (function () {
  const { el, fmt, fmtG, parseNum, parseAmount, roundTo } = App.util;
  const { ResultCard, Segmented } = App.components;

  const MAX_ROWS = 12;
  const MAX_COST_ITEMS = 16;
  // 一个岗位最多折算到 10 个班次：四班三运转、双人双岗都够用，也挡住误填的大数
  const SHIFT_MAX = 10;

  // 成本项列序：管理费、利润放最前面——这两项多数项目都要填（不填就填 0 或留空），
  // 摆在最左边一进来就能看见，不用往右找
  const DEFAULT_COST_ITEMS = [
    { key: "mgmt", label: "管理费" },
    { key: "profit", label: "利润" },
    { key: "salary", label: "基本工资" },
    { key: "insurance", label: "保险" },
    { key: "clothing", label: "服装被褥" },
    { key: "recruit", label: "招聘费" },
    { key: "other1", label: "其他1" },
    { key: "other2", label: "其他2" },
  ];
  const RATE_KEYS = ["vatRate", "diffRate"];
  const TAX_METHODS = [
    { key: "diff", name: "差额纳税" },
    { key: "general", name: "一般计税" },
  ];

  // 常用口径固定内置（2026-11-25 确认不再提供这三项输入）
  const SURCHARGE_RATE = 12;
  const CLOTHING_INPUT_RATE = 13;
  const RECRUIT_INPUT_RATE = 6;

  const PARAM_DEFS = [
    ["maxPrice", "最高限价（含税，元）", "3537408"],
    ["months", "服务期（月）", "12"],
    ["vatRate", "增值税率（%）", "6"],
    ["diffRate", "差额率（%，差额计税用）", "10"],
  ];

  // 取费比例：留空＝表里手填「元/人·月」；填了＝这两列自动按比例算（只读）
  const FEE_DEFS = [
    ["mgmtRate", "管理费率（%）", "（基本工资+保险+服装被褥+招聘费+其他）× 费率"],
    ["profitRate", "利润率（%）", "（以上人工成本 + 管理费）× 费率"],
  ];
  const FEE_KEYS = FEE_DEFS.map((d) => d[0]);
  const FEE_ITEM_KEYS = ["mgmt", "profit"];
  // 费率 key ↔ 表里对应的成本项 key（判断「这一列还在不在」用，别拿 mgmtRate 去比 mgmt）
  const FEE_ITEM_OF = { mgmtRate: "mgmt", profitRate: "profit" };

  const STATE_KEYS = ["maxPrice", "months", ...RATE_KEYS, ...FEE_KEYS];

  const DEFAULT_POSITIONS = [
    position("管理岗", "1", "6000", "60", "100", "150", "200", "300"),
    position("门岗、巡逻岗", "37", "3600", "60", "100", "150", "200", "300"),
    position("中控岗", "18", "6000", "60", "100", "150", "200", "300"),
    position("", "", "", "", "", "", "", ""),
    position("", "", "", "", "", "", "", ""),
  ];

  const QUOTE_ROWS = [
    { group: "报价" },
    { key: "quote", label: "含税报价（元）", fmt: "money" },
    { key: "headroom", label: "距限价尚可上浮", fmt: "money" },
    { key: "perPerson", label: "折合人均月（含税）", fmt: "money" },
    { group: "差额纳税", method: "diff" },
    { key: "diffVat", label: "增值税", fmt: "money" },
    { key: "diffNetRevenue", label: "不含税收入", fmt: "money" },
    { key: "diffSurcharge", label: "附加税费", fmt: "money" },
    { key: "diffTaxRate", label: "税负率", fmt: "pct" },
    { key: "diffProfit", label: "净收益", fmt: "money" },
    { key: "diffMargin", label: "净利率", fmt: "pct" },
    { group: "一般计税", method: "general" },
    { key: "generalOutput", label: "销项税额", fmt: "money" },
    { key: "generalInput", label: "进项税额", fmt: "money" },
    { key: "generalPayable", label: "应纳增值税", fmt: "money" },
    { key: "generalNetRevenue", label: "不含税收入", fmt: "money" },
    { key: "generalSurcharge", label: "附加税费", fmt: "money" },
    { key: "generalTaxRate", label: "税负率", fmt: "pct" },
    { key: "generalProfit", label: "净收益", fmt: "money" },
    { key: "generalMargin", label: "净利率", fmt: "pct" },
    { key: "netDiff", label: "净收益差（差额−一般）", fmt: "money", method: "compare" },
    { group: "参考" },
    { key: "salaryInsVat", label: "工资+保险扣除增值税", fmt: "money" },
  ];

  const KEY_CARDS = [
    ["costNoProfit", "成本合计（不含利润）", "var(--ok)", "both"],
    ["headroom", "限价 − 保本（可让利空间）", "var(--info)", "both"],
    ["diffProfitMax", "差额法净收益（按限价）", "var(--warn)", "diff"],
    ["generalProfitMax", "一般法净收益（按限价）", "var(--purple)", "general"],
    ["profitDiff", "两种计税净收益差", "var(--accent)", "compare"],
    ["diffBreakEven", "差额计税保本报价", "var(--warn)", "diff"],
    ["generalBreakEven", "一般计税保本报价", "var(--danger)", "general"],
    ["measuredMargin", "测算报价净利率（差额）", "var(--teal)", "both"],
  ];

  // 表格用法：收到标题旁的问号里（页面上不再常显这一大段）
  const TABLE_HELP = [
    "【折算人数】「人数」填岗位编制（要几个岗），「班次」填每个岗要几拨人：白班 1、两班倒 2、24 小时三班倒 3、四班三运转 4（可填小数，如 3.5）。折算人数 ＝ 人数 × 班次；工资、保险、服装被褥、招聘费、管理费、利润全部按折算人数计，计划人数和人均月限价也按折算人数摊。",
    "",
    "· 表头左边的小把手（⠿）按住可以拖动换列的位置，列序会跟着草稿和模板一起存下来。",
    "· 输入框都能改，其余自动算。成本项列可增删、可改名（至少保留 1 列）；基本工资 / 保险 / 服装被褥 / 招聘费 / 管理费 / 利润参与汇总与税负计算，删掉后该项按 0 计。",
    "· 回车到下一行，Tab 到右边一格（行末折到下一行，Shift 反向）。",
    "· 按住鼠标拖选可以框住一片单元格：Ctrl+C 复制、目标格 Ctrl+V 粘贴（横着整行、竖着整列都行）。",
    "· Delete / Backspace 清空选中格；单击进格子会全选，要改其中一位数就双击进去；Esc 撤销这一格的改动或取消选区。",
    "· 格子、人数、班次、参数都能直接写算式（50*3、7500+500、(80+20)*3），离开格子自动折成结果。",
    "· 填的内容自动存在本机，重启接着用。导出的「成本测算-1.xlsx」可以点「导入测算表」或直接拖回本页还原，不用重填。",
    "",
    "【取费】管理费、利润是最左边两列，按元/人·月 直接填（0 或留空都行）。上面「取费」里那两个百分比是按表里金额反算的实际费率：管理费合计 ÷ 人工成本合计、利润合计 ÷（人工成本 + 管理费）合计。",
  ].join("\n");

  const COST_FORMULAS = [
    "折算人数 = 人数 × 班次（白班 1、两班倒 2、24 小时三班倒 3、四班三运转 4；白班可留空）",
    "人均月合计 = 管理费 + 利润 + 基本工资 + 保险 + 服装被褥 + 招聘费 + 其他1 + 其他2",
    "月合计 = 折算人数 × 人均月合计",
    "年合计 = 月合计 × 服务期",
    "工资+保险 = Σ[折算人数 × (基本工资 + 保险)] × 服务期",
    "服装被褥 = Σ[折算人数 × 服装被褥] × 服务期",
    "招聘费 = Σ[折算人数 × 招聘费] × 服务期",
    "管理费 = Σ[折算人数 × 管理费] × 服务期（填了管理费率时：管理费 =（基本工资+保险+服装被褥+招聘费+其他）× 管理费率）",
    "利润 = Σ[折算人数 × 利润] × 服务期（填了利润率时：利润 =（上述人工成本 + 管理费）× 利润率）",
    "成本合计（不含利润） = 年合计合计 − 利润合计",
    "计划人数 = Σ 折算人数；人均月限价 = 最高限价 ÷ (服务期 × 计划人数)",
    "限价对比：剩余 = 最高限价 − 年合计；占最高限价 = 剩余 ÷ 最高限价",
    "价税分离：差额纳税 → 增值税 = 含税 × 差额率 ÷ (1 + 增值税率) × 增值税率；一般计税 → 销项税额 = 含税 ÷ (1 + 增值税率) × 增值税率；不含税 = 含税 − 增值税",
    "让价试算：岗位年减少 = 折算人数 × 让价 × 月数；调整后总价 = 年合计 − Σ 年减少",
  ].join("\n");

  const QUOTE_FORMULAS = [
    "差额纳税：",
    "  增值税 = 含税报价 × 差额率 ÷ (1 + 增值税率) × 增值税率",
    "  不含税收入 = 含税报价 − 增值税",
    "  附加税费 = 增值税 × 附加税费率",
    "  净收益 = 不含税收入 − 成本合计（不含利润） − 附加税费",
    "  净利率 = 净收益 ÷ 不含税收入",
    "  保本报价 = 成本合计 ÷ [1 − 差额率 × 增值税率 ÷ (1 + 增值税率) × (1 + 附加税费率)]",
    "",
    "一般计税：",
    "  销项税额 = 含税报价 ÷ (1 + 增值税率) × 增值税率",
    "  进项税额 = 服装被褥 ÷ (1 + 服装进项税率) × 服装进项税率 + 招聘费 ÷ (1 + 招聘进项税率) × 招聘进项税率",
    "  应纳增值税 = 销项税额 − 进项税额",
    "  不含税收入 = 含税报价 − 销项税额",
    "  附加税费 = max(应纳增值税, 0) × 附加税费率",
    "  净收益 = 不含税收入 − (成本合计 − 进项税额) − 附加税费",
    "  净利率 = 净收益 ÷ 不含税收入",
    "  保本报价 = [成本合计 − (1 + 附加税费率) × 进项税额] ÷ [1 − (1 + 附加税费率) × 增值税率 ÷ (1 + 增值税率)]",
    "",
    "参考：工资+保险扣除增值税 = (含税报价 − 工资+保险合计) ÷ (1 + 增值税率) × 增值税率",
  ].join("\n");

  const NOTES = [
    "1. 差额纳税：增值税 = 含税额 × 差额率 ÷ 1.06 × 6%，不含税收入 = 含税额 − 增值税。差额率以主管税务机关认定为准；若按「收入 − 工资 − 保险」的实际差额计缴，参考「工资+保险扣除增值税」一行。",
    "2. 一般计税（一般纳税人）：销项税 = 含税额 ÷ 1.06 × 6%；进项税按服装被褥 13%、招聘费 6% 取得专票估算，工资、保险无进项可抵。",
    "3. 保本报价按顶部「计税方式」计算：差额 = 成本合计 ÷ [1 − 差额率 × 增值税率 ÷ (1 + 增值税率) × (1 + 附加税费率)]；一般 = [成本合计 − (1 + 附加税费率) × 进项税额] ÷ [1 − (1 + 附加税费率) × 增值税率 ÷ (1 + 增值税率)]。均不含利润与企业所得税。",
    "4. 表中「利润」仅是报价组成项，实际净利看「净收益」行；附加税费 = 增值税 × 12%（城建 7% + 教育费附加 3% + 地方教育附加 2%）。",
    "5. 成本项可增删：岗位行可增减，成本项列也可增删、改名（至少保留 1 列）；基本工资、保险、服装被褥、招聘费、管理费、利润被删掉时，对应汇总与税负按 0 计。保险按意外 / 雇主责任险口径（60 元/人·月）计列，如需缴纳社保须调整该项后重算。",
    "6. 顶部「计税方式」决定当前口径：报价第③档保本价、关键指标、税负明细和导出表都只按当前口径出一套，切换后整体换成另一套，不再并列显示。招标文件明确按一般计税方法时，投标报价口径须与招标一致；投标前请按税务认定口径复核。",
    "7. 倒班折算（重要）：招标岗位表里的「班次安排」写「24 小时」的岗位，1 个编制要几拨人轮班，不能按 1 人算。本表「人数」填岗位编制数，「班次」填每个岗所需班次（白班 1、两班倒 2、24 小时三班倒 3、四班三运转 4，可填小数如 3.5），折算人数 ＝ 人数 × 班次，全部成本与人均月限价都按折算人数计。白班岗班次留空即按 1 人算，两类岗位互不影响。",
    "8. 管理费、利润在成本表的最左边两列，两种填法二选一：①默认按元/人·月 直接填金额（0 或留空都行）；②在顶部填「管理费率 / 利润率」，则由费率自动算——管理费 =（基本工资 + 保险 + 服装被褥 + 招聘费 + 其他）× 管理费率，利润 =（上述人工成本 + 管理费）× 利润率，对应列转只读，清空费率即恢复手填。两项可分别使用；表里删掉哪一列，上面那个费率框就一起收起来。按金额填列时「取费」会给出反算的实际费率（管理费合计 ÷ 人工成本合计、利润合计 ÷（人工成本 + 管理费）合计）。",
    "9. 格子可以直接写算式（Excel 习惯）：如 50*3、7500+500、(80+20)*3、6000/2，加不加等号都行，乘除也认 × ÷。填的时候下方合计已按结果实时算；离开格子后自动折成结果（=50*3 → 150），鼠标停上去能看到原式。人数、班次、参数区、让价也一样能用。",
  ];

  let paramInputs = {};
  let feeRows = {}; // 取费率那一行的容器：表里没有对应成本项列时整行隐藏
  let taxMethod = "diff";
  let methodSeg = null;
  let positions = [];
  let costItems = [];
  let rowRefs = [];
  let gridInputs = []; // 成本表单元格：gridInputs[行][列]，列序同 gridKeys()
  let gridSel = null; // 拖选区域 { r0, c0, r1, c1 }
  let gridDrag = null; // 正在拖选
  let lastCell = null; // 最近点过的单元格，粘贴的落点
  let mouseDetail = 0; // 最近一次 mousedown 的点击次数（1 单击 / 2 双击）
  let editStart = null; // 进入某格时的内容：Esc 撤销本次编辑用（Excel 习惯）
  let tableEl = null;
  let theadEl = null;
  let tbody = null;
  let itemSeq = 0;
  let totals = {};
  let autoPeople = null;
  let autoPerPerson = null;
  let autoShift = null;
  let autoFee = null;
  // 管理费 / 利润这两列当前是否被费率接管（true 时输入框只读、显示自动值）
  let feeLock = { mgmt: false, profit: false };
  let taxBasis = {};
  let quoteCells = {};
  let quoteGroups = {};
  let quoteBodyEl = null;
  let quoteBreakEvenTh = null;
  let keyCards = {};
  let warnEl = null;
  let lastCalc = null;
  let costFormulaCurrent = null;
  let quoteFormulaCurrent = null;
  let notesPanel = null;
  let notesBtn = null;
  let gapRefs = {};
  let salaryHintRefs = {};
  let splitBody = null;
  let splitNote = null;
  let splitTitle = null;
  let bidBody = null;
  let bidRefs = {};
  let bidRowRefs = [];
  let bidCuts = [];

  function position(name, people, salary, insurance, clothing, recruit, mgmt, profit, shift) {
    return {
      name,
      people,
      shift: shift == null ? "" : String(shift),
      salary,
      insurance,
      clothing,
      recruit,
      mgmt,
      profit,
      other1: "",
      other2: "",
    };
  }

  function defaultCostItems() {
    return DEFAULT_COST_ITEMS.map((item) => ({ ...item }));
  }

  function emptyPosition() {
    const out = { name: "", people: "", shift: "" };
    for (const item of costItems) out[item.key] = "";
    return out;
  }

  function normPosition(p) {
    const out = emptyPosition();
    if (!p || typeof p !== "object") return out;
    if (typeof p.name === "string") out.name = p.name;
    if (typeof p.people === "string" || typeof p.people === "number") out.people = String(p.people);
    if (typeof p.shift === "string" || typeof p.shift === "number") out.shift = String(p.shift);
    for (const item of costItems) {
      if (typeof p[item.key] === "string" || typeof p[item.key] === "number") {
        out[item.key] = String(p[item.key]);
      }
    }
    return out;
  }

  /** 班次倍数：空按 1（白班）算；非法返回 null（也接受 6/2 这样的算式） */
  function shiftOf(value) {
    const text = String(value == null ? "" : value).replace(/,/g, "").trim();
    if (!text) return 1;
    const r = parseAmount(text);
    if (r.bad || r.empty) return null;
    if (r.value <= 0 || r.value > SHIFT_MAX) return null;
    return r.value;
  }

  function clonePositions(list) {
    return list.map(normPosition);
  }

  function normalizeItems(raw) {
    // 保留字段不能当成本项 key：name / people 是岗位行自带的，
    // shift 是班次倍数（漏了它，模板里一个叫 shift 的成本项会把班次列顶掉）
    const reserved = new Set(["name", "people", "shift", "__proto__", "constructor", "prototype"]);
    const out = [];
    const seen = new Set();
    if (Array.isArray(raw)) {
      for (const src of raw) {
        if (!src || typeof src !== "object") continue;
        const key = typeof src.key === "string" ? src.key.trim() : "";
        if (!key || seen.has(key) || reserved.has(key) || !/^[A-Za-z0-9_]{1,32}$/.test(key)) continue;
        const label =
          typeof src.label === "string" && src.label.trim() ? src.label.trim().slice(0, 12) : "其他费用";
        out.push({ key, label });
        seen.add(key);
        if (out.length >= MAX_COST_ITEMS) break;
      }
    }
    return out.length ? out : defaultCostItems();
  }

  /**
   * 成本项列序：管理费、利润固定在最前面。
   * 老草稿 / 老模板 / 老版本导出的表里它们在中后段，套用时挪一次
   * （草稿和模板带 itemOrder 标记，挪过就不再动，免得每次打开都把列序改回去）。
   */
  const ITEM_ORDER = 2;
  function frontFeeItems(items) {
    const fee = [];
    const rest = [];
    for (const item of items) {
      if (item.key === "mgmt" || item.key === "profit") fee.push(item);
      else rest.push(item);
    }
    fee.sort((a, b) => (a.key === "mgmt" ? 0 : 1) - (b.key === "mgmt" ? 0 : 1));
    return fee.concat(rest);
  }

  /** 读一个输入框：空 → empty，非法 → bad，算式按结果算 */
  function readNumber(input) {
    const text = String(input.value || "").replace(/,/g, "").trim();
    if (!text) return { empty: true, value: 0 };
    const r = parseAmount(text);
    if (r.bad || r.empty) return { bad: true };
    return { value: r.value };
  }

  /**
   * 离开格子时把算式换成结果（Excel 习惯）：=50*3 → 150，原式留在 title 里，
   * 鼠标停上去能看到当初填的是什么；继续按这个数参与计算。
   */
  function foldFormula(input, apply) {
    if (!input || input.readOnly) return;
    const r = parseAmount(input.value);
    if (r.formula) {
      const plain = plainNumber(r.value);
      input.value = plain;
      input.title = `原算式：${r.formula}`;
      input.classList.add("is-formula");
      if (apply) apply(plain);
      return;
    }
    // 改回了普通数字：把上一轮的算式痕迹清掉
    if (input.classList.contains("is-formula")) {
      input.classList.remove("is-formula");
      if (String(input.title || "").indexOf("原算式") === 0) input.title = "";
    }
  }

  /**
   * 折算式结果用的数字文本：钱只到分，最多留 6 位小数（顺手把 0.1+0.2 的浮点尾巴收掉）。
   * 不能用 numStr —— 它只留 10 位有效数字，12,345,678.90 这种会被截成 1234567890 丢掉角分。
   */
  function plainNumber(v) {
    if (typeof v !== "number" || !isFinite(v)) return "";
    const rounded = Math.round(v * 1e6) / 1e6;
    let text = String(rounded);
    if (/e/i.test(text)) text = rounded.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
    return text;
  }

  function fmtPct(v) {
    return typeof v === "number" && isFinite(v) ? fmt(v * 100, 2) + "%" : "--";
  }

  function normalizeMethod(value) {
    return value === "general" ? "general" : "diff";
  }

  function methodName(value) {
    return normalizeMethod(value) === "general" ? "一般计税" : "差额纳税";
  }

  function isRowBlank(p) {
    if (String(p.name || "").trim()) return false;
    if (String(p.people || "").trim()) return false;
    if (String(p.shift || "").trim()) return false;
    for (const item of costItems) {
      if (String(p[item.key] || "").trim()) return false;
    }
    return true;
  }

  function calcQuote(q, c) {
    if (q == null || !isFinite(q)) return null;
    const v = c.vat;
    const s = c.surcharge;
    const d = c.diff;

    const diffVat = (q * d / (1 + v)) * v;
    const diffNetRevenue = q - diffVat;
    const diffSurcharge = diffVat * s;
    const diffProfit = diffNetRevenue - c.costNoProfit - diffSurcharge;
    const diffMargin = diffNetRevenue !== 0 ? diffProfit / diffNetRevenue : 0;

    const generalOutput = (q / (1 + v)) * v;
    const generalPayable = generalOutput - c.generalInput;
    const generalNetRevenue = q - generalOutput;
    const generalSurcharge = Math.max(generalPayable, 0) * s;
    const generalProfit = generalNetRevenue - (c.costNoProfit - c.generalInput) - generalSurcharge;
    const generalMargin = generalNetRevenue !== 0 ? generalProfit / generalNetRevenue : 0;

    return {
      quote: q,
      headroom: c.maxPrice - q,
      perPerson: c.totalPeople > 0 ? q / (c.months * c.totalPeople) : null,
      diffVat,
      diffNetRevenue,
      diffSurcharge,
      diffTaxRate: q !== 0 ? diffVat / q : null,
      diffProfit,
      diffMargin,
      generalOutput,
      generalInput: c.generalInput,
      generalPayable,
      generalNetRevenue,
      generalSurcharge,
      generalTaxRate: q !== 0 ? generalPayable / q : null,
      generalProfit,
      generalMargin,
      netDiff: diffProfit - generalProfit,
      salaryInsVat: ((q - c.salaryIns) / (1 + v)) * v,
    };
  }

  /** 按金额反算的费率：分子 / 基数；没有填金额或基数为 0 时返回 null */
  function impliedRate(numerator, base) {
    return base > 0 && numerator > 0 ? numerator / base : null;
  }

  function collect() {    const params = {};
    for (const [key, label] of PARAM_DEFS) {
      const r = readNumber(paramInputs[key]);
      if (r.bad || r.empty) return { error: `「${label}」请填有效数字` };
      params[key] = r.value;
    }
    if (params.maxPrice <= 0) return { error: "最高限价需大于 0" };
    if (params.months <= 0) return { error: "服务期需大于 0" };
    for (const key of RATE_KEYS) {
      if (params[key] < 0 || params[key] > 100) {
        const label = PARAM_DEFS.find(([k]) => k === key)[1];
        return { error: `「${label}」应在 0 ~ 100 之间` };
      }
    }

    // 取费比例：留空＝表里手填金额；填了就把对应那一列改成自动算
    const feeRate = {};
    for (const [key, label] of FEE_DEFS) {
      const input = paramInputs[key];
      const text = String((input && input.value) || "").replace(/,/g, "").trim();
      if (!text) {
        feeRate[key] = null;
        continue;
      }
      const feeRead = parseAmount(text);
      const n = feeRead.bad || feeRead.empty ? null : feeRead.value;
      if (n === null) return { error: `「${label}」请填 0 ~ 100 的数字（留空＝按表内金额算）` };
      if (n < 0 || n > 100) return { error: `「${label}」应在 0 ~ 100 之间（留空＝按表内金额算）` };
      feeRate[key] = n / 100;
    }
    const hasItem = (key) => costItems.some((item) => item.key === key);
    const hasMgmt = hasItem("mgmt");
    const hasProfit = hasItem("profit");
    const mgmtRate = feeRate.mgmtRate;
    const profitRate = feeRate.profitRate;
    const feeIgnored = [];
    if (mgmtRate != null && !hasMgmt) feeIgnored.push("管理费");
    if (profitRate != null && !hasProfit) feeIgnored.push("利润");

    const rows = [];
    let totalPeople = 0;
    let totalPosts = 0;
    let shiftPosts = 0;
    let shiftPeople = 0;
    let salaryIns = 0;
    let clothingTotal = 0;
    let recruitTotal = 0;
    let mgmtTotal = 0;
    let profitTotal = 0;

    for (let i = 0; i < positions.length; i++) {
      const src = positions[i];
      const peopleText = String(src.people || "").replace(/,/g, "").trim();
      let posts = 0;
      if (peopleText) {
        const pr = parseAmount(peopleText);
        const n = pr.bad || pr.empty ? null : pr.value;
        if (n === null || n < 0 || !Number.isInteger(n)) {
          return { error: `第 ${i + 1} 行人数请填 0 或正整数（也可填 2*3 这样的算式）` };
        }
        posts = n;
      }

      // 班次：白班填 1（或留空），24 小时三班倒填 3。成本一律按折算后的用工人数算。
      const shift = shiftOf(src.shift);
      if (shift === null) {
        return { error: `第 ${i + 1} 行班次请填大于 0、不超过 ${SHIFT_MAX} 的数字（白班填 1，24 小时三班倒填 3）` };
      }
      const people = posts * shift;

      const vals = {};
      for (const item of costItems) {
        const text = String(src[item.key] || "").replace(/,/g, "").trim();
        if (!text) {
          vals[item.key] = 0;
          continue;
        }
        const r = parseAmount(text);
        if (r.bad || r.empty) {
          return { error: `第 ${i + 1} 行「${item.label}」不是有效数字（也可填 50*3 这样的算式）` };
        }
        vals[item.key] = r.value;
      }

      // 按费率取费：本行人工成本（不含管理费、利润）为基数，管理费、利润由费率算出，
      // 手填的金额被自动值替代（清空费率即恢复手填口径）
      let laborCost = 0;
      for (const item of costItems) {
        if (FEE_ITEM_KEYS.indexOf(item.key) < 0) laborCost += vals[item.key] || 0;
      }
      if (hasMgmt && mgmtRate != null) vals.mgmt = laborCost * mgmtRate;
      if (hasProfit && profitRate != null) vals.profit = (laborCost + (vals.mgmt || 0)) * profitRate;

      const perPerson = costItems.reduce((sum, item) => sum + vals[item.key], 0);
      const monthly = people * perPerson;
      const annual = monthly * params.months;
      rows.push({
        name: String(src.name || "").trim(),
        posts,
        shift,
        people,
        vals,
        perPerson,
        monthly,
        annual,
        blank: isRowBlank(src),
      });

      totalPosts += posts;
      totalPeople += people;
      if (shift > 1) {
        shiftPosts += posts;
        shiftPeople += people;
      }
      salaryIns += people * ((vals.salary || 0) + (vals.insurance || 0)) * params.months;
      clothingTotal += people * (vals.clothing || 0) * params.months;
      recruitTotal += people * (vals.recruit || 0) * params.months;
      mgmtTotal += people * (vals.mgmt || 0) * params.months;
      profitTotal += people * (vals.profit || 0) * params.months;
    }

    const totalMonthly = rows.reduce((s, r) => s + r.monthly, 0);
    const totalAnnual = rows.reduce((s, r) => s + r.annual, 0);
    const costNoProfit = totalAnnual - profitTotal;
    // 人工成本合计（年）＝ 年合计 − 管理费 − 利润：费率与反算费率的基数
    const feeBase = totalAnnual - mgmtTotal - profitTotal;

    const vat = params.vatRate / 100;
    const surcharge = SURCHARGE_RATE / 100;
    const diff = params.diffRate / 100;
    const clothingRate = CLOTHING_INPUT_RATE / 100;
    const recruitRate = RECRUIT_INPUT_RATE / 100;

    const generalInput =
      (clothingTotal / (1 + clothingRate)) * clothingRate +
      (recruitTotal / (1 + recruitRate)) * recruitRate;

    const denomDiff = 1 - ((diff * vat) / (1 + vat)) * (1 + surcharge);
    const diffBreakEven = denomDiff > 0 ? roundTo(costNoProfit / denomDiff, 2) : null;

    const denomGeneral = 1 - ((1 + surcharge) * vat) / (1 + vat);
    const generalBreakEven =
      denomGeneral > 0
        ? roundTo((costNoProfit - (1 + surcharge) * generalInput) / denomGeneral, 2)
        : null;

    const method = normalizeMethod(taxMethod);
    const q3 = method === "general" ? generalBreakEven : diffBreakEven;

    return {
      method,
      maxPrice: params.maxPrice,
      months: params.months,
      vat,
      surcharge,
      diff,
      clothingRate,
      recruitRate,
      rows,
      totalPeople,
      totalPosts,
      shiftPosts,
      shiftPeople,
      totalMonthly,
      totalAnnual,
      salaryIns,
      clothingTotal,
      recruitTotal,
      mgmtTotal,
      profitTotal,
      costNoProfit,
      feeMgmtRate: hasMgmt ? mgmtRate : null,
      feeProfitRate: hasProfit ? profitRate : null,
      feeIgnored,
      // 按费率计取时的人工成本合计（年）：管理费、利润的计费基数
      feeBase,
      // 按金额填列时反算的实际费率（整表口径）：给「取费」chip 和导出表用
      impliedMgmtRate: impliedRate(mgmtTotal, feeBase),
      impliedProfitRate: impliedRate(profitTotal, feeBase + mgmtTotal),
      generalInput,
      perPersonLimit:
        totalPeople > 0 ? roundTo(params.maxPrice / (params.months * totalPeople), 2) : null,
      q1: params.maxPrice,
      q2: totalAnnual,
      q3,
      diffBreakEven,
      generalBreakEven,
    };
  }

  /* ---------- 装配 ---------- */
  function build(container) {
    const body = el("div", "page-body");
    initGridEvents();

    body.appendChild(el("div", "section-title", "项目参数"));
    const grid = el("div", "cost-params");
    for (const [key, label, dft] of PARAM_DEFS) {
      const row = el("label", "cost-param");
      row.appendChild(el("span", "row-title", label));
      const input = el("input", "input cost-param-input");
      input.type = "text";
      input.inputMode = "decimal";
      input.value = dft;
      input.placeholder = dft;
      input.dataset.key = key;
      input.addEventListener("input", recalc);
      input.addEventListener("blur", () => foldFormula(input, recalc));
      paramInputs[key] = input;
      row.appendChild(input);
      grid.appendChild(row);
    }

    const methodRow = el("div", "cost-param cost-param-method");
    methodRow.appendChild(el("span", "row-title", "计税方式"));
    methodSeg = Segmented(
      TAX_METHODS.map((m) => m.name),
      (idx) => {
        taxMethod = TAX_METHODS[idx] ? TAX_METHODS[idx].key : "diff";
        updateMethodChrome();
        recalc();
      }
    );
    methodRow.appendChild(methodSeg.el);
    grid.appendChild(methodRow);
    body.appendChild(grid);

    body.appendChild(
      el(
        "div",
        "formula",
        "「计税方式」决定报价页第③档保本价、净收益 / 净利率关键指标和导出表的口径；只显示当前这一套，切换后整体换成另一套。选择会随设置和模板保存。"
      )
    );


    warnEl = el("div", "cost-warn");
    body.appendChild(warnEl);

    const auto = el("div", "cost-auto");
    autoPeople = buildChip("计划人数", "autoPeople");
    autoPeople.el.title = "按各班次折算后的实际用工人数（人数 × 班次），成本与人均月限价都按这个数摊";
    autoPerPerson = buildChip("人均月限价", "autoPerPerson");
    autoShift = buildChip("其中倒班岗", "autoShift");
    autoShift.el.title = "班次大于 1 的岗位：编制几个岗、折算多少用工";
    autoFee = buildChip("取费", "autoFee");
    autoFee.el.title = "点开可以填管理费率 / 利润率；留空就按表里「管理费 / 利润」两列的金额算";
    const feeChipWrap = buildFeePopover(autoFee.el);
    auto.append(autoPeople.el, autoPerPerson.el, autoShift.el, feeChipWrap);
    body.appendChild(auto);


    let tabSeg;
    let costPane;
    let quotePane;

    const tabsRow = el("div", "cost-tabs-row");
    tabSeg = Segmented(["成本", "报价"], switchPane);
    tabsRow.appendChild(tabSeg.el);
    const importBtn = el("button", "btn-plain sheet-btn", "导入测算表");
    importBtn.type = "button";
    importBtn.title = "读取本程序导出过的 .xlsx / .csv，把参数、岗位和金额填回来（不用重新录）";
    importBtn.addEventListener("click", onImportTableClick);
    tabsRow.appendChild(importBtn);
    const exportBtn = el("button", "btn-plain sheet-btn", "导出测算表");
    exportBtn.type = "button";
    exportBtn.title = "导出当前成本表和报价对比（不是模板），文件名为「成本测算-1」，再导出自动变 -2、-3…";
    exportBtn.addEventListener("click", onExportTableClick);
    tabsRow.appendChild(exportBtn);
    body.appendChild(tabsRow);

    costPane = el("div", "cost-pane cost-pane-cost");
    costPane.appendChild(buildTaxBasis());
    const costHead = el("div", "cost-sec-head");
    const costTitle = el("div", "cost-sec-title");
    costTitle.appendChild(el("div", "section-title", "分岗位成本测算（元/人·月，含税）"));
    costTitle.appendChild(buildHelp(TABLE_HELP, "成本表怎么填、快捷键、导入导出"));
    costHead.appendChild(costTitle);
    const actions = el("div", "cost-actions");
    const addRowBtn = el("button", "btn-plain sheet-btn", "＋ 岗位");
    addRowBtn.type = "button";
    addRowBtn.title = "增加一个岗位行";
    addRowBtn.addEventListener("click", addRow);
    const addItemBtn = el("button", "btn-plain sheet-btn", "＋ 成本项");
    addItemBtn.type = "button";
    addItemBtn.title = "增加一个可自定义名称的成本列";
    addItemBtn.addEventListener("click", addCostItem);
    actions.append(addRowBtn, addItemBtn);
    costHead.appendChild(actions);
    costPane.appendChild(costHead);
    costPane.appendChild(buildSalaryHint());
    costPane.appendChild(buildCostTable());
    costPane.appendChild(buildGapBar());
    costPane.appendChild(buildTaxSplit());
    const costFormulaPanel = buildFormulaPanel("成本计算公式", COST_FORMULAS);
    costFormulaCurrent = costFormulaPanel.current;
    costPane.appendChild(costFormulaPanel.el);
    const nextBtn = el("button", "btn-wide cost-next", "下一步：报价");
    nextBtn.type = "button";
    nextBtn.title = "切到报价页签，查看三档报价与税负对比";
    nextBtn.addEventListener("click", () => tabSeg.setIndex(1, true));
    costPane.appendChild(nextBtn);
    body.appendChild(costPane);

    quotePane = el("div", "cost-pane cost-pane-quote hidden");
    const quoteHead = el("div", "cost-sec-head");
    quoteHead.appendChild(el("div", "section-title", "报价与税负测算（元）"));
    quotePane.appendChild(quoteHead);
    quotePane.appendChild(buildQuoteTable());
    quotePane.appendChild(buildKeyCards());
    quotePane.appendChild(buildBidSim());
    const quoteFormulaPanel = buildFormulaPanel("报价计算公式", QUOTE_FORMULAS);
    quoteFormulaCurrent = quoteFormulaPanel.current;
    quotePane.appendChild(quoteFormulaPanel.el);
    quotePane.appendChild(buildNotes());
    const backBtn = el("button", "btn-plain cost-back", "← 返回成本");
    backBtn.type = "button";
    backBtn.addEventListener("click", () => tabSeg.setIndex(0, true));
    quotePane.appendChild(backBtn);
    body.appendChild(quotePane);

    App.templates.attach(body, "cost", {
      getState: tplGetState,
      setState: tplSetState,
      saveHint: "把整张成本表（参数、岗位、金额）存成模板，套用后改数字即可重算",
      confirmApply: tplConfirmApply,
      confirmReset: tplConfirmReset,
    });

    container.appendChild(body);
    bindDropImport(body);
    rebuildTable();
    recalc();

    function switchPane(idx) {
      if (!costPane || !quotePane) return;
      const quote = idx === 1;
      costPane.classList.toggle("hidden", quote);
      quotePane.classList.toggle("hidden", !quote);
      const sc = container.closest(".page-scroll");
      if (sc) sc.scrollTop = 0;
    }
  }

  function buildFormulaPanel(title, text) {
    const wrap = el("div", "cost-formula-wrap");
    const head = el("div", "cost-sec-head");
    head.appendChild(el("div", "section-title", title));
    const btn = el("button", "btn-plain sheet-btn", "展开");
    btn.type = "button";
    head.appendChild(btn);
    wrap.appendChild(head);

    const panel = el("div", "cost-formulas hidden");
    panel.appendChild(el("pre", "cost-formula-text", text));
    const current = el("div", "cost-formula-current", "");
    panel.appendChild(current);
    wrap.appendChild(panel);

    btn.addEventListener("click", () => {
      panel.classList.toggle("hidden");
      btn.textContent = panel.classList.contains("hidden") ? "展开" : "收起";
    });
    return { el: wrap, current };
  }

  function buildTaxValue(label, color, key) {
    const box = el("div", "cost-tax-value");
    const labelEl = el("span", "cost-tax-label", label);
    const value = el("b", "cost-tax-num", "--");
    value.dataset.tax = key;
    value.style.color = color;
    box.append(labelEl, value);
    return {
      el: box,
      set: (text) => (value.textContent = text),
      setLabel: (text) => (labelEl.textContent = text),
    };
  }

  function buildTaxBasis() {
    const box = el("div", "cost-tax-note");
    taxBasis.title = el("div", "cost-tax-title", "计税口径");
    box.appendChild(taxBasis.title);
    box.appendChild(
      el(
        "div",
        "cost-tax-text",
        "成本合计（不含利润）是差额纳税 / 一般计税共用口径：含税成本，不拆增值税。顶部「计税方式」决定当前口径，这里只显示该口径的净收益；切换后换成另一套，不再并列，避免看混。"
      )
    );
    const row = el("div", "cost-tax-values");
    row.appendChild(el("span", "cost-tax-scope", "按本表测算报价："));
    taxBasis.diff = buildTaxValue("差额纳税净收益", "var(--warn)", "diff");
    taxBasis.general = buildTaxValue("一般计税净收益", "var(--purple)", "general");
    row.append(taxBasis.diff.el, taxBasis.general.el);
    box.appendChild(row);
    return box;
  }

  function buildChip(label, key) {
    const box = el("div", "cost-chip");
    box.dataset.key = key;
    box.appendChild(el("span", "", label));
    const value = el("b", "", "--");
    box.appendChild(value);
    return { el: box, set: (text) => (value.textContent = text) };
  }

  /** 取费率输入框：留空＝按表里金额；填了＝对应列自动算。挂在「取费」弹层里 */
  function makeFeeInput(key, label, note) {
    const input = el("input", "input cost-fee-input");
    input.type = "text";
    input.inputMode = "decimal";
    input.value = "";
    input.placeholder = "留空";
    input.dataset.key = key;
    input.title = `留空＝按表里手填金额；填了自动 = ${note}`;
    input.addEventListener("input", recalc);
    input.addEventListener("blur", () => foldFormula(input, recalc));
    input.addEventListener("click", (e) => e.stopPropagation());
    paramInputs[key] = input;
    return input;
  }

  /**
   * 「取费」chip 点开的小浮层：填管理费率 / 利润率。
   * 放在这里而不是参数区 —— 用户明确不要那两个框占参数区的位置；
   * 显示（反算的实际费率）和填写都在同一个地方。
   */
  function buildFeePopover(chipEl) {
    const wrap = el("span", "cost-fee-wrap");
    chipEl.classList.add("is-clickable");
    const pop = el("div", "cost-fee-pop hidden");
    pop.appendChild(el("div", "cost-fee-pop-title", "取费比例"));
    for (const [key, label, note] of FEE_DEFS) {
      const row = el("label", "cost-fee-row");
      row.appendChild(el("span", "cost-fee-row-title", label));
      row.appendChild(makeFeeInput(key, label, note));
      pop.appendChild(row);
    }
    pop.appendChild(
      el(
        "div",
        "cost-fee-pop-note",
        "留空＝按表里「管理费 / 利润」两列的金额算；填了就按费率自动算，这两列变只读。"
      )
    );
    const clear = el("button", "btn-plain cost-fee-clear", "清空两项");
    clear.type = "button";
    clear.addEventListener("click", (e) => {
      e.stopPropagation();
      for (const [key] of FEE_DEFS) {
        const input = paramInputs[key];
        if (input) input.value = "";
      }
      recalc();
      App.util.toast("已清空费率，改回按表里金额算");
    });
    pop.appendChild(clear);
    pop.addEventListener("click", (e) => e.stopPropagation());
    chipEl.addEventListener("click", (e) => {
      e.stopPropagation();
      const show = pop.classList.contains("hidden");
      closeAllHelp();
      pop.classList.toggle("hidden", !show);
      chipEl.classList.toggle("is-open", show);
    });
    bindHelpDismiss();
    helpPops.push({ pop, btn: chipEl });
    wrap.append(chipEl, pop);
    return wrap;
  }

  /**
   * 问号说明：点一下在下方弹一小块文字，点别处或按 Esc 收起。
   * 长说明（快捷键、复制粘贴、算式这些）放这里，页面上不再铺一大段。
   */
  let helpPops = [];
  let helpBound = false;
  function closeAllHelp() {
    for (const it of helpPops) {
      it.pop.classList.add("hidden");
      it.btn.classList.remove("is-open");
    }
  }
  function bindHelpDismiss() {
    if (helpBound) return;
    helpBound = true;
    document.addEventListener("click", closeAllHelp);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeAllHelp();
    });
  }
  function buildHelp(text, label) {
    const wrap = el("span", "cost-help");
    const btn = el("button", "cost-help-btn", "?");
    btn.type = "button";
    btn.title = `看说明：${label || "这一块怎么用"}`;
    const pop = el("div", "cost-help-pop", text);
    pop.classList.add("hidden");
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const show = pop.classList.contains("hidden");
      closeAllHelp();
      pop.classList.toggle("hidden", !show);
      btn.classList.toggle("is-open", show);
    });
    pop.addEventListener("click", (e) => e.stopPropagation());
    bindHelpDismiss();
    helpPops.push({ pop, btn });
    wrap.append(btn, pop);
    return wrap;
  }

  function buildCostTable() {
    const wrap = el("div", "cost-table-wrap");
    tableEl = el("table", "cost-table");
    theadEl = el("thead");
    tableEl.appendChild(theadEl);
    tbody = el("tbody");
    tableEl.appendChild(tbody);
    wrap.appendChild(tableEl);
    return wrap;
  }

  /* ---------- 表内区域选择：拖选一片单元格 → Ctrl+C → 点目标格粘贴 ---------- */
  const GRID_FIXED_KEYS = ["name", "people", "shift"];

  /** 可编辑列的顺序：岗位、人数、班次、各成本项 */
  function gridKeys() {
    return GRID_FIXED_KEYS.concat(costItems.map((item) => item.key));
  }

  function cellAt(r, c) {
    const row = gridInputs[r];
    return row ? row[c] || null : null;
  }

  function selRect() {
    if (!gridSel) return null;
    return {
      r0: Math.min(gridSel.r0, gridSel.r1),
      r1: Math.max(gridSel.r0, gridSel.r1),
      c0: Math.min(gridSel.c0, gridSel.c1),
      c1: Math.max(gridSel.c0, gridSel.c1),
    };
  }

  function paintGridSel() {
    if (!tableEl) return;
    tableEl.querySelectorAll(".is-grid-sel").forEach((n) => n.classList.remove("is-grid-sel"));
    const rect = selRect();
    if (!rect) return;
    for (let r = rect.r0; r <= rect.r1; r++) {
      for (let c = rect.c0; c <= rect.c1; c++) {
        const input = cellAt(r, c);
        if (input) input.classList.add("is-grid-sel");
      }
    }
  }

  function setGridSel(r0, c0, r1, c1) {
    gridSel = { r0, c0, r1, c1 };
    paintGridSel();
  }

  function clearGridSel() {
    if (!gridSel) return;
    gridSel = null;
    paintGridSel();
  }

  function gridCopyText() {
    const rect = selRect();
    if (!rect) return "";
    const keys = gridKeys();
    const lines = [];
    for (let r = rect.r0; r <= rect.r1; r++) {
      const cells = [];
      for (let c = rect.c0; c <= rect.c1; c++) {
        const key = keys[c];
        const p = positions[r];
        // 按费率自动算的列：复制算出来的值，不是底下存的手填值
        if (p && key && feeLock[key] && lastCalc && lastCalc.rows[r]) {
          const v = lastCalc.rows[r].vals[key];
          cells.push(typeof v === "number" && isFinite(v) ? String(roundTo(v, 2)) : "");
          continue;
        }
        cells.push(p && key ? String(p[key] == null ? "" : p[key]) : "");
      }
      lines.push(cells.join("\t"));
    }
    return lines.join("\r\n");
  }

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

  function copyGridSel() {
    const rect = selRect();
    const text = gridCopyText();
    if (!rect || !text) return Promise.resolve(false);
    // 留一份在表格上：WebView 偶尔不给剪贴板权限时，靠它兜底也能看出复制了什么
    if (tableEl) tableEl.dataset.lastCopy = text;
    const rows = rect.r1 - rect.r0 + 1;
    const cols = rect.c1 - rect.c0 + 1;
    const done = (ok) => {
      if (ok) App.util.toast(`已复制 ${rows} 行 × ${cols} 列，点目标格后粘贴`);
      else App.util.toast("系统剪贴板被占用，已记在表内：点目标格按 Ctrl+V 仍可粘贴", "error");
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

  function parseGridText(text) {
    const lines = String(text).replace(/\r\n?/g, "\n").split("\n");
    while (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
    return lines.map((line) => line.split("\t"));
  }

  /** 从 Excel / 本程序复制来的数字可能带千分位、货币符号或「元」，先洗掉再交给计算 */
  function cleanGridValue(key, raw) {
    const text = String(raw == null ? "" : raw).trim();
    if (key === "name") return text;
    // 中间有空格（比如「60 100」被当成一格）就别猜，原样留着让计算去报错
    if (/\s/.test(text)) return text;
    return text.replace(/[¥￥,，]/g, "").replace(/元$/, "");
  }

  function pasteGrid(rows, r0, c0) {
    const keys = gridKeys();
    if (!keys.length || !rows.length) return;
    const cols = rows.reduce((m, line) => Math.max(m, line.length), 0);

    // 行不够就补空行（最多 MAX_ROWS），像 Excel 那样直接往下铺
    const want = Math.min(r0 + rows.length, MAX_ROWS);
    let grew = false;
    while (positions.length < want) {
      positions.push(emptyPosition());
      grew = true;
    }
    if (grew) rebuildRows();

    let filled = 0;
    let skipped = 0;
    rows.forEach((line, dr) => {
      const r = r0 + dr;
      if (r < 0 || r >= positions.length) return;
      line.forEach((raw, dc) => {
        const c = c0 + dc;
        if (c < 0 || c >= keys.length) return;
        const key = keys[c];
        // 按费率自动算的两列不接粘贴，避免粘进去的数和显示的数对不上
        if (feeLock[key]) {
          skipped += 1;
          return;
        }
        const value = cleanGridValue(key, raw);
        positions[r][key] = value;
        const input = cellAt(r, c);
        if (input) input.value = value;
        filled += 1;
      });
    });
    recalc();
    setGridSel(
      r0,
      c0,
      Math.min(r0 + rows.length - 1, positions.length - 1),
      Math.min(c0 + cols - 1, keys.length - 1)
    );
    const cut = r0 + rows.length > MAX_ROWS || c0 + cols > keys.length;
    const skipNote = skipped ? `，${skipped} 格按费率自动算没粘` : "";
    App.util.toast(
      cut
        ? `已粘贴 ${filled} 个单元格${skipNote}，超出 ${MAX_ROWS} 行 / ${keys.length} 列的部分没粘`
        : `已粘贴 ${filled} 个单元格${skipNote}`
    );
    // 粘贴是代码改的状态，不走 input 事件，这里补一次，让草稿别丢
    document.dispatchEvent(new Event("page-state-applied"));
  }

  function onCellMouseDown(e, r, c) {
    if (e.button !== 0) return;
    lastCell = { r, c };
    mouseDetail = e.detail; // 1 = 单击（按 Excel 习惯全选内容），2 = 双击（把光标放到点的位置改字）
    // Shift + 点击：从原来那一格扩到这一格
    if (e.shiftKey && gridSel) {
      e.preventDefault();
      setGridSel(gridSel.r0, gridSel.c0, r, c);
      return;
    }
    gridDrag = { r, c, x: e.clientX, y: e.clientY, moved: false };
  }

  /** 这一格的内容是不是「全选着」（单击进来就是，Backspace 一下应当清空整格） */
  function isAllSelected(input) {
    if (!input || !input.value) return false;
    try {
      return input.selectionStart === 0 && input.selectionEnd === input.value.length;
    } catch (err) {
      return false;
    }
  }

  /** 焦点移到 (r, c) 并全选：跳过去就能直接输入覆盖，和扩展计算一致 */
  function focusCell(r, c) {
    const input = cellAt(r, c);
    if (!input) return false;
    input.focus();
    try {
      input.select();
    } catch (err) {
      /* 忽略 */
    }
    return true;
  }

  /**
   * 方向键式跳转（Excel 习惯）：
   *   回车 / Shift+回车：下一行 / 上一行，同一列
   *   Tab / Shift+Tab：右一格 / 左一格，行末折到下一行行首；到表格末尾转回第一格
   * 返回 true 表示这个键已经被表格接管（调用方要 preventDefault，
   * 否则 Tab 会跳到「×」删除按钮上）。
   */
  function handleNavKey(e, r, c) {
    if (e.key !== "Enter" && e.key !== "Tab") return false;
    const lastC = gridKeys().length - 1;
    const lastR = positions.length - 1;
    if (lastC < 0 || lastR < 0) return true;
    let nr = r;
    let nc = c;
    if (e.key === "Enter") {
      nr = e.shiftKey ? r - 1 : r + 1;
      if (nr < 0) nr = 0;
      if (nr > lastR) nr = lastR;
    } else {
      nc = e.shiftKey ? c - 1 : c + 1;
      if (nc > lastC) {
        nc = 0;
        nr = r + 1;
      } else if (nc < 0) {
        nc = lastC;
        nr = r - 1;
      }
      // 和 Excel 一样：走到表格末尾继续按 Tab 就转回第一格（Shift+Tab 反过来）
      if (nr > lastR) {
        nr = 0;
        nc = 0;
      } else if (nr < 0) {
        nr = lastR;
        nc = lastC;
      }
    }
    if (gridSel) clearGridSel();
    focusCell(nr, nc);
    return true;
  }

  /** 进入某格时的内容：Esc 撤销本次编辑（Excel 习惯），恢复成这个值 */
  function rememberEditStart(input, r, c) {
    editStart = { r, c, key: gridKeys()[c] || "", value: input.value };
  }

  function undoCellEdit(input, r, c) {
    if (!editStart || editStart.r !== r || editStart.c !== c) return false;
    const key = editStart.key;
    if (feeLock[key]) return false; // 自动算的格子没有「撤销」这回事
    if (key && positions[r]) positions[r][key] = editStart.value;
    input.value = editStart.value;
    try {
      input.setSelectionRange(input.value.length, input.value.length);
    } catch (err) {
      /* 忽略 */
    }
    recalc();
    document.dispatchEvent(new Event("page-state-applied"));
    return true;
  }

  /**
   * 方向键：和扩展计算一样，内容全选或光标贴边时移到相邻单元格，否则留给文字编辑
   * （Excel 里方向键既是「移位」又是「移光标」，靠这两条区分意图）。
   */
  function moveByArrow(input, r, c, key) {
    const len = input.value.length;
    const selAll = len > 0 && input.selectionStart === 0 && input.selectionEnd === len;
    const atStart = input.selectionStart === 0 && input.selectionEnd === 0;
    const atEnd = input.selectionStart === len && input.selectionEnd === len;
    let nr = r;
    let nc = c;
    if (key === "ArrowUp" && (selAll || atStart)) nr = r - 1;
    else if (key === "ArrowDown" && (selAll || atEnd)) nr = r + 1;
    else if (key === "ArrowLeft" && (selAll || atStart)) nc = c - 1;
    else if (key === "ArrowRight" && (selAll || atEnd)) nc = c + 1;
    else return false;
    // 到了表格边上就吃掉这次按键（不然光标被顶到文字另一头，看着像跳了）
    if (nr < 0 || nr > positions.length - 1 || nc < 0 || nc > gridKeys().length - 1) return true;
    if (gridSel) clearGridSel();
    focusCell(nr, nc);
    return true;
  }

  function onCellKeyDown(e) {
    const r = Number(e.target.dataset.row);
    const c = Number(e.target.dataset.col);
    // 输入法正在选字：回车 / Tab / Esc 都是给输入法的，不能拿去跳格
    if (e.isComposing || e.keyCode === 229) return;
    if (handleNavKey(e, r, c)) {
      e.preventDefault();
      return;
    }
    if (moveByArrow(e.target, r, c, e.key)) {
      e.preventDefault();
      return;
    }
    if (e.key === "Escape" && gridSel) {
      e.preventDefault();
      clearGridSel();
      return;
    }
    if (e.key === "Escape" && undoCellEdit(e.target, r, c)) {
      e.preventDefault();
      return;
    }
    // 选了一片格子（哪怕只选了一格）：Delete / Backspace 直接清空它们
    if ((e.key === "Delete" || e.key === "Backspace") && gridSel) {
      const rect = selRect();
      if (rect) {
        e.preventDefault();
        clearGridValues(rect);
        return;
      }
    }
    // 格子里内容是全选状态（刚单击进来就是这样）：Backspace / Delete 清空整格，和 Excel 一致
    if ((e.key === "Delete" || e.key === "Backspace") && isAllSelected(e.target)) {
      e.preventDefault();
      clearGridValues({ r0: r, c0: c, r1: r, c1: c });
      return;
    }
    if (!(e.ctrlKey || e.metaKey)) return;
    if (String(e.key || "").toLowerCase() !== "c") return;
    if (!gridSel) return; // 单格交给浏览器原生复制文字
    e.preventDefault();
    copyGridSel();
  }

  function clearGridValues(rect) {
    const keys = gridKeys();
    let cleared = 0;
    let locked = 0;
    for (let r = rect.r0; r <= rect.r1; r++) {
      for (let c = rect.c0; c <= rect.c1; c++) {
        const key = keys[c];
        if (!key || !positions[r]) continue;
        if (feeLock[key]) {
          locked += 1; // 按费率自动算的两列不清
          continue;
        }
        positions[r][key] = "";
        const input = cellAt(r, c);
        if (input) input.value = "";
        cleared += 1;
      }
    }
    recalc();
    document.dispatchEvent(new Event("page-state-applied"));
    // 整片都在自动列上：别让人以为按键没反应
    if (!cleared && locked) App.util.toast("管理费 / 利润按费率自动算，要清空先去掉顶部费率", "error");
  }

  /** 从粘贴事件里取纯文本：先读系统剪贴板，读不到再退回表内最近一次复制的内容 */
  function pasteTextOf(e) {
    const cd = e && (e.clipboardData || window.clipboardData);
    let raw = "";
    try {
      raw = cd ? cd.getData("text/plain") || cd.getData("text") || "" : "";
    } catch (err) {
      raw = "";
    }
    return raw || (tableEl && tableEl.dataset.lastCopy) || "";
  }

  /** 粘贴落点：有框选就用选区左上角（Excel 习惯），没有就用最近点过的格子 */
  function pasteAnchor() {
    if (gridSel) {
      return { r: Math.min(gridSel.r0, gridSel.r1), c: Math.min(gridSel.c0, gridSel.c1) };
    }
    return lastCell ? { r: lastCell.r, c: lastCell.c } : null;
  }

  /**
   * 选中一片后直接敲字符：按 Excel 的习惯落到选区左上角、替换原值，
   * 再把焦点交给这个格子 —— 接着敲的字就是正常编辑，不用先点一下。
   */
  function typeIntoSelection(ch) {
    const rect = selRect();
    if (!rect) return;
    const input = cellAt(rect.r0, rect.c0);
    if (!input) return;
    // 落在按费率自动算的格子上：不接管，提示去改顶部费率
    const key = gridKeys()[rect.c0];
    if (feeLock[key]) {
      clearGridSel();
      App.util.toast("这一列按费率自动算，改顶部「管理费率 / 利润率」即可");
      return;
    }
    clearGridSel();
    input.value = ch;
    try {
      input.focus();
    } catch (err) {
      /* 忽略 */
    }
    try {
      input.setSelectionRange(ch.length, ch.length);
    } catch (err) {
      /* 忽略 */
    }
    // 走格子自己的 input 监听：positions、重算、草稿落盘都复用同一条路
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function onCellPaste(e) {
    // 系统剪贴板不可用（WebView 权限受限）时，退回表内最近一次复制的内容
    const text = pasteTextOf(e);
    if (!text) {
      // 剪贴板对象都没有（权限受限）：说一句，别让用户以为点了没反应
      if (!(e && e.clipboardData)) {
        App.util.toast("没读到剪贴板内容：先点一下目标格再按 Ctrl+V", "error");
      }
      return;
    }
    const rows = parseGridText(text);
    if (rows.length === 1 && rows[0].length === 1) return; // 单个值按普通粘贴处理
    e.preventDefault();
    // 落点＝粘贴时所在的格子；拿不到坐标再退回最近点过的格子
    const box = e.target && e.target.dataset && e.target.dataset.row != null ? e.target : null;
    const target = box
      ? { r: Number(box.dataset.row), c: Number(box.dataset.col) }
      : pasteAnchor();
    if (!target) return;
    pasteGrid(rows, target.r, target.c);
  }

  /**
   * 焦点不在格子上时的粘贴（拖选一片之后、点过格子又点到空白处都很常见）：
   * 这类 Ctrl+V 不会落到任何输入框，只能由 document 接住，否则用户看到的
   * 就是「复制了却粘不进来」，而且没有任何提示。
   */
  function onDocPaste(e) {
    if (!tableEl || tableEl.getClientRects().length === 0) return; // 页面不在当前
    const t = e.target;
    // 别的输入框（最高限价、让价等）自己处理，不抢
    if (t && t.tagName && /^(INPUT|TEXTAREA)$/.test(t.tagName)) return;
    if (!gridSel && !lastCell) return; // 没在任何格子上操作过，别乱粘
    const text = pasteTextOf(e);
    if (!text) return;
    const anchor = pasteAnchor();
    if (!anchor) return;
    e.preventDefault();
    pasteGrid(parseGridText(text), anchor.r, anchor.c);
  }

  function bindGridCell(input, r, c) {
    input.dataset.row = String(r);
    input.dataset.col = String(c);
    input.addEventListener("mousedown", (e) => onCellMouseDown(e, r, c));
    input.addEventListener("focus", () => {
      lastCell = { r, c };
      rememberEditStart(input, r, c);
      // Excel 习惯：单击进来（不是双击改字）就把内容全选，接着敲的数直接覆盖，
      // Backspace / Delete 一下清空整格；要改某一位就双击进来，光标落在点的位置
      if (mouseDetail < 2) {
        try {
          input.select();
        } catch (err) {
          /* 忽略 */
        }
      }
      mouseDetail = 0;
    });
    input.addEventListener("keydown", onCellKeyDown);
    input.addEventListener("paste", onCellPaste);
  }

  /** 拖选时跟随鼠标画选区；document 级只注册一次 */
  function initGridEvents() {
    document.addEventListener("mousemove", (e) => {
      if (!gridDrag) return;
      if (!gridDrag.moved) {
        if (Math.abs(e.clientX - gridDrag.x) < 4 && Math.abs(e.clientY - gridDrag.y) < 4) return;
        gridDrag.moved = true;
        document.body.classList.add("grid-dragging");
        const active = document.activeElement;
        if (active && active.blur) active.blur();
        try {
          window.getSelection().removeAllRanges();
        } catch (err) {
          /* 拿不到选区就算了 */
        }
      }
      // 优先按事件目标定位（鼠标正压在格子上），取不到再按坐标命中测试
      let cell = e.target && e.target.closest ? e.target.closest(".cost-cell-input") : null;
      if (!cell) {
        const hit = document.elementFromPoint(e.clientX, e.clientY);
        cell = hit && hit.closest ? hit.closest(".cost-cell-input") : null;
      }
      if (!cell || cell.dataset.row == null || cell.dataset.col == null) return;
      const r = Number(cell.dataset.row);
      const c = Number(cell.dataset.col);
      if (!Number.isFinite(r) || !Number.isFinite(c)) return;
      setGridSel(gridDrag.r, gridDrag.c, r, c);
    });

    document.addEventListener("mouseup", () => {
      if (!gridDrag) return;
      const moved = gridDrag.moved;
      gridDrag = null;
      document.body.classList.remove("grid-dragging");
      if (!moved) clearGridSel(); // 只是点一下：取消选区，照常进输入框
    });

    // 拖选后焦点已经离开输入框，复制/取消要在 document 上再接一层
    document.addEventListener("paste", onDocPaste, true);
    document.addEventListener("keydown", (e) => {
      if (!gridSel) return;
      if (!tableEl || tableEl.getClientRects().length === 0) {
        clearGridSel(); // 已经切到别的页面了，别再复制旧选区
        return;
      }
      const t = e.target;
      // 格子里由它自己处理；其余输入框（最高限价、让价工具栏等）也不能被当成选区操作
      if (t && t.tagName && /^(INPUT|TEXTAREA)$/.test(t.tagName)) return;
      // 拖选后焦点在 body 上：回车 / Tab 也要按 Excel 习惯走，否则 Tab 会跳进「×」删除按钮
      if (e.isComposing || e.keyCode === 229) return;
      const rect0 = selRect();
      if (rect0 && handleNavKey(e, rect0.r0, rect0.c0)) {
        e.preventDefault();
        return;
      }
      if (e.key === "Escape") {
        clearGridSel();
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        const rect = selRect();
        if (rect) clearGridValues(rect);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && String(e.key || "").toLowerCase() === "c") {
        e.preventDefault();
        copyGridSel();
        return;
      }
      // 选中一片后直接敲字（Excel 习惯）：字落到选区左上角，替换原内容，焦点跟过去
      if (!e.ctrlKey && !e.metaKey && !e.altKey && typeof e.key === "string" && e.key.length === 1) {
        e.preventDefault();
        typeIntoSelection(e.key);
      }
    });

    // 点到表格外面就取消选区，免得 Ctrl+C 复制到看不见的旧区域
    document.addEventListener(
      "mousedown",
      (e) => {
        if (!gridSel) return;
        if (tableEl && tableEl.contains(e.target)) return;
        clearGridSel();
      },
      true
    );

    // 拖到窗口外松开、或 Alt+Tab 切走时收不到 mouseup，这里兜底收尾
    window.addEventListener("blur", () => {
      if (dragItemKey) endItemDrag(); // 拖列时窗口失焦，把拖拽状态收掉
      if (!gridDrag) return;
      gridDrag = null;
      document.body.classList.remove("grid-dragging");
    });
  }

  let dragItemKey = null;
  let dragOverTh = null;
  let dragAfter = false;

  /** 指针落在这一列的后半段 → 插到它右边，否则插到左边 */
  function dropAfter(ev, th) {
    const r = th.getBoundingClientRect();
    return ev.clientX > r.left + r.width / 2;
  }

  function clearDropHint() {
    if (!theadEl) return;
    for (const th of theadEl.querySelectorAll(".cost-th-item")) {
      th.classList.remove("drop-target", "drop-after");
    }
  }

  function endItemDrag() {
    dragItemKey = null;
    dragOverTh = null;
    dragAfter = false;
    document.body.classList.remove("cost-col-dragging");
    if (!theadEl) return;
    for (const th of theadEl.querySelectorAll(".cost-th-item")) {
      th.classList.remove("is-dragging", "drop-target", "drop-after");
    }
  }

  /** 按住把手开始拖：document 上跟 mousemove / mouseup，松手时按落点换列序 */
  function startItemDrag(key) {
    const thead = theadEl;
    if (!thead) return;
    dragItemKey = key;
    document.body.classList.add("cost-col-dragging");
    const srcTh = thead.querySelector('.cost-th-item[data-item="' + key + '"]');
    if (srcTh) srcTh.classList.add("is-dragging");

    const onMove = (ev) => {
      if (!dragItemKey) return;
      const ths = [].slice.call(thead.querySelectorAll(".cost-th-item"));
      let hit = null;
      for (const th of ths) {
        const r = th.getBoundingClientRect();
        if (ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top - 6 && ev.clientY <= r.bottom + 40) {
          hit = th;
          break;
        }
      }
      clearDropHint();
      if (!hit) {
        dragOverTh = null;
        return;
      }
      dragOverTh = hit;
      dragAfter = dropAfter(ev, hit);
      hit.classList.add("drop-target");
      hit.classList.toggle("drop-after", dragAfter);
    };

    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      const from = dragItemKey;
      const to = dragOverTh;
      const after = dragAfter;
      endItemDrag();
      if (!from || !to) return;
      const toKey = to.dataset.item;
      if (!toKey || toKey === from) return;
      moveCostItem(from, toKey, after);
    };

    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }

  /** 把一个成本项挪到另一个的前/后（列序即 costItems 顺序，草稿和模板都按这个存） */
  function moveCostItem(fromKey, toKey, after) {
    const from = costItems.findIndex((it) => it.key === fromKey);
    if (from < 0) return;
    const [item] = costItems.splice(from, 1);
    let to = costItems.findIndex((it) => it.key === toKey);
    if (to < 0) {
      costItems.splice(from, 0, item);
      return;
    }
    if (after) to += 1;
    costItems.splice(to, 0, item);
    rebuildTable();
    recalc();
    document.dispatchEvent(new Event("page-state-applied"));
    App.util.toast(`「${item.label || "成本项"}」已挪到${after ? "后" : "前"}一列`);
  }

  function renderHeader() {
    if (!theadEl) return;
    theadEl.textContent = "";
    const tr = el("tr");
    tr.appendChild(el("th", "cost-th-name", "岗位"));
    tr.appendChild(el("th", "cost-th-people", "人数"));
    const shiftTh = el("th", "cost-th-shift", "班次");
    shiftTh.title = "白班填 1（或留空）；两班倒填 2；24 小时三班倒填 3；四班三运转填 4。";
    tr.appendChild(shiftTh);
    const headTh = el("th", "cost-th-head", "折算人数");
    headTh.title = "折算人数 ＝ 人数 × 班次；工资、保险等各项成本都按折算人数计";
    tr.appendChild(headTh);
    for (const item of costItems) {
      const th = el("th", "cost-th-item");
      // 拖动换列序：抓左边的小把手（不用 HTML5 drag —— 嵌在输入框边上不稳，改成鼠标按住拖）
      const grip = el("span", "cost-th-grip", "⠿");
      grip.title = "按住拖动，换这一列的位置";
      th.dataset.item = item.key;
      th.appendChild(grip);
      // 表头（除输入框、删除按钮）按住就能拖，把手只是提示
      th.addEventListener("mousedown", (e) => {
        if (e.button !== 0) return;
        if (e.target.closest("input, .cost-head-del")) return;
        e.preventDefault();
        startItemDrag(item.key);
      });
      const box = el("div", "cost-head-box");
      const input = el("input", "cost-head-input");
      input.type = "text";
      input.value = item.label;
      input.title = "成本项名称（可改）";
      input.dataset.item = item.key;
      input.addEventListener("input", () => {
        item.label = input.value;
        recalc();
      });
      const del = el("button", "cost-head-del", "×");
      del.type = "button";
      del.title = "删除这个成本项";
      del.addEventListener("click", () => askRemoveCostItem(item.key));
      box.append(input, del);
      th.appendChild(box);
      tr.appendChild(th);
    }
    for (const label of ["人均月合计", "月合计", "年合计"]) tr.appendChild(el("th", "cost-th-calc", label));
    theadEl.appendChild(tr);
  }

  function syncTableWidth() {
    if (!tableEl) return;
    // 岗位 132 + 人数 52 + 班次 44 + 折算人数 64 + 三个合计列 252
    tableEl.style.minWidth = Math.max(1050, 544 + costItems.length * 84) + "px";
  }

  function buildRow(i) {
    const p = positions[i];
    const tr = el("tr", "cost-row");
    const cells = [];

    const nameTd = el("td", "cost-cell-name cost-td-name");
    const nameBox = el("div", "cost-name-box");
    const del = el("button", "cost-del", "×");
    del.type = "button";
    del.title = "删除这一行";
    del.addEventListener("click", () => askRemoveRow(i));
    const nameInput = el("input", "cost-cell-input name");
    nameInput.type = "text";
    nameInput.value = p.name;
    nameInput.placeholder = "岗位名称";
    nameInput.dataset.key = "name";
    nameInput.dataset.row = String(i);
    nameInput.addEventListener("input", () => {
      positions[i].name = nameInput.value;
      recalc();
    });
    bindGridCell(nameInput, i, 0);
    cells.push(nameInput);
    nameBox.append(del, nameInput);
    nameTd.appendChild(nameBox);
    tr.appendChild(nameTd);

    const fields = {};

    const peopleTd = el("td", "cost-td-people");
    const peopleInput = el("input", "cost-cell-input int");
    peopleInput.type = "text";
    peopleInput.inputMode = "decimal";
    peopleInput.value = p.people || "";
    peopleInput.placeholder = "0";
    peopleInput.dataset.key = "people";
    peopleInput.dataset.row = String(i);
    peopleInput.addEventListener("input", () => {
      positions[i].people = peopleInput.value;
      recalc();
    });
    peopleInput.addEventListener("blur", () => {
      foldFormula(peopleInput, (plain) => {
        positions[i].people = plain;
        recalc();
      });
    });
    fields.people = peopleInput;
    peopleTd.appendChild(peopleInput);
    tr.appendChild(peopleTd);
    bindGridCell(peopleInput, i, 1);
    cells.push(peopleInput);

    const shiftTd = el("td", "cost-td-shift");
    const shiftInput = el("input", "cost-cell-input shift");
    shiftInput.type = "text";
    shiftInput.inputMode = "decimal";
    shiftInput.value = p.shift || "";
    shiftInput.placeholder = "1";
    shiftInput.title = "白班 1；两班倒 2；24 小时三班倒 3；四班三运转 4";
    shiftInput.dataset.key = "shift";
    shiftInput.dataset.row = String(i);
    shiftInput.addEventListener("input", () => {
      positions[i].shift = shiftInput.value;
      recalc();
    });
    shiftInput.addEventListener("blur", () => {
      foldFormula(shiftInput, (plain) => {
        positions[i].shift = plain;
        recalc();
      });
    });
    fields.shift = shiftInput;
    shiftTd.appendChild(shiftInput);
    tr.appendChild(shiftTd);
    bindGridCell(shiftInput, i, 2);
    cells.push(shiftInput);

    const headEl = el("div", "cost-num cost-head-num", "—");
    const headTd = el("td", "cost-td-head");
    headTd.appendChild(headEl);
    tr.appendChild(headTd);

    for (const item of costItems) {
      const td = el("td", "cost-td-item");
      const input = el("input", "cost-cell-input");
      input.type = "text";
      input.inputMode = "decimal";
      input.value = p[item.key] || "";
      input.placeholder = "0";
      input.dataset.key = item.key;
      input.dataset.row = String(i);
      input.addEventListener("input", () => {
        positions[i][item.key] = input.value;
        recalc();
      });
      input.addEventListener("blur", () => {
        foldFormula(input, (plain) => {
          positions[i][item.key] = plain;
          recalc();
        });
      });
      fields[item.key] = input;
      bindGridCell(input, i, cells.length);
      cells.push(input);
      td.appendChild(input);
      tr.appendChild(td);
    }

    const kEl = el("div", "cost-num", "—");
    const lEl = el("div", "cost-num", "—");
    const mEl = el("div", "cost-num", "—");
    for (const node of [kEl, lEl, mEl]) {
      const td = el("td", "cost-td-calc");
      td.appendChild(node);
      tr.appendChild(td);
    }

    tbody.appendChild(tr);
    gridInputs[i] = cells;
    rowRefs.push({ tr, del, fields, headEl, kEl, lEl, mEl });
  }

  function buildTotalRow() {
    const tr = el("tr", "cost-total");
    tr.appendChild(el("td", "cost-cell-name cost-td-name", "合计"));
    const posts = el("div", "cost-num", "0");
    const peopleTd = el("td", "cost-td-people");
    peopleTd.appendChild(posts);
    tr.appendChild(peopleTd);
    tr.appendChild(el("td", "cost-td-shift"));
    const headcount = el("div", "cost-num cost-head-num", "0");
    const headTd = el("td", "cost-td-head");
    headTd.appendChild(headcount);
    tr.appendChild(headTd);
    for (let i = 0; i < costItems.length; i++) tr.appendChild(el("td", "cost-td-item"));
    tr.appendChild(el("td", "cost-td-calc"));
    const monthly = el("div", "cost-num", "0.00");
    const annual = el("div", "cost-num", "0.00");
    for (const node of [monthly, annual]) {
      const td = el("td", "cost-td-calc");
      td.appendChild(node);
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
    totals = { posts, headcount, monthly, annual };
  }

  function rebuildRows() {
    if (!tbody) return;
    tbody.textContent = "";
    rowRefs = [];
    gridInputs = [];
    // 行序/列序变了，旧的框选坐标已经对不上，直接作废
    gridSel = null;
    lastCell = null;
    positions.forEach((_, i) => buildRow(i));
    buildTotalRow();
    const disable = positions.length <= 1;
    rowRefs.forEach((refs) => (refs.del.disabled = disable));
  }

  function rebuildTable() {
    renderHeader();
    syncTableWidth();
    rebuildRows();
  }

  function addRow() {
    if (positions.length >= MAX_ROWS) {
      App.util.toast(`最多 ${MAX_ROWS} 行岗位`, "error");
      return;
    }
    positions.push(emptyPosition());
    rebuildRows();
    recalc();
    const last = rowRefs[rowRefs.length - 1];
    if (last) setTimeout(() => last.fields.people.focus(), 0);
  }

  function addCostItem() {
    if (costItems.length >= MAX_COST_ITEMS) {
      App.util.toast(`最多 ${MAX_COST_ITEMS} 个成本项`, "error");
      return;
    }
    itemSeq += 1;
    let key = `x${itemSeq}`;
    while (costItems.some((item) => item.key === key)) {
      itemSeq += 1;
      key = `x${itemSeq}`;
    }
    // 默认名从「其他 N」里挑一个没被占用的，删一列再加一列不会出现两个「其他3」
    const used = new Set(costItems.map((item) => item.label));
    let n = costItems.length + 1;
    while (used.has(`其他${n}`)) n += 1;
    costItems.push({ key, label: `其他${n}` });
    for (const p of positions) p[key] = "";
    rebuildTable();
    recalc();
    const inputs = theadEl.querySelectorAll(".cost-head-input");
    const last = inputs[inputs.length - 1];
    if (last) setTimeout(() => last.focus(), 0);
  }

  function askRemoveRow(i) {
    if (positions.length <= 1) return;
    const p = positions[i];
    const run = () => {
      positions.splice(i, 1);
      // 让价按行索引存，删行时要同步挪，否则下一行的让价会串到这一行
      if (i < bidCuts.length) bidCuts.splice(i, 1);
      rebuildRows();
      recalc();
    };
    if (isRowBlank(p)) return run();
    App.templates.confirm("删除岗位", `「${p.name || "这一行"}」会从成本表里删掉。`, "删除", run);
  }

  function askRemoveCostItem(key) {
    const idx = costItems.findIndex((item) => item.key === key);
    if (idx < 0) return;
    if (costItems.length <= 1) {
      App.util.toast("至少保留一个成本项", "error");
      return;
    }
    const item = costItems[idx];
    const run = () => {
      costItems.splice(idx, 1);
      for (const p of positions) delete p[item.key];
      rebuildTable();
      recalc();
    };
    const used = positions.some((p) => String(p[item.key] || "").trim());
    if (!used) return run();
    App.templates.confirm(
      "删除成本项",
      `「${item.label || "这个成本项"}」整列会从表里删掉。`,
      "删除",
      run
    );
  }

  /* ---------- 限价对比：最高限价 − 年合计 ---------- */
  /* ---------- 班次说明：白班岗与 24 小时岗分开算 ---------- */
  /* ---------- 基本工资参考：表格外的一条提醒，不写进任何单元格 ---------- */
  function buildSalaryHint() {
    const wrap = el("div", "cost-salary-hint");

    const main = el("div", "cost-salary-hint-main");
    main.appendChild(el("span", "cost-salary-hint-tag", "基本工资参考"));
    const expr = el("div", "cost-salary-hint-expr");
    const limitEl = el("b", "cost-salary-hint-limit", "--");
    const otherEl = el("b", "cost-salary-hint-other", "--");
    const capEl = el("b", "cost-salary-hint-cap", "--");
    expr.append(
      el("span", "", "人均月限价 "), limitEl,
      el("span", "cost-salary-hint-op", " − "),
      el("span", "", "其他成本 "), otherEl,
      el("span", "cost-salary-hint-op", " ＝ "),
      el("span", "", "基本工资上限 "), capEl
    );
    main.appendChild(expr);
    wrap.appendChild(main);

    const detail = el("div", "cost-salary-hint-detail", "填好人数与成本项后，这里给出基本工资参考。");
    wrap.appendChild(detail);

    salaryHintRefs = { wrap, limitEl, otherEl, capEl, detail };
    return wrap;
  }

  function salaryHintFlag(delta) {
    const v = Math.abs(delta);
    if (delta > 0.005) return { cls: "is-over", text: "超 " + fmt(v, 2) };
    if (delta < -0.005) return { cls: "is-under", text: "余 " + fmt(v, 2) };
    return { cls: "is-even", text: "刚好" };
  }

  function updateSalaryHint(c) {
    const refs = salaryHintRefs;
    if (!refs.wrap) return;
    const limit = c.perPersonLimit;
    const hasSalary = costItems.some((item) => item.key === "salary");
    const rows = c.rows.filter((r) => !r.blank && r.people > 0);

    if (!hasSalary) {
      clearSalaryHint();
      refs.detail.textContent = "当前成本表没有「基本工资」列，加回该列后这里会给出参考上限。";
      return;
    }
    if (limit == null || !rows.length) {
      clearSalaryHint();
      return;
    }

    // 其他成本 = 人均月合计 − 基本工资；上限 = 人均月限价 − 其他成本。
    // 当前填报值 − 上限，正好等于「该岗位人均月合计 − 人均月限价」，可直接和上方人均价比较。
    const list = rows.map((r) => {
      const salary = r.vals.salary || 0;
      const other = r.perPerson - salary;
      const cap = limit - other;
      const delta = salary - cap;
      return { name: r.name || "未命名岗位", salary, other, cap, delta };
    });
    const sameOther = list.every((x) => Math.abs(x.other - list[0].other) < 0.005);
    // 各岗位其他成本不一样时给区间，别只写「各岗位不同 / 见下方」——
    // 一行里能看见范围，明细仍在下面逐岗位列
    const span = (vals) => {
      const lo = Math.min(...vals);
      const hi = Math.max(...vals);
      return `${fmt(lo, 2)} ~ ${fmt(hi, 2)}`;
    };

    refs.limitEl.textContent = fmt(limit, 2);
    refs.otherEl.textContent = sameOther ? fmt(list[0].other, 2) : span(list.map((x) => x.other));
    refs.capEl.textContent = sameOther ? fmt(list[0].cap, 2) : span(list.map((x) => x.cap));

    const detail = refs.detail;
    detail.textContent = "";
    list.forEach((x, i) => {
      if (i) detail.appendChild(el("span", "cost-salary-hint-sep", "·"));
      const row = el("span", "cost-salary-hint-row");
      row.appendChild(el("span", "cost-salary-hint-name", x.name));
      if (!sameOther) {
        row.appendChild(el("span", "cost-salary-hint-inline-cap", " 上限 " + fmt(x.cap, 2)));
      }
      row.appendChild(el("span", "", " 现报 " + fmt(x.salary, 2) + " "));
      const flag = salaryHintFlag(x.delta);
      row.appendChild(el("span", "cost-salary-hint-flag " + flag.cls, flag.text));
      detail.appendChild(row);
    });

    // 全年差额直接取「年合计 − 最高限价」，与下方限价对比同源；
    // 不用逐岗位 delta 累加，避免人均月限价四舍五入到分带来的尾差。
    const year = c.totalAnnual - c.maxPrice;
    let yearText;
    if (year > 0.005) yearText = "按当前填法全年比限价多 " + fmt(year, 2) + " 元";
    else if (year < -0.005) yearText = "按当前填法全年比限价少 " + fmt(Math.abs(year), 2) + " 元";
    else yearText = "按当前填法全年正好贴着限价";
    detail.appendChild(el("span", "cost-salary-hint-sep", "·"));
    detail.appendChild(el("span", "cost-salary-hint-year", yearText));
  }

  function clearSalaryHint() {
    const refs = salaryHintRefs;
    if (!refs.wrap) return;
    refs.limitEl.textContent = "--";
    refs.otherEl.textContent = "--";
    refs.capEl.textContent = "--";
    refs.detail.textContent = "参数填好后，这里给出基本工资参考。";
  }

  function buildGapBar() {
    const wrap = el("div", "cost-gap");
    const head = el("div", "cost-gap-head");
    head.appendChild(el("div", "section-title", "限价对比"));
    head.appendChild(
      el("div", "cost-gap-note", "最高限价 − 年合计 ＝ 剩余；占比＝剩余 ÷ 最高限价")
    );
    wrap.appendChild(head);

    const row = el("div", "cost-gap-row");
    const mk = (label, cls) => {
      const box = el("div", "cost-gap-item" + (cls ? " " + cls : ""));
      const labelEl = el("span", "cost-gap-label", label);
      const num = el("b", "cost-gap-num", "--");
      box.append(labelEl, num);
      return { el: box, label: labelEl, set: (text, color) => {
        num.textContent = text;
        num.style.color = color || "";
      } };
    };
    gapRefs.limit = mk("最高限价（含税）");
    gapRefs.total = mk("年合计（含税）");
    gapRefs.diff = mk("剩余", "is-result");
    gapRefs.pct = mk("占最高限价", "is-pct");

    row.append(
      gapRefs.limit.el,
      el("div", "cost-gap-op", "−"),
      gapRefs.total.el,
      el("div", "cost-gap-op", "＝"),
      gapRefs.diff.el,
      gapRefs.pct.el
    );
    wrap.appendChild(row);
    return wrap;
  }

  function updateGap(c) {
    if (!gapRefs.limit) return;
    const diff = c.maxPrice - c.totalAnnual;
    const isOver = diff < 0;
    const color = isOver ? "var(--danger)" : "var(--ok)";
    gapRefs.limit.set(fmt(c.maxPrice, 2));
    gapRefs.total.set(fmt(c.totalAnnual, 2));
    gapRefs.diff.label.textContent = isOver ? "超出" : "剩余";
    gapRefs.diff.set(fmt(Math.abs(diff), 2), color);
    gapRefs.diff.el.classList.toggle("is-over", isOver);
    const pct = c.maxPrice > 0 ? (diff / c.maxPrice) * 100 : null;
    gapRefs.pct.set(pct == null ? "--" : fmt(Math.abs(pct), 4) + "%", color);
    gapRefs.pct.el.classList.toggle("is-over", isOver);
  }

  /* ---------- 价税分离：含税 / 不含税 / 税额 ---------- */
  function buildTaxSplit() {
    const wrap = el("div", "cost-split");
    const head = el("div", "cost-sec-head");
    splitTitle = el("div", "section-title", "价税分离（分岗位）");
    head.appendChild(splitTitle);
    splitNote = el("div", "cost-gap-note", "");
    head.appendChild(splitNote);
    wrap.appendChild(head);

    const box = el("div", "cost-table-wrap");
    const table = el("table", "cost-split-table");

    const thead = el("thead");
    const tr = el("tr");
    tr.appendChild(el("th", "cost-split-name", "岗位"));
    tr.appendChild(el("th", "cost-split-people", "折算人数"));
    for (const group of ["人均月（元/人·月）", "月合计（元）", "年合计（元）"]) {
      tr.appendChild(el("th", "cost-split-group", group));
    }
    thead.appendChild(tr);
    table.appendChild(thead);

    splitBody = el("tbody");
    table.appendChild(splitBody);
    box.appendChild(table);
    wrap.appendChild(box);
    return wrap;
  }

  function splitCell(gross, net) {
    const td = el("td", "cost-split-cell");
    const lines = [
      ["含税", gross, "is-gross"],
      ["不含税", net, "is-net"],
      ["税额", gross - net, "is-tax"],
    ];
    for (const [label, value, cls] of lines) {
      const line = el("div", "cost-split-line " + cls);
      line.appendChild(el("span", "cost-split-tag", label));
      line.appendChild(el("b", "cost-split-val", fmt(value, 2)));
      td.appendChild(line);
    }
    return td;
  }

  function updateTaxSplit(c) {
    if (!splitBody) return;
    const diffMode = c.method === "diff";
    // 差额纳税：增值税 = 含税 × 差额率 ÷ (1 + 增值税率) × 增值税率（与报价页差额法同口径）
    // 一般计税：销项税额 = 含税 ÷ (1 + 增值税率) × 增值税率
    const taxOf = (gross) =>
      diffMode
        ? ((gross * c.diff) / (1 + c.vat)) * c.vat
        : (gross / (1 + c.vat)) * c.vat;
    const netOf = (gross) => gross - taxOf(gross);
    if (splitNote) {
      splitNote.textContent = diffMode
        ? `增值税 ＝ 含税 × 差额率 ${fmtG(c.diff * 100)}% ÷ (1 + ${fmtG(c.vat * 100)}%) × ${fmtG(c.vat * 100)}%；不含税 ＝ 含税 − 增值税`
        : `不含税 ＝ 含税 ÷ (1 + ${fmtG(c.vat * 100)}%)；税额 ＝ 含税 − 不含税`;
    }

    const frag = document.createDocumentFragment();
    for (const r of c.rows) {
      if (r.blank) continue;
      const tr = el("tr", "cost-split-row");
      tr.appendChild(el("th", "cost-split-name", r.name || "—"));
      tr.appendChild(el("td", "cost-split-people", fmtG(r.people)));
      for (const gross of [r.perPerson, r.monthly, r.annual]) {
        tr.appendChild(splitCell(gross, netOf(gross)));
      }
      frag.appendChild(tr);
    }

    const tr = el("tr", "cost-split-total");
    tr.appendChild(el("th", "cost-split-name", "合计"));
    tr.appendChild(el("td", "cost-split-people", fmtG(c.totalPeople)));
    const avgPerPerson = c.totalPeople > 0 ? c.totalMonthly / c.totalPeople : 0;
    let firstCell = true;
    for (const gross of [avgPerPerson, c.totalMonthly, c.totalAnnual]) {
      const cell = splitCell(gross, netOf(gross));
      if (firstCell) {
        cell.title = "合计行的人均月 = 月合计 ÷ 总人数（折合值）";
        firstCell = false;
      }
      tr.appendChild(cell);
    }
    frag.appendChild(tr);

    splitBody.textContent = "";
    splitBody.appendChild(frag);
  }

  /* ---------- 让价试算：哪个岗位降多少、总价变多少 ---------- */
  function buildBidSim() {
    const wrap = el("div", "cost-bid");
    const head = el("div", "cost-sec-head");
    head.appendChild(el("div", "section-title", "让价试算"));
    wrap.appendChild(head);
    wrap.appendChild(
      el(
        "div",
        "cost-gap-note",
        "在「② 本表报价」基础上按岗位下调：让价/人·月填正数降价、负数涨价，年减少 = 折算人数 × 让价 × 月数"
      )
    );

    const box = el("div", "cost-table-wrap");
    const table = el("table", "cost-bid-table");
    const thead = el("thead");
    const tr = el("tr");
    for (const [label, cls] of [
      ["岗位", "cost-split-name"],
      ["编制", "cost-bid-posts"],
      ["班次", "cost-bid-shift"],
      ["折算人数", "cost-split-people"],
      ["现人均月", ""],
      ["其中利润", ""],
      ["让价/人·月", "is-cut"],
      ["让价后人均月", ""],
      ["年减少", "is-cut"],
    ]) {
      tr.appendChild(el("th", cls, label));
    }
    thead.appendChild(tr);
    table.appendChild(thead);
    bidBody = el("tbody");
    table.appendChild(bidBody);
    box.appendChild(table);

    // 快捷让价：整体降 x% 或直接给目标总价，一键按比例摊到各岗位
    const tools = el("div", "cost-bid-tools");
    tools.appendChild(el("span", "cost-bid-tool-label", "整体降"));
    bidRefs.pctInput = el("input", "cost-bid-tool-input");
    bidRefs.pctInput.type = "text";
    bidRefs.pctInput.placeholder = "2";
    bidRefs.pctInput.title = "整体下浮百分比";
    tools.appendChild(bidRefs.pctInput);
    tools.appendChild(el("span", "cost-bid-tool-label", "%"));
    tools.appendChild(el("span", "cost-bid-tool-label", "或目标总价"));
    bidRefs.targetInput = el("input", "cost-bid-tool-input wide");
    bidRefs.targetInput.type = "text";
    bidRefs.targetInput.placeholder = "如 820000";
    bidRefs.targetInput.title = "想让总价降到多少（含税）";
    tools.appendChild(bidRefs.targetInput);

    bidRefs.applyBtn = el("button", "sheet-btn", "摊到各岗位");
    bidRefs.applyBtn.type = "button";
    bidRefs.applyBtn.title = "按各岗位年合计占比分摊，人均月让价四舍五入到分";
    tools.appendChild(bidRefs.applyBtn);

    bidRefs.clearBtn = el("button", "btn-plain sheet-btn", "清零");
    bidRefs.clearBtn.type = "button";
    tools.appendChild(bidRefs.clearBtn);
    wrap.appendChild(tools);
    wrap.appendChild(box);

    bidRefs.pctInput.addEventListener("input", () => {
      const c = lastCalc;
      const pr = parseAmount(bidRefs.pctInput.value);
      const pct = pr.bad || pr.empty ? null : pr.value;
      if (!c || pct === null || pct < 0 || pct > 100) return;
      bidRefs.targetInput.value = fmt(c.totalAnnual * (1 - pct / 100), 2);
    });
    bidRefs.targetInput.addEventListener("input", () => {
      const c = lastCalc;
      const tr2 = parseAmount(String(bidRefs.targetInput.value).replace(/,/g, ""));
      const target = tr2.bad || tr2.empty ? null : tr2.value;
      if (!c || target === null || c.totalAnnual <= 0) return;
      bidRefs.pctInput.value = String(roundTo((1 - target / c.totalAnnual) * 100, 2));
    });
    // 离开时把算式折成结果，再按结果重算另一个框（2*1 → 2 后百分比/目标价要跟着动）
    const refoldTool = (input) => () => {
      foldFormula(input);
      input.dispatchEvent(new Event("input"));
    };
    bidRefs.pctInput.addEventListener("blur", refoldTool(bidRefs.pctInput));
    bidRefs.targetInput.addEventListener("blur", refoldTool(bidRefs.targetInput));
    bidRefs.applyBtn.addEventListener("click", applyTargetCuts);
    bidRefs.clearBtn.addEventListener("click", () => {
      for (let i = 0; i < bidCuts.length; i++) bidCuts[i] = "";
      bidRefs.pctInput.value = "";
      bidRefs.targetInput.value = "";
      if (lastCalc) updateBidSim(lastCalc);
    });

    bidRefs.hint = el("div", "cost-gap-note");
    wrap.appendChild(bidRefs.hint);

    const sum = el("div", "cost-gap-row");
    const mk = (label, cls) => {
      const item = el("div", "cost-gap-item" + (cls ? " " + cls : ""));
      const labelEl = el("span", "cost-gap-label", label);
      const valueRow = el("div", "cost-gap-value");
      const num = el("b", "cost-gap-num", "--");
      const suffixEl = el("span", "cost-gap-suffix", "");
      valueRow.append(num, suffixEl);
      item.append(labelEl, valueRow);
      return {
        el: item,
        label: labelEl,
        set: (text, color, suffix) => {
          num.textContent = text;
          num.style.color = color || "";
          suffixEl.textContent = suffix || "";
        },
      };
    };
    bidRefs.cut = mk("让价合计（年）", "is-result");
    bidRefs.after = mk("调整后总价");
    bidRefs.gap = mk("与最高限价");
    bidRefs.profit = mk("让价后净收益");
    sum.append(bidRefs.cut.el, bidRefs.after.el, bidRefs.gap.el, bidRefs.profit.el);
    wrap.appendChild(sum);
    return wrap;
  }

  /** 按目标总价反算：差额按各岗位年合计占比摊到人均月让价 */
  function applyTargetCuts() {
    const c = lastCalc;
    if (!c) {
      App.util.toast("当前参数有误，先修正后再试算", "error");
      return;
    }
    const tr2 = parseAmount(String(bidRefs.targetInput.value).replace(/,/g, ""));
    const target = tr2.bad || tr2.empty ? null : tr2.value;
    if (target === null || target < 0) {
      App.util.toast("先填目标总价（含税）", "error");
      return;
    }
    if (c.totalAnnual <= 0) {
      App.util.toast("当前总价为 0，先填岗位和金额", "error");
      return;
    }
    const totalCut = c.totalAnnual - target;
    if (totalCut <= 0.005) {
      App.util.toast(`目标总价要低于当前总价 ${fmt(c.totalAnnual, 2)} 元`, "error");
      return;
    }
    while (bidCuts.length < c.rows.length) bidCuts.push("");

    const parts = [];
    c.rows.forEach((r, i) => {
      if (r.blank || r.people <= 0) return;
      parts.push({ i, r, share: r.annual / c.totalAnnual });
    });
    if (!parts.length) {
      App.util.toast("先填岗位和人数", "error");
      return;
    }

    let assigned = 0;
    for (const p of parts) {
      const per = roundTo((totalCut * p.share) / (p.r.people * c.months), 2);
      const safe = isFinite(per) && per > 0 ? per : 0;
      bidCuts[p.i] = safe.toFixed(2);
      assigned += safe * p.r.people * c.months;
    }

    // 四舍五入的尾差补到年合计最大的岗位，保证调整后总价落在目标上
    const rest = totalCut - assigned;
    if (Math.abs(rest) >= 0.005) {
      let main = parts[0];
      for (const p of parts) if (p.r.annual > main.r.annual) main = p;
      const per = roundTo((bidCutOf(main.i) || 0) + rest / (main.r.people * c.months), 2);
      bidCuts[main.i] = (per > 0 ? per : 0).toFixed(2);
    }

    const hit = new Set(parts.map((p) => p.i));
    c.rows.forEach((r, i) => {
      if (!hit.has(i)) bidCuts[i] = "";
    });

    updateBidSim(c);
    App.util.toast(`已按占比摊到 ${parts.length} 个岗位，调整后总价 ${fmt(target, 2)} 元`);
  }

  /** 读取某行的让价：空为 0，非法返回 null（算式按结果算） */
  function bidCutOf(i) {
    const raw = String(bidCuts[i] || "").replace(/,/g, "").trim();
    if (!raw) return 0;
    const r = parseAmount(raw);
    return r.bad || r.empty ? null : r.value;
  }

  function updateBidSim(c) {
    if (!bidBody) return;
    if (bidCuts.length > c.rows.length) bidCuts.length = c.rows.length;
    while (bidCuts.length < c.rows.length) bidCuts.push("");

    bidBody.textContent = "";
    bidRowRefs = c.rows.map((r, i) => {
      if (r.blank) return null;
      const tr = el("tr", "cost-bid-row");
      tr.appendChild(el("th", "cost-split-name", r.name || "—"));
      tr.appendChild(el("td", "cost-bid-posts", fmtG(r.posts)));
      tr.appendChild(el("td", "cost-bid-shift" + (r.shift > 1 ? " is-multi" : ""), fmtG(r.shift)));
      tr.appendChild(el("td", "cost-split-people", fmtG(r.people)));
      tr.appendChild(el("td", "cost-bid-cell", fmt(r.perPerson, 2)));
      tr.appendChild(el("td", "cost-bid-cell is-profit", fmt(r.vals.profit || 0, 2)));

      const cutTd = el("td", "cost-bid-cell is-cut");
      const input = el("input", "cost-bid-input");
      input.type = "text";
      input.value = bidCuts[i] || "";
      input.placeholder = "—";
      cutTd.appendChild(input);
      tr.appendChild(cutTd);

      const afterTd = el("td", "cost-bid-cell", "--");
      const cutSumTd = el("td", "cost-bid-cell is-cut", "--");
      tr.append(afterTd, cutSumTd);
      bidBody.appendChild(tr);

      input.addEventListener("input", () => {
        bidCuts[i] = input.value;
        if (!lastCalc) return;
        refreshBidRow(i, lastCalc);
        refreshBidTotals(lastCalc);
      });
      input.addEventListener("blur", () => {
        foldFormula(input, (plain) => {
          bidCuts[i] = plain;
          if (!lastCalc) return;
          refreshBidRow(i, lastCalc);
          refreshBidTotals(lastCalc);
        });
      });

      // Excel 习惯：回车到下一行的让价（空白行跳过），Shift+回车往上
      input.addEventListener("keydown", (e) => {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key !== "Enter") return;
        e.preventDefault();
        const step = e.shiftKey ? -1 : 1;
        for (let j = i + step; j >= 0 && j < bidRowRefs.length; j += step) {
          const next = bidRowRefs[j];
          if (!next || !next.input) continue;
          next.input.focus();
          try {
            next.input.select();
          } catch (err) {
            /* 忽略 */
          }
          break;
        }
      });

      return { row: r, input, after: afterTd, cutSum: cutSumTd };
    });

    const totalTr = el("tr", "cost-bid-total");
    totalTr.appendChild(el("th", "cost-split-name", "合计"));
    totalTr.appendChild(el("td", "cost-bid-posts", fmtG(c.totalPosts)));
    totalTr.appendChild(el("td", "cost-bid-shift", "—"));
    totalTr.appendChild(el("td", "cost-split-people", fmtG(c.totalPeople)));
    totalTr.appendChild(el("td", "cost-bid-cell", "—"));
    totalTr.appendChild(el("td", "cost-bid-cell is-profit", "—"));
    totalTr.appendChild(el("td", "cost-bid-cell is-cut", "—"));
    bidRefs.afterCell = el("td", "cost-bid-cell", "--");
    bidRefs.cutCell = el("td", "cost-bid-cell is-cut", "--");
    totalTr.append(bidRefs.afterCell, bidRefs.cutCell);
    bidBody.appendChild(totalTr);

    for (let i = 0; i < c.rows.length; i++) refreshBidRow(i, c);
    refreshBidTotals(c);
  }
  function refreshBidRow(i, c) {
    const refs = bidRowRefs[i];
    if (!refs) return;
    const cut = bidCutOf(i);
    const bad = cut === null;
    refs.input.classList.toggle("is-bad", bad);
    const r = refs.row;
    const value = bad ? 0 : cut;
    refs.input.classList.toggle("is-on", Math.abs(value) > 1e-9);
    refs.after.textContent = fmt(r.perPerson - value, 2);
    const annualCut = -r.people * value * (c ? c.months : 12);
    refs.cutSum.textContent = Math.abs(annualCut) < 0.005 ? "0.00" : fmt(annualCut, 2);
  }

  function refreshBidTotals(c) {
    let totalCut = 0;
    let bad = false;
    for (let i = 0; i < c.rows.length; i++) {
      if (!bidRowRefs[i]) continue;
      const cut = bidCutOf(i);
      if (cut === null) {
        bad = true;
        continue;
      }
      totalCut += c.rows[i].people * cut * c.months;
    }

    // 合计行：折合人均月 + 年让价额
    if (bidRefs.afterCell) {
      const afterPer = c.totalPeople > 0 && c.months > 0 ? (c.totalAnnual - totalCut) / (c.months * c.totalPeople) : null;
      bidRefs.afterCell.textContent = bad || afterPer == null ? "--" : fmt(afterPer, 2);
    }
    if (bidRefs.cutCell) bidRefs.cutCell.textContent = bad ? "--" : fmt(-totalCut, 2);

    if (bidRefs.hint) {
      const parts = c.rows
        .filter((r) => !r.blank && r.people > 0)
        .map((r) => `${r.name || "未命名"} ${fmtG(r.people * c.months)} 元/年`);
      bidRefs.hint.textContent = parts.length ? `每降 1 元/人·月，全年少收：${parts.join("，")}` : "";
    }

    if (bad) {
      bidRefs.cut.set("--");
      bidRefs.after.set("--");
      bidRefs.gap.set("--");
      bidRefs.profit.set("--");
      return;
    }

    const adjustedQ = c.totalAnnual - totalCut;
    const pct = c.totalAnnual > 0 ? (totalCut / c.totalAnnual) * 100 : 0;
    bidRefs.cut.set(
      fmt(totalCut, 2),
      "var(--warn)",
      Math.abs(pct) < 0.0001 ? "" : (totalCut >= 0 ? "−" : "+") + fmtG(Math.round(Math.abs(pct) * 100) / 100) + "%"
    );

    bidRefs.after.set(fmt(adjustedQ, 2));

    const gap = c.maxPrice - adjustedQ;
    const over = gap < 0;
    bidRefs.gap.label.textContent = over ? "与最高限价（超出）" : "与最高限价（剩余）";
    bidRefs.gap.set(fmt(Math.abs(gap), 2), over ? "var(--danger)" : "var(--ok)");

    const q = calcQuote(adjustedQ, c);
    const profit = q ? (c.method === "general" ? q.generalProfit : q.diffProfit) : null;
    bidRefs.profit.label.textContent = `让价后净收益（${methodName(c.method)}）`;
    bidRefs.profit.set(
      profit == null ? "--" : fmt(profit, 2),
      profit != null && profit < 0 ? "var(--danger)" : "var(--ok)"
    );
  }

  function clearBidSim() {
    if (!bidRefs.cut) return;
    bidRefs.cut.label.textContent = "让价合计（年）";
    bidRefs.cut.set("--");
    bidRefs.after.set("--");
    bidRefs.gap.label.textContent = "与最高限价";
    bidRefs.gap.set("--");
    bidRefs.profit.label.textContent = "让价后净收益";
    bidRefs.profit.set("--");
    if (bidRefs.hint) bidRefs.hint.textContent = "";
    if (bidRefs.afterCell) bidRefs.afterCell.textContent = "--";
    if (bidRefs.cutCell) bidRefs.cutCell.textContent = "--";
  }

  function clearGap() {
    if (!gapRefs.limit) return;
    gapRefs.limit.set("--");
    gapRefs.total.set("--");
    gapRefs.diff.label.textContent = "剩余";
    gapRefs.diff.set("--");
    gapRefs.pct.set("--");
    if (splitBody) splitBody.textContent = "";
  }

  function buildQuoteTable() {
    const wrap = el("div", "cost-quote-wrap");
    const table = el("table", "cost-quote");
    const thead = el("thead");
    const tr = el("tr");
    tr.appendChild(el("th", "", "项目"));
    ["① 按最高限价", "② 按本表测算报价", "③ 按最低保本报价"].forEach((text, i) => {
      const th = el("th", i === 1 ? "cost-col-main" : "", text);
      if (i === 2) quoteBreakEvenTh = th;
      tr.appendChild(th);
    });
    thead.appendChild(tr);
    table.appendChild(thead);

    const quoteBody = el("tbody");
    quoteBodyEl = quoteBody;
    let curMethod = "";
    for (const row of QUOTE_ROWS) {
      if (row.group) {
        curMethod = row.method || "";
        const groupTr = el("tr", "cost-q-group");
        const th = el("th", "", row.group);
        th.colSpan = 4;
        if (row.method) quoteGroups[row.method] = th;
        groupTr.appendChild(th);
        groupTr.dataset.method = curMethod;
        quoteBody.appendChild(groupTr);
        continue;
      }
      const rowTr = el("tr", "cost-q-row");
      rowTr.dataset.key = row.key;
      rowTr.dataset.method = row.method || curMethod;
      rowTr.appendChild(el("th", "", row.label));
      const cells = [];
      for (let i = 0; i < 3; i++) {
        const td = el("td", i === 1 ? "cost-col-main" : "", "--");
        td.dataset.col = String(i + 1);
        rowTr.appendChild(td);
        cells.push(td);
      }
      quoteCells[row.key] = cells;
      quoteBody.appendChild(rowTr);
    }
    table.appendChild(quoteBody);
    wrap.appendChild(table);
    return wrap;
  }

  function buildKeyCards() {
    const wrap = el("div", "cost-keys");
    for (const [key, label, color, method] of KEY_CARDS) {
      const card = ResultCard(label, color);
      card.el.dataset.key = key;
      card.el.dataset.method = method || "both";
      keyCards[key] = card;
      wrap.appendChild(card.el);
    }
    return wrap;
  }

  function buildNotes() {
    const wrap = el("div", "cost-notes-wrap");
    const head = el("div", "cost-sec-head");
    head.appendChild(el("div", "section-title", "口径与使用说明"));
    notesBtn = el("button", "btn-plain sheet-btn", "展开");
    notesBtn.type = "button";
    notesBtn.addEventListener("click", () => {
      notesPanel.classList.toggle("hidden");
      notesBtn.textContent = notesPanel.classList.contains("hidden") ? "展开" : "收起";
    });
    head.appendChild(notesBtn);
    wrap.appendChild(head);

    notesPanel = el("div", "cost-notes hidden");
    for (const note of NOTES) notesPanel.appendChild(el("div", "cost-note", note));
    wrap.appendChild(notesPanel);
    return wrap;
  }

  function updateMethodChrome() {
    const diffMode = taxMethod === "diff";
    if (methodSeg) methodSeg.setIndex(diffMode ? 0 : 1);
    if (taxBasis.title) taxBasis.title.textContent = `计税口径（当前：${methodName(taxMethod)}）`;
    if (taxBasis.diff) {
      // 只显示当前口径，另一套整个收起，避免两套数并列看混
      taxBasis.diff.el.classList.toggle("hidden", !diffMode);
      taxBasis.general.el.classList.toggle("hidden", diffMode);
      taxBasis.diff.el.classList.toggle("is-current", diffMode);
      taxBasis.general.el.classList.toggle("is-current", !diffMode);
    }
    if (splitTitle) splitTitle.textContent = `价税分离（分岗位 · ${methodName(taxMethod)}）`;
    if (quoteBreakEvenTh) {
      quoteBreakEvenTh.textContent = `③ 按最低保本报价（${methodName(taxMethod)}）`;
    }
    if (quoteGroups.diff) {
      quoteGroups.diff.textContent = "差额纳税";
      quoteGroups.diff.classList.toggle("is-current", diffMode);
      quoteGroups.general.textContent = "一般计税";
      quoteGroups.general.classList.toggle("is-current", !diffMode);
    }
    if (quoteBodyEl) {
      for (const tr of quoteBodyEl.children) {
        const m = tr.dataset.method;
        if (!m) continue;
        const hide = m === "compare" ? true : m === "diff" ? !diffMode : m === "general" ? diffMode : false;
        tr.classList.toggle("hidden", hide);
      }
    }
    for (const card of Object.values(keyCards)) {
      const m = card.el.dataset.method;
      if (!m || m === "both") continue;
      const hide = m === "compare" ? true : m === "diff" ? !diffMode : m === "general" ? diffMode : false;
      card.el.classList.toggle("hidden", hide);
    }
    if (keyCards.measuredMargin) {
      keyCards.measuredMargin.setTitle(`测算报价净利率（${methodName(taxMethod)}）`);
    }
  }

  /* ---------- 计算与刷新 ---------- */
  function recalc() {
    if (!tbody) return;
    syncFeeRowVisibility();
    const c = collect();
    if (c.error) {
      lastCalc = null;
      warnEl.textContent = c.error;
      clearOutputs();
      return;
    }
    lastCalc = c;
    warnEl.textContent = "";
    // 填了费率的列改由公式算，输入框要转成只读（在 updateRows 里同步到每个格子）
    feeLock = { mgmt: c.feeMgmtRate != null, profit: c.feeProfitRate != null };
    // 折算人数可能是小数（班次填 3.5），不能用 fmt(…, 0) 四舍五入，否则和合计行对不上
    autoPeople.set(fmtG(c.totalPeople));
    autoPerPerson.set(c.perPersonLimit == null ? "--" : fmt(c.perPersonLimit, 2));
    autoShift.set(
      c.shiftPosts > 0 ? `${fmtG(c.shiftPosts)} 岗 · ${fmtG(c.shiftPeople)} 人` : "无"
    );
    autoFee.set(feeChipText(c));
    updateRows(c);
    updateSalaryHint(c);
    updateGap(c);
    updateTaxSplit(c);
    updateBidSim(c);
    updateQuote(c);
  }

  /**
   * 「取费」chip 的文字：管理费、利润按表里金额填列时，给出反算出来的实际费率 ——
   * 用户要找的「利润率」就在这里（管理费合计 ÷ 人工成本合计、利润合计 ÷（人工成本 + 管理费）合计）。
   */
  function feeChipText(c) {
    const parts = [];
    if (c.feeMgmtRate != null) parts.push(`管理费 ${fmtG(c.feeMgmtRate * 100)}%`);
    else if (c.impliedMgmtRate != null) parts.push(`管理费约 ${fmt(c.impliedMgmtRate * 100, 2)}%`);
    if (c.feeProfitRate != null) parts.push(`利润 ${fmtG(c.feeProfitRate * 100)}%`);
    else if (c.impliedProfitRate != null) parts.push(`利润约 ${fmt(c.impliedProfitRate * 100, 2)}%`);
    return parts.length ? parts.join(" · ") : "--";
  }

  /**
   * 表里没有「管理费 / 利润」这一列时，顶部对应的取费率框整行不显示 ——
   * 没有那一列，费率填了也没地方落，摆在那里只会让人以为漏填。
   */
  function syncFeeRowVisibility() {
    for (const [key] of FEE_DEFS) {
      const row = feeRows[key];
      if (!row) continue;
      const itemKey = FEE_ITEM_OF[key] || key;
      const has = costItems.some((item) => item.key === itemKey);
      row.classList.toggle("hidden", !has);
    }
  }

  function updateRows(c) {
    rowRefs.forEach((refs, i) => {
      const r = c.rows[i];
      if (refs.headEl) {
        refs.headEl.textContent = r.blank ? "—" : fmtG(r.people);
        refs.headEl.classList.toggle("is-multi", !r.blank && Math.abs(r.shift - 1) > 1e-9);
      }
      refs.kEl.textContent = r.blank ? "—" : fmt(r.perPerson, 2);
      refs.lEl.textContent = r.blank ? "—" : fmt(r.monthly, 2);
      refs.mEl.textContent = r.blank ? "—" : fmt(r.annual, 2);
      // 费率接管的那两列：转只读、显示算出来的值（手填的数还留在 positions 里，清空费率即恢复）
      for (const key of FEE_ITEM_KEYS) {
        const input = refs.fields[key];
        if (!input) continue;
        const locked = !!feeLock[key];
        const wasAuto = input.classList.contains("is-auto");
        if (input.readOnly !== locked) {
          input.readOnly = locked;
          input.placeholder = locked ? "自动" : "0";
          input.title = locked ? "按费率自动计算，改顶部「管理费率 / 利润率」即可" : "";
        }
        input.classList.toggle("is-auto", locked);
        if (locked) {
          input.value = r.blank ? "" : fmt(r.vals[key], 2);
        } else if (wasAuto) {
          // 刚恢复手填口径：把存着的手填值还回格子里，别留着上一轮的自动数
          input.value = String((positions[i] && positions[i][key]) || "");
        }
      }
    });
    totals.posts.textContent = fmt(c.totalPosts, 0);
    totals.headcount.textContent = fmtG(c.totalPeople);
    totals.headcount.classList.toggle("is-multi", Math.abs(c.totalPeople - c.totalPosts) > 1e-9);
    totals.monthly.textContent = fmt(c.totalMonthly, 2);
    totals.annual.textContent = fmt(c.totalAnnual, 2);
  }

  function updateQuote(c) {
    const list = [calcQuote(c.q1, c), calcQuote(c.q2, c), calcQuote(c.q3, c)];
    for (const row of QUOTE_ROWS) {
      if (row.group) continue;
      const cells = quoteCells[row.key];
      list.forEach((q, i) => {
        const value = q ? q[row.key] : null;
        const valid = typeof value === "number" && isFinite(value);
        cells[i].textContent = valid ? (row.fmt === "pct" ? fmtPct(value) : fmt(value, 2)) : "--";
        cells[i].classList.toggle("cost-neg", valid && value < 0);
      });
    }

    const q1 = list[0];
    const q2 = list[1];
    const diffMode = c.method === "diff";
    keyCards.costNoProfit.setValue(fmt(c.costNoProfit, 2) + " 元");
    keyCards.headroom.setValue(c.q3 == null ? "--" : fmt(c.maxPrice - c.q3, 2) + " 元");
    keyCards.diffProfitMax.setValue(q1 ? fmt(q1.diffProfit, 2) + " 元" : "--");
    keyCards.generalProfitMax.setValue(q1 ? fmt(q1.generalProfit, 2) + " 元" : "--");
    keyCards.profitDiff.setValue(q1 ? fmt(q1.netDiff, 2) + " 元" : "--");
    keyCards.diffBreakEven.setValue(
      c.diffBreakEven == null ? "--" : fmt(c.diffBreakEven, 2) + " 元"
    );
    keyCards.generalBreakEven.setValue(
      c.generalBreakEven == null ? "--" : fmt(c.generalBreakEven, 2) + " 元"
    );
    keyCards.measuredMargin.setValue(
      q2 ? fmtPct(diffMode ? q2.diffMargin : q2.generalMargin) : "--"
    );
    taxBasis.diff.set(q2 ? fmt(q2.diffProfit, 2) + " 元" : "--");
    taxBasis.general.set(q2 ? fmt(q2.generalProfit, 2) + " 元" : "--");
    updateMethodChrome();
    if (costFormulaCurrent) {
      costFormulaCurrent.textContent = `当前：服务期 ${fmtG(c.months)} 月；成本合计（不含利润） ${fmt(c.costNoProfit, 2)} 元`;
    }
    if (quoteFormulaCurrent) {
      quoteFormulaCurrent.textContent = `当前主口径：${methodName(c.method)} · 增值税率 ${fmtG(c.vat * 100)}% · 差额率 ${fmtG(c.diff * 100)}% · 附加税费率 ${SURCHARGE_RATE}% · 服装进项 ${CLOTHING_INPUT_RATE}% · 招聘进项 ${RECRUIT_INPUT_RATE}%`;
    }
  }

  function clearOutputs() {
    autoPeople.set("--");
    autoPerPerson.set("--");
    autoShift.set("--");
    autoFee.set("--");
    rowRefs.forEach((refs) => {
      if (refs.headEl) {
        refs.headEl.textContent = "—";
        refs.headEl.classList.remove("is-multi");
      }
      refs.kEl.textContent = "—";
      refs.lEl.textContent = "—";
      refs.mEl.textContent = "—";
    });
    totals.posts.textContent = "--";
    totals.headcount.textContent = "--";
    totals.headcount.classList.remove("is-multi");
    totals.monthly.textContent = "--";
    totals.annual.textContent = "--";
    clearGap();
    clearSalaryHint();
    clearBidSim();
    if (bidBody) bidBody.textContent = "";
    for (const row of QUOTE_ROWS) {
      if (row.group) continue;
      for (const cell of quoteCells[row.key]) {
        cell.textContent = "--";
        cell.classList.remove("cost-neg");
      }
    }
    for (const card of Object.values(keyCards)) card.setValue("--");
    if (taxBasis.diff) taxBasis.diff.set("--");
    if (taxBasis.general) taxBasis.general.set("--");
    if (costFormulaCurrent) costFormulaCurrent.textContent = "";
    if (quoteFormulaCurrent) quoteFormulaCurrent.textContent = "";
  }

  /* ---------- 导出测算表 ---------- */
  function onExportTableClick() {
    if (!lastCalc) {
      App.util.toast("当前参数有误，先修正后再导出", "error");
      return;
    }
    let bytes;
    try {
      bytes = App.excel.buildXlsx(buildExportMatrix(lastCalc), "成本测算", { tableStyle: true });
    } catch (e) {
      App.util.toast("生成测算表失败：" + ((e && e.message) || e), "error");
      return;
    }
    // 文件名固定「成本测算-1」：同名时由导出端（unique_path）接着往后编号，见 src-tauri/src/commands.rs
    const name = "成本测算-1.xlsx";
    App.storage.exportFile("export", name, bytes).then((res) => {
      if (res.ok) App.util.toast("已导出：" + res.path);
      else App.util.toast("导出失败：" + (res.error || "未知错误"), "error");
    });
  }

  function buildExportMatrix(c) {
    const T = (text) => ({ text: String(text) });
    // 整表最宽列数：岗位 + 人数 + 班次 + 折算人数 + 各成本项 + 人均月/月/年；
    // 至少 11 列（价税分离表固定 11 列）
    const totalCols = Math.max(4 + costItems.length + 3, 11);
    // 合并后一行能放多少「半角字符」：A 列 32 + B 列 12 + 其余每列 16
    const lineCapacity = 32 + 12 + Math.max(0, totalCols - 2) * 16;
    const textWidth = (text) =>
      [...String(text)].reduce(
        (n, ch) => n + (/[\u2e80-\u9fff\uff00-\uffef\u3000-\u303f]/.test(ch) ? 2 : 1),
        0
      );
    // 段落类（说明 / 公式 / 注释）：左对齐、跨整表合并、自动折行，按字数给行高
    const P = (text) => {
      const lines = Math.max(1, Math.ceil(textWidth(text) / Math.max(40, lineCapacity - 10)));
      return {
        text: String(text),
        style: 4,
        merge: totalCols,
        ht: Math.min(140, 18 * lines + 4),
      };
    };
    // 表头 / 合计：加粗 + 带框
    const H = (text) => ({ text: String(text), style: 3 });
    // 分组标题：加粗 + 带框 + 横跨整表，避免右侧大段空白像断框
    const HG = (text) => ({ text: String(text), style: 10, merge: totalCols });
    const HN = (v) => (typeof v === "number" && isFinite(v) ? { num: roundTo(v, 4), style: 7 } : null);
    const N = (v) => (typeof v === "number" && isFinite(v) ? { num: roundTo(v, 4), style: 5 } : null);
    const HInt = (v) => (typeof v === "number" && isFinite(v) ? { num: v, style: 8 } : null);
    const NInt = (v) => (typeof v === "number" && isFinite(v) ? { num: v, style: 6 } : null);
    // 百分比这类小数值：0.00## 格式，避免 0.0067% 被显示成 0.01%
    const NPct = (v) => (typeof v === "number" && isFinite(v) ? { num: roundTo(v, 6), style: 9 } : null);
    const rows = [];
    const quotes = [calcQuote(c.q1, c), calcQuote(c.q2, c), calcQuote(c.q3, c)];

    rows.push([{ text: "保安服务项目成本测算表", style: 2, merge: totalCols, ht: 26 }]);
    rows.push([P(`金额单位：元；附加税费率 ${SURCHARGE_RATE}%，服装被褥进项 ${CLOTHING_INPUT_RATE}%，招聘费进项 ${RECRUIT_INPUT_RATE}%`)]);
    rows.push([]);
    rows.push([T("最高限价（含税，元）"), N(c.maxPrice), T("计划人数（折算）"), N(c.totalPeople)]);
    rows.push([T("服务期（月）"), NInt(c.months), T("人均月限价"), N(c.perPersonLimit)]);
    rows.push([T("岗位编制（个）"), NInt(c.totalPosts)]);
    rows.push([T("增值税率（%）"), N(c.vat * 100), T("差额率（%）"), N(c.diff * 100)]);
    // 费率是「按表里金额反算」的，导出时只作参考写明，导回来不会被当成费率
    rows.push([
      T("管理费率（约）"),
      T(c.impliedMgmtRate == null ? "--" : fmt(c.impliedMgmtRate * 100, 2)),
      T("利润率（约）"),
      T(c.impliedProfitRate == null ? "--" : fmt(c.impliedProfitRate * 100, 2)),
    ]);
    rows.push([T("计税方式"), T(methodName(c.method))]);
    rows.push([]);
    rows.push([H("岗位"), H("人数"), H("班次"), H("折算人数"), ...costItems.map((item) => H(item.label)), H("人均月合计"), H("月合计"), H("年合计")]);
    for (const row of c.rows) {
      if (row.blank) continue;
      rows.push([
        T(row.name || ""),
        NInt(row.posts),
        N(row.shift),
        N(row.people),
        ...costItems.map((item) => N(row.vals[item.key])),
        N(row.perPerson),
        N(row.monthly),
        N(row.annual),
      ]);
    }
    rows.push([H("合计"), HInt(c.totalPosts), H(""), HN(c.totalPeople), ...costItems.map(() => H("")), H(""), HN(c.totalMonthly), HN(c.totalAnnual)]);
    rows.push([]);
    // 汇总项：label 在 A 列（够宽），数值在 B 列；拆成 6 行避免长标签被相邻数字遮住
    rows.push([T("工资+保险（差额扣除基数）"), N(c.salaryIns)]);
    rows.push([T("服装被褥（含税）"), N(c.clothingTotal)]);
    rows.push([T("招聘费（含税）"), N(c.recruitTotal)]);
    rows.push([T("管理费"), N(c.mgmtTotal)]);
    rows.push([T("利润"), N(c.profitTotal)]);
    if (c.feeMgmtRate != null || c.feeProfitRate != null) {
      rows.push([
        T("取费基数（人工成本）"),
        N(c.feeBase),
        T(c.feeProfitRate != null ? "利润计费基数（人工+管理费）" : ""),
        c.feeProfitRate != null ? N(c.feeBase + c.mgmtTotal) : null,
      ]);
    }
    rows.push([T("成本合计（不含利润）"), N(c.costNoProfit)]);

    // 限价对比：最高限价 − 年合计
    const gapValue = c.maxPrice - c.totalAnnual;
    rows.push([]);
    rows.push([HG("限价对比（含税）")]);
    rows.push([T("最高限价（元）"), N(c.maxPrice)]);
    rows.push([T("年合计（元）"), N(c.totalAnnual)]);
    rows.push([T(gapValue < 0 ? "超出（元）" : "剩余（元）"), N(Math.abs(gapValue))]);
    rows.push([T("占最高限价（%）"), NPct(c.maxPrice > 0 ? Math.abs(gapValue / c.maxPrice) * 100 : null)]);

    // 价税分离：含税 / 不含税 / 税额
    rows.push([]);
    rows.push([HG(c.method === "diff"
      ? `价税分离（差额纳税：差额率 ${fmtG(c.diff * 100)}%，增值税率 ${fmtG(c.vat * 100)}%）`
      : `价税分离（一般计税：增值税率 ${fmtG(c.vat * 100)}%）`)]);
    rows.push([
      H("岗位"), H("折算人数"),
      H("人均月含税"), H("人均月不含税"), H("人均月税额"),
      H("月合计含税"), H("月合计不含税"), H("月合计税额"),
      H("年合计含税"), H("年合计不含税"), H("年合计税额"),
    ]);
    const exportDiffMode = c.method === "diff";
    const taxOfExport = (gross) =>
      exportDiffMode
        ? ((gross * c.diff) / (1 + c.vat)) * c.vat
        : (gross / (1 + c.vat)) * c.vat;
    const netOf = (gross) => gross - taxOfExport(gross);
    for (const row of c.rows) {
      if (row.blank) continue;
      const cells = [T(row.name || ""), N(row.people)];
      for (const gross of [row.perPerson, row.monthly, row.annual]) {
        const net = netOf(gross);
        cells.push(N(gross), N(net), N(gross - net));
      }
      rows.push(cells);
    }
    const sumPer = c.totalPeople > 0 ? c.totalMonthly / c.totalPeople : 0;
    const sumCells = [H("合计"), HN(c.totalPeople)];
    for (const gross of [sumPer, c.totalMonthly, c.totalAnnual]) {
      const net = netOf(gross);
      sumCells.push(HN(gross), HN(net), HN(gross - net));
    }
    rows.push(sumCells);
    rows.push([]);
    rows.push([H("项目"), H("① 最高限价"), H("② 本表报价"), H("③ 保本报价")]);
    let exportGroupMethod = "";
    for (const row of QUOTE_ROWS) {
      if (row.group) {
        exportGroupMethod = row.method || "";
        if (exportGroupMethod && exportGroupMethod !== c.method) continue;
        rows.push([{ text: String(row.group), style: 10, merge: 4 }]);
        continue;
      }
      const rowMethod = row.method || exportGroupMethod;
      // 只导出当前计税口径；「净收益差（差额−一般）」是两套对比，不导出
      if (rowMethod === "compare") continue;
      if (rowMethod && rowMethod !== c.method) continue;
      const label = row.label + (row.fmt === "pct" ? "（%）" : "");
      rows.push([
        T(label),
        ...quotes.map((q) => {
          const v = q ? q[row.key] : null;
          if (typeof v !== "number" || !isFinite(v)) return { text: "", style: 1 };
          return N(row.fmt === "pct" ? v * 100 : v);
        }),
      ]);
    }
    rows.push([]);
    rows.push([H("关键指标"), H("数值")]);
    rows.push([T("成本合计（不含利润）"), N(c.costNoProfit)]);
    rows.push([T("限价 − 保本（当前口径）"), c.q3 == null ? null : N(c.maxPrice - c.q3)]);
    if (c.method === "general") {
      rows.push([T("一般法净收益（按限价）"), quotes[0] ? N(quotes[0].generalProfit) : null]);
      rows.push([T("一般计税保本报价"), c.generalBreakEven == null ? null : N(c.generalBreakEven)]);
    } else {
      rows.push([T("差额法净收益（按限价）"), quotes[0] ? N(quotes[0].diffProfit) : null]);
      rows.push([T("差额计税保本报价"), c.diffBreakEven == null ? null : N(c.diffBreakEven)]);
    }
    rows.push([
      T(`测算报价净收益（${methodName(c.method)}）`),
      quotes[1] ? N(c.method === "general" ? quotes[1].generalProfit : quotes[1].diffProfit) : null,
    ]);
    rows.push([
      T(`测算报价净利率（${methodName(c.method)}）（%）`),
      quotes[1] ? N((c.method === "general" ? quotes[1].generalMargin : quotes[1].diffMargin) * 100) : null,
    ]);

    // 让价试算：每个岗位降多少、总价变多少
    rows.push([]);
    rows.push([HG("让价试算（让价按元/人·月填，正数降价、负数涨价）")]);
    rows.push([H("岗位"), H("编制"), H("班次"), H("折算人数"), H("现人均月"), H("其中利润"), H("让价"), H("让价后人均月"), H("年减少")]);
    let totalCut = 0;
    c.rows.forEach((row, i) => {
      if (row.blank) return;
      const cut = bidCutOf(i) || 0;
      totalCut += row.people * cut * c.months;
      rows.push([
        T(row.name || ""),
        NInt(row.posts),
        N(row.shift),
        N(row.people),
        N(row.perPerson),
        N(row.vals.profit || 0),
        N(cut),
        N(row.perPerson - cut),
        N(-row.people * cut * c.months),
      ]);
    });
    const afterPerTotal =
      c.totalPeople > 0 && c.months > 0 ? (c.totalAnnual - totalCut) / (c.months * c.totalPeople) : null;
    rows.push([H("合计"), HInt(c.totalPosts), H(""), HN(c.totalPeople), H(""), H(""), H(""), HN(afterPerTotal), HN(-totalCut)]);
    const bidQ = calcQuote(c.totalAnnual - totalCut, c);
    const bidProfit = bidQ ? (c.method === "general" ? bidQ.generalProfit : bidQ.diffProfit) : null;
    rows.push([]);
    rows.push([T("让价合计（年）"), N(totalCut)]);
    rows.push([T("调整后总价"), N(c.totalAnnual - totalCut)]);
    rows.push([T(c.maxPrice - (c.totalAnnual - totalCut) < 0 ? "与最高限价（超出）" : "与最高限价（剩余）"), N(Math.abs(c.maxPrice - (c.totalAnnual - totalCut)))]);
    rows.push([T(`让价后净收益（${methodName(c.method)}）`), N(bidProfit)]);
    rows.push([]);
    rows.push([HG(`计算公式（按当前计税方式：${methodName(c.method)}）`)]);
    for (const line of COST_FORMULAS.split("\n")) rows.push([P(line)]);
    rows.push([]);
    for (const line of QUOTE_FORMULAS.split("\n")) rows.push([P(line)]);
    rows.push([]);
    rows.push([HG("口径与使用说明")]);
    for (const note of NOTES) rows.push([P(note)]);
    return rows;
  }

  /* ---------- 导入测算表：读本程序导出过的 xlsx / csv，把参数、岗位、金额填回来 ---------- */
  // 参数行靠标签认（不看第几行），这样老版本导出的表、行数改过的表都能读
  const IMPORT_PARAMS = [
    ["maxPrice", /最高限价/],
    ["months", /服务期/],
    ["vatRate", /增值税率/],
    ["diffRate", /差额率/],
    ["mgmtRate", /管理费率/],
    ["profitRate", /利润率/],
  ];
  // 成本项靠表头文字认；认不出来的列按自定义项原样导入
  const IMPORT_ITEMS = [
    ["salary", /基本工资|工资/],
    ["insurance", /保险/],
    ["clothing", /服装/],
    ["recruit", /招聘/],
    ["mgmt", /管理费/],
    ["profit", /利润/],
    ["other1", /其他\s*1/],
    ["other2", /其他\s*2/],
  ];

  function onImportTableClick() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".xlsx,.csv,.txt";
    input.addEventListener("change", () => {
      const file = input.files && input.files[0];
      if (file) importTableFile(file);
    });
    input.click();
  }

  /** 把 xlsx / csv 拖到成本页上直接导入 */
  function bindDropImport(body) {
    const hasFile = (e) => {
      const dt = e.dataTransfer;
      if (!dt || !dt.types) return false;
      return Array.prototype.indexOf.call(dt.types, "Files") >= 0;
    };
    body.addEventListener("dragover", (e) => {
      if (!hasFile(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      body.classList.add("cost-dragover");
    });
    body.addEventListener("dragleave", (e) => {
      if (e.target === body) body.classList.remove("cost-dragover");
    });
    body.addEventListener("drop", (e) => {
      if (!hasFile(e)) return;
      e.preventDefault();
      body.classList.remove("cost-dragover");
      const file = e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) importTableFile(file);
    });
  }

  function importTableFile(file) {
    App.util.toast(`正在读取「${file.name}」…`);
    App.excel
      .readFile(file)
      .then((matrix) => {
        const parsed = parseCostMatrix(matrix);
        if (parsed.error) {
          App.util.toast(parsed.error, "error");
          return;
        }
        const run = () => applyImportedCost(parsed, file.name);
        if (hasAnyInput()) {
          App.templates.confirm(
            "导入测算表",
            `当前参数和岗位会被「${file.name}」里的内容替换，替换后不能撤销。`,
            "导入",
            run
          );
        } else {
          run();
        }
      })
      .catch((e) => App.util.toast((e && e.message) || "读取文件失败", "error"));
  }

  function cellText(v) {
    return String(v == null ? "" : v).replace(/\s+/g, "").trim();
  }

  /** 导入矩阵 → { params, taxMethod, items, positions }；认不出来返回 { error } */
  function parseCostMatrix(matrix) {
    if (!matrix || !matrix.length) return { error: "文件里没有内容" };
    const rows = matrix.map((line) => (Array.isArray(line) ? line : []));

    const raw = {};
    let methodFound = null;
    for (const line of rows) {
      for (let i = 0; i < line.length; i++) {
        const label = cellText(line[i]);
        if (!label) continue;
        const valueAt = () => {
          for (let j = i + 1; j < line.length; j++) {
            const v = cellText(line[j]);
            if (v) return v;
          }
          return "";
        };
        for (const [key, re] of IMPORT_PARAMS) {
          if (raw[key] === undefined && re.test(label)) raw[key] = valueAt();
        }
        if (methodFound === null && /计税方式/.test(label)) {
          const v = valueAt();
          if (v) methodFound = v.indexOf("一般") >= 0 ? "general" : "diff";
        }
      }
    }

    // 表头：同时有「岗位」「人数」和任一合计列
    let headerRow = -1;
    let head = null;
    for (let r = 0; r < rows.length; r++) {
      const line = rows[r].map(cellText);
      if (
        line.indexOf("岗位") >= 0 &&
        line.indexOf("人数") >= 0 &&
        line.some((c) => c === "人均月合计" || c === "月合计" || c === "年合计")
      ) {
        headerRow = r;
        head = line;
        break;
      }
    }
    if (!head) {
      return { error: "没找到岗位表头（要有「岗位」「人数」「人均月合计」），这张表可能不是本程序导出的测算表" };
    }

    const idxName = head.indexOf("岗位");
    const idxPeople = head.indexOf("人数");
    const idxShift = head.indexOf("班次");
    const idxHead = head.indexOf("折算人数");
    const idxPerson = head.indexOf("人均月合计");
    const labelFrom = 1 + Math.max(idxPeople, idxShift, idxHead, 0);
    const labelTo = idxPerson > labelFrom ? idxPerson : head.length;

    const items = [];
    const colItem = [];
    const usedKeys = new Set();
    for (let c = labelFrom; c < labelTo; c++) {
      const label = String(head[c] || "").trim();
      if (!label || /人均月|月合计|年合计/.test(label)) continue;
      let key = "";
      for (const [k, re] of IMPORT_ITEMS) {
        if (!usedKeys.has(k) && re.test(label)) {
          key = k;
          break;
        }
      }
      if (!key) {
        do {
          itemSeq += 1;
          key = `x${itemSeq}`;
        } while (usedKeys.has(key));
      }
      // label 最多 12 字（表头输入框放得下）
      items.push({ key, label: [...label].slice(0, 12).join("") });
      usedKeys.add(key);
      colItem[c] = key;
    }
    if (!items.length) return { error: "表头里没认出成本项列" };

    const outRows = [];
    for (let r = headerRow + 1; r < rows.length && outRows.length < MAX_ROWS; r++) {
      const line = rows[r].map(cellText);
      const name = String(line[idxName] || "").trim();
      if (!name || name.indexOf("合计") === 0) break;
      const peopleRead = parseAmount(line[idxPeople] || "");
      const peopleNum = peopleRead.bad || peopleRead.empty ? null : peopleRead.value;
      const pos = { name, people: "", shift: "" };
      for (const item of items) pos[item.key] = "";
      if (peopleNum != null) pos.people = String(Math.round(peopleNum));
      for (let c = labelFrom; c < labelTo; c++) {
        const key = colItem[c];
        if (!key) continue;
        const v = line[c] || "";
        // 导出表把空金额写成 0，导回来还成空，表格不至于满屏 0（两者算出来一样）
        pos[key] = /^0(\.0+)?$/.test(v) ? "" : v;
      }
      // 班次：有就用；没有（老版本导出没有这一列）就按 折算人数 ÷ 人数 反推
      let shift = idxShift >= 0 ? line[idxShift] || "" : "";
      if (!shift && idxHead >= 0 && peopleNum) {
        const headNum = parseNum(line[idxHead] || "");
        if (headNum != null) {
          const ratio = roundTo(headNum / peopleNum, 2);
          if (ratio > 0 && Math.abs(ratio - 1) > 1e-9) shift = String(ratio);
        }
      }
      // 白班写 1 和留空等价，统一留空（表里更干净）
      if (shift && Math.abs((parseNum(shift) || 0) - 1) < 1e-9) shift = "";
      pos.shift = shift;
      outRows.push(pos);
    }
    if (!outRows.length) return { error: "表头下面没读到岗位行" };

    const params = {};
    for (const [key] of IMPORT_PARAMS) {
      const v = raw[key];
      const isFee = FEE_KEYS.indexOf(key) >= 0;
      if (v === undefined || v === "") {
        if (isFee) params[key] = ""; // 老表没有费率行：回到按金额填列，别把当前费率带进来
        continue;
      }
      // 「按金额填列（约 x）」「留空」这种说明文字当没填
      if (isFee && !/^[0-9.,]+$/.test(v)) {
        params[key] = "";
        continue;
      }
      params[key] = v.replace(/,/g, "");
    }
    if (!params.maxPrice) {
      return { error: "没找到「最高限价」，这张表可能不是本程序导出的测算表" };
    }

    return { params, taxMethod: methodFound || "diff", items, positions: outRows };
  }

  function applyImportedCost(parsed, fileName) {
    // 先换成本项，normPosition 要按新的列去建字段；管理费、利润统一排到最前面
    costItems = parsed.items;
    positions = parsed.positions.length ? parsed.positions : [emptyPosition()];
    for (const [key, value] of Object.entries(parsed.params)) {
      const input = paramInputs[key];
      if (!input) continue;
      input.value = value;
    }
    taxMethod = normalizeMethod(parsed.taxMethod);
    // 岗位整表换过，让价是按行号存的，直接清掉
    resetBidCuts();
    rebuildTable();
    updateMethodChrome();
    recalc();
    const rowsUsed = positions.filter((p) => !isRowBlank(p)).length;
    App.util.toast(`已导入「${fileName}」：${rowsUsed} 个岗位 / ${costItems.length} 个成本项`);
  }

  /* ---------- 状态 / 模板 ---------- */
  function getState() {
    const out = { taxMethod };
    for (const key of RATE_KEYS) out[key] = paramInputs[key].value;
    return out;
  }

  function setState(s) {
    if (!s || typeof s !== "object") return;
    taxMethod = normalizeMethod(s.taxMethod);
    for (const key of RATE_KEYS) {
      if (typeof s[key] === "string" || typeof s[key] === "number") {
        paramInputs[key].value = String(s[key]);
      }
    }
    updateMethodChrome();
    recalc();
  }

  function tplGetState() {
    const out = {
      taxMethod,
      itemOrder: ITEM_ORDER,
      positions: clonePositions(positions),
      costItems: costItems.map((item) => ({ key: item.key, label: item.label })),
    };
    for (const key of STATE_KEYS) {
      const input = paramInputs[key];
      out[key] = input ? input.value : "";
    }
    return out;
  }

  /** 清空让价试算（换模板 / 恢复默认 / 换项目时调用，避免旧让价串到新岗位） */
  function resetBidCuts() {
    bidCuts = [];
    if (bidRefs.pctInput) bidRefs.pctInput.value = "";
    if (bidRefs.targetInput) bidRefs.targetInput.value = "";
  }

  function tplSetState(s) {
    if (!s || typeof s !== "object") return;
    if (s.taxMethod !== undefined) taxMethod = normalizeMethod(s.taxMethod);
    for (const key of STATE_KEYS) {
      const input = paramInputs[key];
      if (!input) continue;
      if (typeof s[key] === "string" || typeof s[key] === "number") {
        input.value = String(s[key]);
      } else if (FEE_KEYS.indexOf(key) >= 0) {
        // 老模板没有取费率：清空＝回归按金额填列
        input.value = "";
      }
    }
    costItems = normalizeItems(s.costItems);
    // 老草稿 / 老模板：管理费、利润先挪到最前面（只迁一次，见 frontFeeItems）
    if (s.itemOrder !== ITEM_ORDER) costItems = frontFeeItems(costItems);
    if (Array.isArray(s.positions)) {
      positions = s.positions.slice(0, MAX_ROWS).map(normPosition);
      if (!positions.length) positions = clonePositions(DEFAULT_POSITIONS.slice(0, 5));
    }
    // 岗位整体换过，原来的让价按行号存已经对不上，直接清掉
    resetBidCuts();
    rebuildTable();
    updateMethodChrome();
    recalc();
  }

  function getTemplateState() {
    return tplGetState();
  }

  function hasAnyInput() {
    return positions.some((p) => !isRowBlank(p));
  }

  function tplConfirmApply(_state, run) {
    if (!hasAnyInput()) return run();
    App.templates.confirm(
      "套用模板",
      "当前成本表里的参数和岗位会被模板内容替换，替换后不能撤销。",
      "套用",
      run
    );
  }

  function tplConfirmReset(run) {
    App.templates.confirm(
      "恢复默认",
      "成本表会恢复成默认参数和 5 行岗位示例，当前填写内容会被清掉，恢复后不能撤销。",
      "恢复",
      run
    );
  }

  /**
   * 草稿快照（重启后接着用）：比模板多带一列让价。
   * 让价是按行索引存的填写数据，模板不带它（套用模板会 resetBidCuts），
   * 但草稿该带上 —— 不然重启后其它数字都在、只有让价没了。
   */
  function draftGetState() {
    const out = tplGetState();
    out.bidCuts = positions.map((_, i) => String(bidCuts[i] == null ? "" : bidCuts[i]));
    return out;
  }

  function draftSetState(s) {
    if (!s || typeof s !== "object") return;
    tplSetState(s); // 里面会 resetBidCuts、重建表格并重算
    if (!Array.isArray(s.bidCuts)) return;
    const cuts = s.bidCuts
      .slice(0, positions.length)
      .map((v) => (typeof v === "string" || typeof v === "number" ? String(v) : ""));
    while (cuts.length < positions.length) cuts.push("");
    bidCuts = cuts;
    if (lastCalc) updateBidSim(lastCalc);
    else recalc();
  }

  costItems = defaultCostItems();
  positions = clonePositions(DEFAULT_POSITIONS);

  return {
    build,
    getState,
    setState,
    getTemplateState,
    getDraftState: draftGetState,
    setDraftState: draftSetState,
    // 切回本页时先把上次留下的框选清掉，免得 Ctrl+C 复制到看不见的旧选区
    onShow() {
      clearGridSel();
      lastCell = null;
    },
  };
})();
