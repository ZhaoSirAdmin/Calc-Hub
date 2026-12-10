/* 得分计算页：以各报价的平均值作为基准价，计算报价得分
   偏差率 = (我的报价 − 基准价) ÷ 基准价
   得分 = 满分分值 − 偏差幅度 × 每 1% 扣分（高于/低于可分别设置），最低 0 分
   （对应 Python 版 data/score_calc.py） */
"use strict";

App.Pages = App.Pages || {};

App.Pages.score = (function () {
  const { Segmented, ResultCard, ParamInput } = App.components;
  const { el, fmt, fmtG, parseNum } = App.util;

  let textArea, modeSeg, cardBase, cardCnt, myInput;
  let paramSet = [], cardDev, cardScore, formulaEl, rankList;

  function build(container) {
    const body = el("div", "page-body");

    body.appendChild(el("div", "section-title", "各家报价（支持逗号、顿号、空格或换行分隔）"));
    textArea = el("textarea", "textarea h90");
    textArea.placeholder = "例如：40500, 41200, 39800\n或每行一个报价";
    textArea.addEventListener("input", recalc);
    body.appendChild(textArea);

    body.appendChild(el("div", "section-title", "基准价取值方式（平均值为基准价）"));
    modeSeg = Segmented(["直接取平均值", "去掉最高和最低后取平均"], recalc);
    body.appendChild(modeSeg.el);

    cardBase = ResultCard("基准价（平均值）", "var(--warn)");
    cardBase.el.classList.add("wide");
    cardCnt = ResultCard("参与报价家数", "var(--ok-bright)");
    const rowCards = el("div", "cards-row");
    rowCards.append(cardBase.el, cardCnt.el);
    body.appendChild(rowCards);

    body.appendChild(el("div", "section-title", "我的报价"));
    myInput = el("input", "input");
    myInput.type = "text";
    myInput.placeholder = "请输入我方报价（元）";
    myInput.addEventListener("input", recalc);
    body.appendChild(myInput);

    const paramRow = el("div", "param-row");
    [
      ["满分分值", "40"],
      ["每高1%扣分", "2"],
      ["每低1%扣分", "1"],
    ].forEach(([name, dft]) => {
      const p = ParamInput(name, dft);
      p.input.addEventListener("input", recalc);
      paramSet.push(p);
      paramRow.appendChild(p.el);
    });
    body.appendChild(paramRow);

    cardDev = ResultCard("偏差率", "var(--text-faint)");
    cardScore = ResultCard("得分", "var(--accent)");
    const rowRes = el("div", "cards-row");
    rowRes.append(cardDev.el, cardScore.el);
    body.appendChild(rowRes);

    formulaEl = el("div", "formula");
    body.appendChild(formulaEl);

    body.appendChild(el("div", "section-title", "各家得分排序（按同一基准价计算，得分高者在前）"));
    rankList = el("div", "list h140");
    body.appendChild(rankList);

    // 模板条放页面最下面，不挡着输入
    App.templates.attach(body, "score", { getState, setState });
    container.appendChild(body);
    recalc();
  }

  function parsePrices() {
    const text = textArea.value.trim();
    if (!text) return [];
    const values = [];
    for (const tok of text.split(/[，,、;；\s]+/)) {
      if (!tok) continue;
      const v = parseNum(tok);
      if (v !== null) values.push(v);
    }
    return values;
  }

  function recalc() {
    const values = parsePrices();
    const trimmed = modeSeg.index() === 1; // 去掉最高最低
    cardBase.setTitle(trimmed ? "基准价（去掉最高最低）" : "基准价（平均值）");
    let used = values;
    if (trimmed && values.length >= 3) {
      used = values.slice().sort((a, b) => a - b).slice(1, -1); // 去掉一个最高价和一个最低价
    }

    if (!used.length) {
      cardBase.setValue("--");
      cardCnt.setValue("--");
      cardDev.setValue("--");
      cardScore.setValue("--");
      rankList.textContent = "";
      formulaEl.textContent = "请输入各家报价后自动计算基准价；去掉最高最低需至少 3 家报价";
      return;
    }

    const base = used.reduce((s, v) => s + v, 0) / used.length;
    cardBase.setValue(fmt(base) + " 元");
    cardCnt.setValue(String(used.length));

    const my = parseNum(myInput.value);
    const full = parseNum(paramSet[0].input.value);
    const kUp = parseNum(paramSet[1].input.value);
    const kDown = parseNum(paramSet[2].input.value);
    if (base === 0) {
      cardDev.setValue("--");
      cardScore.setValue("--");
      rankList.textContent = "";
      formulaEl.textContent = "基准价为 0，无法计算偏差率，请检查各家报价";
      return;
    }
    if (my === null || full === null || kUp === null || kDown === null) {
      cardDev.setValue("--");
      cardScore.setValue("--");
      rankList.textContent = "";
      formulaEl.textContent = "请填写我的报价及评分参数后计算得分";
      return;
    }
    if (full < 0 || kUp < 0 || kDown < 0) {
      cardDev.setValue("--");
      cardScore.setValue("--");
      rankList.textContent = "";
      formulaEl.textContent = "评分参数不能为负数，请检查输入";
      return;
    }

    const dev = ((my - base) / base) * 100; // 偏差率（%）
    const k = dev >= 0 ? kUp : kDown;
    const score = Math.max(0, full - Math.abs(dev) * k);

    cardDev.setValue(devText(dev) + "%");
    cardScore.setValue(score.toFixed(2) + " 分");
    formulaEl.textContent =
      `公式：偏差率 = (我的报价 − 基准价) ÷ 基准价；` +
      `得分 = 满分分值 ${fmtG(full)} − ${Math.abs(dev).toFixed(2)} × ${fmtG(k)}（每 1% 扣分），最低 0 分` +
      // 选了「去掉最高最低」但报价不足 3 家时，实际是按平均值算的，得说清楚
      (trimmed && values.length < 3 ? `（只有 ${values.length} 家报价，不足 3 家，未去掉最高最低价）` : "");
    buildRank(values, base, full, kUp, kDown, my);
  }

  /** 偏差率文本：+1.23% / −1.23%；极小的负偏差别显示成「-0.00%」 */
  function devText(dev) {
    const t = dev.toFixed(2);
    if (t === "-0.00") return "0.00";
    return (dev >= 0 ? "+" : "") + t;
  }

  /** 按同一基准价计算每家报价的得分，按得分降序展示 */
  function buildRank(values, base, full, kUp, kDown, my) {
    rankList.textContent = "";
    const rows = values.map((v) => {
      const dev = ((v - base) / base) * 100;
      const k = dev >= 0 ? kUp : kDown;
      return [v, dev, Math.max(0, full - Math.abs(dev) * k)];
    });
    rows.sort((a, b) => (b[2] - a[2]) || (Math.abs(a[1]) - Math.abs(b[1]))); // 得分降序，同分按偏差小者在前
    rows.forEach(([v, dev, sc], i) => {
      const mark = my !== null && Math.abs(v - my) < 1e-9 ? "  ★我方" : "";
      rankList.appendChild(
        el("div", "list-item", `第${i + 1}名   报价 ${fmt(v)} 元   偏差 ${devText(dev)}%   得分 ${sc.toFixed(2)}${mark}`)
      );
    });
  }

  // 这里只存取值方式与评分参数；填的报价走草稿自动保存
  function getState() {
    return {
      mode: modeSeg.index(),
      params: paramSet.map((p) => p.input.value),
    };
  }

  function setState(s) {
    let mode = parseInt(s.mode, 10);
    mode = mode === 0 || mode === 1 ? mode : 0;
    modeSeg.setIndex(mode);
    if (Array.isArray(s.params)) {
      paramSet.forEach((p, i) => {
        const text = s.params[i];
        if (typeof text === "string") p.input.value = text;
      });
    }
    recalc();
  }

  function getDraftState() {
    return {
      ...getState(),
      prices: textArea.value,
      my: myInput.value,
    };
  }

  function setDraftState(s) {
    if (!s || typeof s !== "object") return;
    setState(s);
    textArea.value = typeof s.prices === "string" ? s.prices : "";
    myInput.value = typeof s.my === "string" ? s.my : "";
    recalc();
  }

  return { build, getState, setState, getDraftState, setDraftState };
})();
