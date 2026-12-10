/* 个税计算页：填月收入，直接告诉你这个月扣多少税、到手多少
   按北京制度自动计算：五险一金（北京个人比例，基数封顶保底）+ 累计预扣法
   每月扣款 = 前 m 个月累计应纳税额 − 前 m−1 个月累计已扣税额
   （对应 Python 版 data/income_tax.py） */
"use strict";

App.Pages = App.Pages || {};

App.Pages.incomeTax = (function () {
  const { Segmented, ResultCard } = App.components;
  const { el, fmt, fmtG, parseNum } = App.util;

  const THRESHOLD = 5000; // 免征额（5000 元/月）
  const SI_UPPER = 36348.0; // 北京 2026 年度社保缴费基数上限
  const SI_LOWER = 7270.0; // 北京 2026 年度社保缴费基数下限
  const GJJ_RATE = 12.0; // 公积金默认 12%（北京上限比例）

  // 七级税率表：国家税务总局公告 2018 年第 61 号《个人所得税扣缴申报管理办法（试行）》
  // 附件的「个人所得税预扣率表一」。注意这是**累计**口径（36,000 起跳），
  // 不是按月换算的 3,000 / 12,000 那一张（那张只用于非居民和年终奖）。
  // [累计预扣预缴应纳税所得额上限, 预扣率, 速算扣除数]
  const TIERS = [
    [36000, 0.03, 0],
    [144000, 0.1, 2520],
    [300000, 0.2, 16920],
    [420000, 0.25, 31920],
    [660000, 0.3, 52920],
    [960000, 0.35, 85920],
    [Infinity, 0.45, 181920],
  ];

  /** 按七级税率表计算，返回 [税额, 税率] */
  function taxByTiers(taxable) {
    if (taxable <= 0) return [0, 0];
    for (const [upper, r, q] of TIERS) {
      if (taxable <= upper) return [taxable * r - q, r];
    }
    return [0, 0];
  }

  /** 北京职工个人五险一金月缴纳额（基数按工资核定，封顶保底） */
  function beijingSi(income, withGjj) {
    const base = Math.min(Math.max(income, SI_LOWER), SI_UPPER);
    let si = base * 0.08 + base * 0.02 + 3 + base * 0.002; // 养老 8% + 医疗 2%+3 + 失业 0.2%
    if (withGjj) si += (base * GJJ_RATE) / 100;
    return si;
  }

  let incomeInput, gjjSeg, siInput, monthInput, specialInput;
  let cardTax, cardNet, cardRate, cardCum, cardYear, formulaEl, yearList;
  let lastListMonth = 0; // 上次滚动到的月份：只在月份真的变了才滚，免得每敲一个数字页面就跳一下

  function build(container) {
    const body = el("div", "page-body gap-14");

    body.appendChild(el("div", "section-title", "月收入（税前）"));
    incomeInput = el("input", "input");
    incomeInput.type = "text";
    incomeInput.placeholder = "例如：15000";
    incomeInput.addEventListener("input", recalc);
    body.appendChild(incomeInput);

    body.appendChild(el("div", "section-title", "公积金（公司是否给你交一金）"));
    gjjSeg = Segmented(["交一金（公积金 12%）", "不交一金（只有三险）"], recalc);
    body.appendChild(gjjSeg.el);

    const siTitle = el("div", "section-title", "五险一金（知道每月个人交多少就填，不知道留空自动算）");
    body.appendChild(siTitle);
    siInput = el("input", "input");
    siInput.type = "text";
    siInput.placeholder = "留空 = 按北京标准自动计算";
    siInput.addEventListener("input", recalc);
    body.appendChild(siInput);

    body.appendChild(el("div", "section-title", "当前月份"));
    monthInput = el("input", "input");
    monthInput.type = "text";
    monthInput.value = "1";
    monthInput.placeholder = "1 ~ 12";
    monthInput.addEventListener("input", recalc);
    body.appendChild(monthInput);

    body.appendChild(el("div", "section-title", "专项附加扣除（每月合计，没有可不填）"));
    specialInput = el("input", "input");
    specialInput.type = "text";
    specialInput.placeholder = "例如：3000";
    specialInput.addEventListener("input", recalc);
    body.appendChild(specialInput);

    cardTax = ResultCard("这个月扣个税", "var(--warn)");
    cardNet = ResultCard("这个月到手", "var(--ok-bright)");
    const row1 = el("div", "cards-row");
    row1.append(cardTax.el, cardNet.el);
    body.appendChild(row1);

    cardRate = ResultCard("本月适用税率", "var(--purple)");
    cardCum = ResultCard("到本月累计交税", "var(--text-faint)");
    cardYear = ResultCard("全年合计交税", "var(--accent)");
    const row2 = el("div", "cards-row");
    row2.append(cardRate.el, cardCum.el, cardYear.el);
    body.appendChild(row2);

    formulaEl = el("div", "formula");
    body.appendChild(formulaEl);

    body.appendChild(el("div", "section-title", "每个月各扣多少（蓝色行为当前月份）"));
    yearList = el("div", "list h160");
    body.appendChild(yearList);

    const hint = el(
      "div",
      "formula",
      "按北京标准自动计算：养老 8% / 医疗 2%+3元 / 失业 0.2%，" +
        "交一金时另加公积金 12%（基数 7,270 ~ 36,348 封顶保底），" +
        "累计预扣法：年初扣得少、年中跳档后扣得多属正常现象"
    );
    body.appendChild(hint);

    // 模板条放页面最下面，不挡着输入
    App.templates.attach(body, "income_tax", { getState, setState });
    container.appendChild(body);
    recalc();
  }

  function reset(msg) {
    [cardTax, cardNet, cardRate, cardCum, cardYear].forEach((c) => c.setValue("--"));
    yearList.textContent = "";
    formulaEl.textContent = msg || "";
  }

  function recalc() {
    const income = parseNum(incomeInput.value);
    if (income === null || !incomeInput.value.trim()) {
      reset("输入月收入，马上告诉你要交多少税");
      return;
    }
    if (income < 0) {
      reset("月收入不能为负数，请检查输入");
      return;
    }

    let month = parseNum(monthInput.value);
    if (month === null) month = 1;
    if (!Number.isInteger(month) || !(month >= 1 && month <= 12)) {
      reset("当前月份应为 1 ~ 12 的整数");
      return;
    }
    const n = month;

    // 专项附加扣除：空 = 0，填了但格式不对要说出来，别默默按 0 算
    const specialText = specialInput.value.trim();
    const special = specialText ? parseNum(specialText) : 0;
    if (special === null) {
      reset("专项附加扣除格式有误，请检查输入（没有可不填）");
      return;
    }
    if (special < 0) {
      reset("专项附加扣除不能为负数，请检查输入");
      return;
    }

    // 五险一金：空 = 按北京标准自动算；填了但不是数字时同样不能悄悄改回自动值
    const siText = siInput.value.trim();
    const siManual = siText ? parseNum(siText) : null;
    if (siText && siManual === null) {
      reset("五险一金格式有误，请检查输入（不知道就留空，按北京标准自动计算）");
      return;
    }
    if (siManual !== null && siManual < 0) {
      reset("五险一金不能为负数，请检查输入（不知道就留空，按北京标准自动计算）");
      return;
    }
    let si;
    if (siManual !== null) {
      si = siManual; // 用户自己填的数优先使用
    } else {
      si = beijingSi(income, gjjSeg.index() === 0); // 没填按北京标准算
    }
    const monthNetBase = income - THRESHOLD - si - special; // 每月新增应纳税所得额

    // 逐月累计预扣：每月扣款 = 累计税额之差
    const plan = [];
    let prev = 0;
    for (let m = 1; m <= 12; m++) {
      const [cumTax, rate] = taxByTiers(m * monthNetBase);
      const due = Math.max(cumTax - prev, 0);
      plan.push([m, rate, due, income - si - due]);
      prev = cumTax;
    }

    const [, curRate, current, net] = plan[n - 1];
    let cumPaid = 0;
    for (let i = 0; i < n; i++) cumPaid += plan[i][2];
    const yearTotal = plan.reduce((s, p) => s + p[2], 0);

    cardTax.setValue(fmt(current) + " 元");
    cardNet.setValue(fmt(net) + " 元");
    cardRate.setValue(fmtG(curRate * 100) + "%");
    cardCum.setValue(fmt(cumPaid) + " 元");
    cardYear.setValue(fmt(yearTotal) + " 元");
    const siName = gjjSeg.index() === 0 || siManual !== null ? "五险一金" : "三险";
    formulaEl.textContent =
      `第 ${n} 个月：${siName} ${fmt(si)}/月；适用税率 ${fmtG(curRate * 100)}%；` +
      `到手 = ${fmt(income)} − ${fmt(si)} − 个税 ${fmt(current)}`;

    yearList.textContent = "";
    plan.forEach(([m, , due, take], i) => {
      const item = el("div", "list-item", `${String(m).padStart(2, " ")} 月   扣个税 ${fmt(due)}   到手 ${fmt(take)}`);
      if (i === n - 1) item.classList.add("active");
      yearList.appendChild(item);
    });
    if (n !== lastListMonth) {
      lastListMonth = n;
      const active = yearList.children[n - 1];
      if (active) active.scrollIntoView({ block: "nearest" });
    }
  }

  // 这里只存交一金开关；输入金额走草稿自动保存
  function getState() {
    return { gjj: gjjSeg.index() };
  }

  function setState(s) {
    const gjj = parseInt(s.gjj, 10);
    if (gjj === 0 || gjj === 1) gjjSeg.setIndex(gjj, true);
  }

  function getDraftState() {
    return {
      gjj: gjjSeg.index(),
      income: incomeInput.value,
      month: monthInput.value,
      special: specialInput.value,
      si: siInput.value,
    };
  }

  function setDraftState(s) {
    if (!s || typeof s !== "object") return;
    incomeInput.value = typeof s.income === "string" ? s.income : "";
    monthInput.value = typeof s.month === "string" && s.month ? s.month : "1";
    specialInput.value = typeof s.special === "string" ? s.special : "";
    siInput.value = typeof s.si === "string" ? s.si : "";
    const gjj = parseInt(s.gjj, 10);
    if (gjj === 0 || gjj === 1) gjjSeg.setIndex(gjj, true);
    else recalc();
  }

  return { build, getState, setState, getDraftState, setDraftState };
})();
