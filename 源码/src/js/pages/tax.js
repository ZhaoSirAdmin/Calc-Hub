/* 税务计算页：一般纳税人 / 小规模纳税人，含税与不含税金额互算
   （对应 Python 版 data/tax_calc.py） */
"use strict";

App.Pages = App.Pages || {};

App.Pages.tax = (function () {
  const { Segmented, ResultCard, RatePicker } = App.components;
  const { el, fmt, fmtG, parseNum } = App.util;

  const GENERAL_PRESETS = [13, 9, 6, 0];
  const SMALL_PRESETS = [3, 1, 0];

  let typeSeg, ratePicker, dirSeg, amountInput;
  let cardEx, cardTax, cardInc, formulaEl;

  function build(container) {
    const body = el("div", "page-body");

    body.appendChild(el("div", "section-title", "纳税人类型"));
    typeSeg = Segmented(["一般纳税人", "小规模纳税人"], onTypeChanged);
    body.appendChild(typeSeg.el);

    body.appendChild(el("div", "section-title", "税率 / 征收率"));
    ratePicker = RatePicker(GENERAL_PRESETS, "税率", recalc);
    ratePicker.setRateText("13");
    body.appendChild(ratePicker.el);

    body.appendChild(el("div", "section-title", "计算方向"));
    dirSeg = Segmented(["含税金额 → 不含税", "不含税金额 → 含税"], recalc);
    body.appendChild(dirSeg.el);

    amountInput = el("input", "input");
    amountInput.type = "text";
    amountInput.placeholder = "请输入金额（元）";
    amountInput.addEventListener("input", recalc);
    body.appendChild(amountInput);

    cardEx = ResultCard("不含税金额", "var(--accent)");
    cardTax = ResultCard("税额", "var(--warn)");
    cardInc = ResultCard("含税金额", "var(--ok-bright)");
    const row = el("div", "cards-row");
    row.append(cardEx.el, cardTax.el, cardInc.el);
    body.appendChild(row);

    formulaEl = el("div", "formula");
    body.appendChild(formulaEl);

    // 模板条放页面最下面，不挡着输入
    App.templates.attach(body, "tax", { getState, setState });
    container.appendChild(body);
    recalc();
  }

  function onTypeChanged(idx) {
    if (idx === 0) {
      ratePicker.setPresets(GENERAL_PRESETS);
      ratePicker.setRateText("13");
    } else {
      ratePicker.setPresets(SMALL_PRESETS);
      ratePicker.setRateText("3");
    }
    recalc();
  }

  function recalc() {
    const rate = ratePicker.rate();
    const text = amountInput.value.trim();
    if (!text) {
      cardEx.setValue("--");
      cardTax.setValue("--");
      cardInc.setValue("--");
      formulaEl.textContent = "请输入金额后自动计算";
      return;
    }
    if (rate === null) {
      cardEx.setValue("--");
      cardTax.setValue("--");
      cardInc.setValue("--");
      formulaEl.textContent = "税率格式有误，请检查输入";
      return;
    }
    if (rate < 0) {
      cardEx.setValue("--");
      cardTax.setValue("--");
      cardInc.setValue("--");
      formulaEl.textContent = "税率不能为负数，请检查输入";
      return;
    }
    const amount = parseNum(text);
    if (amount === null) {
      cardEx.setValue("--");
      cardTax.setValue("--");
      cardInc.setValue("--");
      formulaEl.textContent = "金额格式有误，请检查输入";
      return;
    }

    const r = rate / 100;
    let ex, tax, inc;
    if (dirSeg.index() === 0) {
      inc = amount;
      ex = inc / (1 + r);
      tax = inc - ex;
      formulaEl.textContent = `公式：不含税金额 = 含税金额 ÷ (1 + ${fmtG(rate)}%)；税额 = 含税金额 − 不含税金额`;
    } else {
      ex = amount;
      tax = ex * r;
      inc = ex + tax;
      formulaEl.textContent = `公式：税额 = 不含税金额 × ${fmtG(rate)}%；含税金额 = 不含税金额 + 税额`;
    }

    cardEx.setValue(fmt(ex) + " 元");
    cardTax.setValue(fmt(tax) + " 元");
    cardInc.setValue(fmt(inc) + " 元");
  }

  // 这里只存纳税人类型、税率、计算方向；填的金额走草稿自动保存
  function getState() {
    return {
      type: typeSeg.index(),
      rate: ratePicker.input.value,
      direction: dirSeg.index(),
    };
  }

  function setState(s) {
    const type = parseInt(s.type, 10);
    typeSeg.setIndex(Number.isInteger(type) ? type : 0, true);
    if (typeof s.rate === "string") ratePicker.setRateText(s.rate);
    const dir = parseInt(s.direction, 10);
    if (Number.isInteger(dir)) dirSeg.setIndex(dir);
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
