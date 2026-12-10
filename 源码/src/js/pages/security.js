/* 保安公司计算页：价税合计 ⇄ 不含税金额（一个输入框，标题处切换已知的是哪一个）
   模式一（差额纳税）：税额 = 价税合计 × A% ÷ B% × C%
   模式二（保安 · 简易计税）：税额 = 价税合计 ÷ A% × B%
   切换「已知」时，输入框里的金额会自动换算成另一种口径；
   模板只存模式与参数，不存金额（与其它页一致）。
   （对应 Python 版 data/security_calc.py） */
"use strict";

App.Pages = App.Pages || {};

App.Pages.security = (function () {
  const { Segmented, ResultCard, ParamInput } = App.components;
  const { el, fmt, fmtG, parseNum, parseIntStrict } = App.util;

  const DECIMAL_PRESETS = [
    ["全部", null],
    ["2", 2],
    ["3", 3],
    ["4", 4],
    ["6", 6],
  ];

  let modeSeg, amountInput, basisBtn, basisLabel, hintLabel;
  let decimalNd = null;
  let decimalPills = [], decimalInput;
  let paramSet = [], formulaEl;
  let cardTax, cardEx, cardInc;
  let lastBase = "inc"; // "inc"：已知价税合计；"ex"：已知不含税金额

  function build(container) {
    const body = el("div", "page-body");

    body.appendChild(el("div", "section-title", "计算模式"));
    modeSeg = Segmented(["差额纳税", "保安 · 简易计税"], onModeChanged);
    body.appendChild(modeSeg.el);

    // 已知口径切换：点标题就换成另一种（价税合计 ⇄ 不含税金额）
    basisBtn = el("button", "basis-toggle");
    basisBtn.type = "button";
    basisLabel = el("span", "", "价税合计（已知）");
    basisBtn.append(basisLabel, el("span", "swap", "⇄"));
    basisBtn.title = "点一下切换：已知价税合计 / 已知不含税金额";
    basisBtn.addEventListener("click", toggleBasis);
    body.appendChild(basisBtn);

    amountInput = el("input", "input");
    amountInput.type = "text";
    amountInput.placeholder = "输入含税价，如 5345";
    amountInput.addEventListener("input", recalc);
    body.appendChild(amountInput);

    body.appendChild(el("div", "section-title", "小数位保留（默认全部显示）"));
    const decRow = el("div", "decimal-row");
    DECIMAL_PRESETS.forEach(([text, nd]) => {
      const p = el("button", "pill", text);
      p.type = "button";
      p.addEventListener("click", () => pickDecimal(nd));
      decRow.appendChild(p);
      decimalPills.push(p);
    });
    decimalPills[0].classList.add("active");
    decRow.appendChild(el("span", "suffix", "自定义"));
    decimalInput = el("input", "input narrow");
    decimalInput.type = "text";
    decimalInput.placeholder = "位数";
    decimalInput.title = "自定义小数位，可填 0 ~ 10 位";
    decimalInput.addEventListener("input", onDecimalEdited);
    decRow.appendChild(decimalInput);
    body.appendChild(decRow);

    const paramRow = el("div", "param-row");
    ["A", "B", "C"].forEach((name) => {
      const p = ParamInput(name);
      p.input.addEventListener("input", recalc);
      paramSet.push(p);
      paramRow.append(p.el);
    });
    body.appendChild(paramRow);

    hintLabel = el("div", "formula");
    body.appendChild(hintLabel);

    cardTax = ResultCard("税额", "var(--warn)");
    cardEx = ResultCard("不含税金额", "var(--accent)");
    cardInc = ResultCard("价税合计", "var(--ok-bright)");
    const cardsRow = el("div", "cards-row");
    cardsRow.append(cardEx.el, cardTax.el, cardInc.el);
    body.appendChild(cardsRow);

    formulaEl = el("div", "calc-trace");
    body.appendChild(formulaEl);

    // 模板条放页面最下面，不挡着输入
    App.templates.attach(body, "security", { getState, setState });
    container.appendChild(body);

    syncBasisUI();
    onModeChanged(0);
    recalc();
  }

  /* ---------- 小数位选择 ---------- */
  // toFixed 最多支持 100 位，位数再多会抛 RangeError 把整页计算打断；金额场景 10 位足够
  const MAX_DECIMAL = 10;

  function clampDecimal(n) {
    return Math.min(MAX_DECIMAL, Math.max(0, n));
  }

  function pickDecimal(nd) {
    decimalNd = nd === null ? null : clampDecimal(nd);
    decimalInput.value = "";
    syncDecimalPills();
    recalc();
  }

  function onDecimalEdited() {
    const t = decimalInput.value.trim();
    if (!t) return;
    const n = parseIntStrict(t);
    if (n === null) return; // 「3abc」「2.5」之类不当作小数位
    decimalNd = clampDecimal(n);
    if (n !== decimalNd) decimalInput.value = String(decimalNd); // 超过上限时把框里的数也改回来
    syncDecimalPills();
    recalc();
  }

  function syncDecimalPills() {
    let matched = false;
    decimalPills.forEach((p, i) => {
      const on = decimalNd === DECIMAL_PRESETS[i][1];
      p.classList.toggle("active", on);
      matched = matched || on;
    });
    // 自定义位数不在预设内时，预设全部不选中
    if (!matched && decimalNd !== null) {
      decimalPills.forEach((p) => p.classList.remove("active"));
    }
  }

  /** 按所选小数位格式化；null 时全部显示 */
  function fmtValue(v) {
    if (decimalNd === null) return fmtG(v, 15);
    return fmt(v, decimalNd);
  }

  /** 写回输入框的数字不带千分位，方便接着改 */
  function fmtInputValue(v) {
    return fmtValue(v).replace(/,/g, "");
  }

  /* ---------- 已知口径切换 ---------- */
  function syncBasisUI() {
    const inc = lastBase === "inc";
    basisLabel.textContent = inc ? "价税合计（已知）" : "不含税金额（已知）";
    amountInput.placeholder = inc ? "输入含税价，如 5345" : "输入不含税价，如 5000";
  }

  /** 切换时把当前金额换算成另一个口径，不让用户重填 */
  function toggleBasis() {
    const raw = amountInput.value.replace(/,/g, "").trim();
    const base = raw ? parseNum(raw) : null;
    const p = readParams(modeSeg.index());
    // 换算不了（金额还没填、格式不对、参数不合法）就原样留着，别把用户敲的数清掉
    let next = amountInput.value;

    if (base !== null && !p.err) {
      const k = p.k;
      if (lastBase === "inc") {
        next = fmtInputValue(base * (1 - k)); // 含税 → 不含税
      } else if (1 - k > 1e-12) {
        next = fmtInputValue(base / (1 - k)); // 不含税 → 含税
      } else {
        // 税额已经不小于金额：反算会得到无穷大，这时候别硬换，
        // 否则同一个数字会被当成另一种口径直接算错
        App.util.toast("当前参数下税额已不小于金额，换不了口径，请先检查 A / B / C", "error");
        return;
      }
    }

    lastBase = lastBase === "inc" ? "ex" : "inc";
    syncBasisUI();
    amountInput.value = next;
    recalc();
    amountInput.focus();
  }

  /* ---------- 模式切换 ---------- */
  // 每个模式各自记住上次填的参数：切走再切回来不会被打回默认值
  let modeIdx = -1;
  const modeParams = [
    ["10", "106", "6"], // 差额纳税
    ["101", "1", ""], // 保安 · 简易计税
  ];

  function onModeChanged(idx) {
    // 切走之前，先把上一个模式当前填的值记下来
    if (modeIdx === 0 || modeIdx === 1) {
      modeParams[modeIdx] = paramSet.map((p) => p.input.value);
    }
    modeIdx = idx;

    const names = idx === 0 ? ["比例A(10)", "系数B(106)", "税率C(6)"] : ["系数A(101)", "税率B(1)", ""];
    const vals = modeParams[idx];
    paramSet.forEach((p, i) => {
      p.labelEl.textContent = names[i];
      p.labelEl.classList.toggle("hidden", !names[i]);
      p.input.classList.toggle("hidden", !names[i]);
      p.input.value = vals[i] == null ? "" : vals[i];
    });
    // 这里不放具体数字：参数可以改，写死 101% × 1% 会和实际计算对不上（下方公式行会带实际参数）
    hintLabel.textContent = idx === 0 ? "" : "简易计税：税额 = 价税合计 ÷ 系数A × 税率B";
    recalc();
  }

  /** 取当前模式的参数，并算出税额占比 k（税额 = 价税合计 × k） */
  function readParams(idx) {
    if (idx === 0) {
      const a = parseNum(paramSet[0].input.value);
      const b = parseNum(paramSet[1].input.value);
      const c = parseNum(paramSet[2].input.value);
      if (a === null || b === null || c === null) return { err: "参数 A / B / C 格式有误，请检查输入" };
      if (a <= 0 || b <= 0) return { err: "比例 A / 系数 B 必须大于 0，请检查参数" };
      if (c < 0) return { err: "税率 C 不能为负数，请检查参数" };
      const k = (a / b) * (c / 100);
      if (!(k >= 0 && k < 1)) return { err: "税额占比应在 0 ~ 100% 之间，请检查参数" };
      return { k, a, b, c };
    }
    const a = parseNum(paramSet[0].input.value);
    const b = parseNum(paramSet[1].input.value);
    if (a === null || b === null) return { err: "参数 A / B 格式有误，请检查输入" };
    if (a <= 0) return { err: "系数 A 必须大于 0，请检查参数" };
    if (b < 0) return { err: "税率 B 不能为负数，请检查参数" };
    const k = b / a;
    if (!(k >= 0 && k < 1)) return { err: "税额占比应在 0 ~ 100% 之间，请检查参数" };
    return { k, a, b };
  }

  function showEmpty(msg) {
    cardTax.setValue("--");
    cardEx.setValue("--");
    cardInc.setValue("--");
    formulaEl.textContent = msg;
  }

  function recalc() {
    const raw = amountInput.value.replace(/,/g, "").trim();
    if (!raw) {
      showEmpty("填入金额后自动计算");
      return;
    }

    const base = parseNum(raw);
    if (base === null) {
      showEmpty("金额格式有误，请检查输入");
      return;
    }

    const idx = modeSeg.index();
    const p = readParams(idx);
    if (p.err) {
      showEmpty(p.err);
      return;
    }

    const k = p.k;
    let inc, ex;
    if (lastBase === "inc") {
      inc = base;
      ex = inc * (1 - k);
    } else {
      if (1 - k <= 1e-12) {
        showEmpty("当前参数下税额已不小于金额，无法反算，请检查 A / B / C");
        return;
      }
      ex = base;
      inc = ex / (1 - k);
    }
    const tax = inc - ex;

    cardTax.setValue(fmtValue(tax) + " 元");
    cardEx.setValue(fmtValue(ex) + " 元");
    cardInc.setValue(fmtValue(inc) + " 元");
    formulaEl.textContent = buildFormulaText(idx, p);
  }

  /**
   * 公式说明：跟着「已知口径」和「计算模式」变，但不代入具体金额。
   * 已知含税时先算税额，已知不含税时先反推价税合计。
   */
  function buildFormulaText(idx, p) {
    const a = `${fmtG(p.a)}%`;
    const b = `${fmtG(p.b)}%`;
    const lines = [];

    if (idx === 0) {
      const c = `${fmtG(p.c)}%`;
      if (lastBase === "inc") {
        lines.push(`税额 = 价税合计 × ${a} ÷ ${b} × ${c}`);
        lines.push(`不含税金额 = 价税合计 − 税额`);
      } else {
        lines.push(`价税合计 = 不含税金额 ÷ (1 − ${a} ÷ ${b} × ${c})`);
        lines.push(`税额 = 价税合计 − 不含税金额`);
      }
    } else if (lastBase === "inc") {
      lines.push(`税额 = 价税合计 ÷ ${a} × ${b}`);
      lines.push(`不含税金额 = 价税合计 − 税额`);
    } else {
      lines.push(`价税合计 = 不含税金额 ÷ (1 − ${b} ÷ ${a})`);
      lines.push(`税额 = 价税合计 − 不含税金额`);
    }
    return lines.join("\n");
  }

  /* ---------- 状态保存 / 恢复 ---------- */
  // 这里只存小数位与比例系数等设置项；填的金额走草稿自动保存
  function getState() {
    return {
      mode: modeSeg.index(),
      amount: "",
      base: lastBase,
      params: paramSet.map((p) => p.input.value),
      decimal: decimalInput.value || decimalNd,
    };
  }

  function setState(s) {
    let mode = parseInt(s.mode, 10);
    mode = mode === 0 || mode === 1 ? mode : 0;
    modeSeg.setIndex(mode, true);
    if (Array.isArray(s.params)) {
      paramSet.forEach((p, i) => {
        const text = s.params[i];
        if (typeof text === "string") p.input.value = text;
      });
      // 存档里的参数也要记进当前模式的缓存，切走再切回来才不会被默认值顶掉
      modeParams[mode] = paramSet.map((p) => p.input.value);
    }
    // 「已知」口径算设置，跟着存档；老设置没有这个字段就按含税
    lastBase = s.base === "ex" ? "ex" : "inc";
    syncBasisUI();
    const d = s.decimal;
    if (typeof d === "number" && Number.isFinite(d)) {
      pickDecimal(d);
      if (!DECIMAL_PRESETS.some(([, nd]) => nd === decimalNd)) {
        decimalInput.value = String(decimalNd); // 存档里的超限位数按钳制后的值显示
      }
    } else if (typeof d === "string" && d) {
      const n = parseIntStrict(d);
      if (n !== null) {
        pickDecimal(n);
        if (!DECIMAL_PRESETS.some(([, nd]) => nd === decimalNd)) decimalInput.value = String(decimalNd);
      } else {
        pickDecimal(null); // 存档里的位数不是数字：退回「全部」
      }
    } else {
      pickDecimal(null); // 没有小数位设置（或存的是「全部」）→ 回到全部显示
    }
    recalc();
  }

  function getDraftState() {
    return { ...getState(), amount: amountInput.value };
  }

  function setDraftState(s) {
    if (!s || typeof s !== "object") return;
    setState(s);
    amountInput.value = typeof s.amount === "string" ? s.amount : "";
    recalc();
  }

  return { build, getState, setState, getDraftState, setDraftState };
})();
