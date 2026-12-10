/* 注入到 index.html 末尾的回归测试脚本（内联进 script 标签，注释里不能出现 script 结束标签字样） */
(function () {
  var out = [];
  function P(n, ok, extra) {
    out.push((ok ? "PASS" : "FAIL") + " | " + n + (extra !== undefined && extra !== null ? "  [" + extra + "]" : ""));
  }
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  function waitFor(fn, ms) {
    var t0 = Date.now();
    return new Promise(function (res) {
      (function loop() {
        var ok = false;
        try { ok = fn(); } catch (e) { ok = false; }
        if (ok) return res(true);
        if (Date.now() - t0 > ms) return res(false);
        setTimeout(loop, 50);
      })();
    });
  }
  function visiblePage() {
    var all = [].slice.call(document.querySelectorAll("#stack > .page-scroll"));
    return all.filter(function (e) { return !e.classList.contains("hidden"); })[0] || null;
  }
  function clickNav(label) {
    var btns = [].slice.call(document.querySelectorAll("#nav .nav-btn"));
    for (var i = 0; i < btns.length; i++) if (btns[i].textContent === label) { btns[i].click(); return true; }
    return false;
  }
  function cardValue(scope, title) {
    var cards = [].slice.call(scope.querySelectorAll(".card"));
    for (var i = 0; i < cards.length; i++) {
      var t = cards[i].querySelector(".card-title");
      if (t && t.textContent === title) return cards[i].querySelector(".card-value").textContent;
    }
    return null;
  }
  function byPlaceholder(scope, kw, tag) {
    var list = [].slice.call(scope.querySelectorAll(tag || "input"));
    return list.filter(function (e) { return (e.placeholder || "").indexOf(kw) >= 0; })[0] || null;
  }
  function setVal(el, v) {
    el.value = v;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }

  var ALL = ["税务计算", "保安公司", "成本测算", "个税计算", "得分计算", "扩展计算", "自定义计算"];
  var ALL_KEYS = { "税务计算": "tax", "保安公司": "security", "成本测算": "cost", "个税计算": "income_tax", "得分计算": "score", "扩展计算": "sheet", "自定义计算": "general" };
  var MARKER = {
    "税务计算": "纳税人类型", "保安公司": "差额纳税", "成本测算": "项目参数",
    "个税计算": "月收入（税前）", "得分计算": "各家报价",
    "扩展计算": "一键填入示例表格", "自定义计算": "输入数字（支持逗号"
  };

  (async function () {
    try {
      var booted = await waitFor(function () { return document.querySelectorAll("#nav .nav-btn").length > 0; }, 5000);
      P("页面完成启动（导航已渲染）", booted);
      await sleep(150);

      var SEEDED = window.__SEEDED__ === true;
      var expected = SEEDED
        ? ["税务计算", "保安公司", "成本测算", "个税计算", "扩展计算", "自定义计算"]
        : ALL.slice();
      var expectedKeys = SEEDED
        ? [["tax", true], ["security", true], ["cost", true], ["income_tax", true], ["score", false], ["sheet", true], ["general", true]]
        : ALL.map(function (n) { return [ALL_KEYS[n], true]; });

      var nav = [].slice.call(document.querySelectorAll("#nav .nav-btn")).map(function (b) { return b.textContent; });
      P("导航名称与顺序", JSON.stringify(nav) === JSON.stringify(expected), nav.join(" / "));
      P("最后一位是「自定义计算」", nav[nav.length - 1] === "自定义计算", nav[nav.length - 1]);

      // 老设置：确认改名/换位没弄坏 key 对应的存档恢复
      if (SEEDED) {
        clickNav("扩展计算"); await sleep(60);
        var sh = visiblePage();
        var sizeEl = sh && sh.querySelector(".sheet-size");
        P("老设置恢复：表格尺寸 3 行 × 2 列", !!sizeEl && sizeEl.textContent === "3 行 × 2 列", sizeEl ? sizeEl.textContent : "无");
        P("老设置恢复：表格对齐 left", !!(sh && sh.querySelector(".sheet-grid.ta-left")));
        clickNav("税务计算"); await sleep(60);
        var rateInp = visiblePage() && byPlaceholder(visiblePage(), "输入税率");
        P("老设置恢复：税务税率 9", !!rateInp && rateInp.value === "9", rateInp ? rateInp.value : "无");
      }

      // 侧栏模块拖到窗口外 → 请求打开独立窗口
      var firstNav = document.querySelector("#nav .nav-btn");
      var origOpenModule = App.storage.openModuleWindow;
      var openedKey = null;
      App.storage.openModuleWindow = function (k) {
        openedKey = k;
        return Promise.resolve(true);
      };
      firstNav.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
      document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 40, clientY: 10 }));
      document.documentElement.dispatchEvent(new MouseEvent("mouseleave", { bubbles: false }));
      await sleep(80);
      P("侧栏模块拖出会请求独立窗口", openedKey === ALL_KEYS[firstNav.textContent], openedKey || "未请求");
      var dblKey = null;
      App.storage.openModuleWindow = function (k) {
        dblKey = k;
        return Promise.resolve(true);
      };
      firstNav.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      await sleep(60);
      P("双击模块也会请求独立窗口", dblKey === ALL_KEYS[firstNav.textContent], dblKey || "未请求");
      App.storage.openModuleWindow = origOpenModule;
      await sleep(300);

      // 逐项点击：可见页面必须唯一且是对应页
      var labels = nav;
      for (var i = 0; i < labels.length; i++) {
        clickNav(labels[i]);
        await sleep(40);
        var vis = [].slice.call(document.querySelectorAll("#stack > .page-scroll")).filter(function (e) { return !e.classList.contains("hidden"); });
        var txt = vis.length === 1 ? vis[0].textContent : "";
        P("点击「" + labels[i] + "」只显示该页且内容正确", vis.length === 1 && txt.indexOf(MARKER[labels[i]]) >= 0, "可见页数=" + vis.length);
      }

      var draftApis = [["tax", "税务计算"], ["security", "保安公司"], ["cost", "成本测算"], ["incomeTax", "个税计算"], ["score", "得分计算"], ["sheet", "扩展计算"], ["general", "自定义计算"]];
      var missDraft = draftApis.filter(function (pair) { var p = App.Pages[pair[0]]; return !p || typeof p.getDraftState !== "function" || typeof p.setDraftState !== "function"; }).map(function (pair) { return pair[1]; });
      P("主窗口/独立窗口同步接口齐全", missDraft.length === 0, missDraft.join(" / ") || "7 个模块");

      // 税务页：快照能完整回放金额、税率和方向
      clickNav("税务计算"); await sleep(60);
      var txp = visiblePage();
      var txAmount = byPlaceholder(txp, "输入金额");
      if (txAmount) {
        setVal(txAmount, "1234.50"); await sleep(60);
        var txDraft = App.Pages.tax.getDraftState();
        setVal(txAmount, "999"); await sleep(60);
        App.Pages.tax.setDraftState(txDraft); await sleep(60);
        P("税务页：同步快照可回放", txAmount.value === "1234.50" && txDraft.amount === "1234.50", txAmount.value);
        setVal(txAmount, ""); await sleep(30);
      }

      /* ---------- 自定义计算页（原「一般计算」） ---------- */
      clickNav("自定义计算"); await sleep(60);
      var gp = visiblePage();
      var ta = gp.querySelector("textarea");
      P("自定义计算页有批量输入框", !!ta);
      if (ta) {
        setVal(ta, "10, 20, 30"); await sleep(60);
        P("10, 20, 30 → 计算结果 60", cardValue(gp, "计算结果") === "60", cardValue(gp, "计算结果"));
        setVal(ta, "1 + 2 × 3"); await sleep(60);
        P("1 + 2 × 3 → 7", cardValue(gp, "计算结果") === "7", cardValue(gp, "计算结果"));
        setVal(ta, "158400×13%"); await sleep(60);
        P("158400×13% → 20592", cardValue(gp, "计算结果") === "20592", cardValue(gp, "计算结果"));
        setVal(ta, "10, 20"); await sleep(60);
        P("自定义计算：先算出 2 个数的统计", cardValue(gp, "数字个数") === "2", cardValue(gp, "数字个数"));
        setVal(ta, "10 +"); await sleep(60);
        P("自定义计算：算式不完整时统计卡同步清空",
          cardValue(gp, "数字个数") === "--" && cardValue(gp, "计算结果") === "算式不完整，请检查运算符",
          cardValue(gp, "数字个数") + " / " + cardValue(gp, "计算结果"));
        setVal(ta, "10*-3"); await sleep(60);
        P("自定义计算：负数参与运算（10*-3 = -30）",
          cardValue(gp, "计算结果") === "-30",
          cardValue(gp, "计算结果"));
        setVal(ta, "3--2"); await sleep(60);
        P("自定义计算：连续减号按负数算（3--2 = 5）",
          cardValue(gp, "计算结果") === "5",
          cardValue(gp, "计算结果"));
        setVal(ta, "(1+2)×3"); await sleep(60);
        P("自定义计算：括号参与运算（(1+2)×3 = 9，不再静默算成 7）",
          cardValue(gp, "计算结果") === "9",
          cardValue(gp, "计算结果"));
        setVal(ta, "（158400×13%）+ 1"); await sleep(60);
        P("自定义计算：全角括号也能算（20593）",
          cardValue(gp, "计算结果") === "20593",
          cardValue(gp, "计算结果"));
        setVal(ta, "10, (20+30)"); await sleep(60);
        P("自定义计算：分隔符后接括号按相加（60）",
          cardValue(gp, "计算结果") === "60",
          cardValue(gp, "计算结果"));
        setVal(ta, "2^3"); await sleep(60);
        P("自定义计算：乘方 2^3 = 8", cardValue(gp, "计算结果") === "8", cardValue(gp, "计算结果"));
        setVal(ta, "2*3^2"); await sleep(60);
        P("自定义计算：乘方优先级高于乘法（18）", cardValue(gp, "计算结果") === "18", cardValue(gp, "计算结果"));
        setVal(ta, "-2^2"); await sleep(60);
        P("自定义计算：负号先结合（-2^2 = 4，与 Excel 一致）",
          cardValue(gp, "计算结果") === "4", cardValue(gp, "计算结果"));
        setVal(ta, ""); await sleep(30);
      }

      /* ---------- 其它页面数值回归 ---------- */
      clickNav("税务计算"); await sleep(60);
      var tx = visiblePage();
      setVal(byPlaceholder(tx, "输入税率"), "13");
      setVal(byPlaceholder(tx, "请输入金额"), "11300");
      await sleep(60);
      P("税务：11300 含税 / 13% → 不含税 10,000.00", cardValue(tx, "不含税金额") === "10,000.00 元", cardValue(tx, "不含税金额"));
      P("税务：税额 1,300.00", cardValue(tx, "税额") === "1,300.00 元", cardValue(tx, "税额"));
      var taxRate = byPlaceholder(tx, "输入税率");
      setVal(taxRate, "abc"); await sleep(60);
      P("税务：税率非法时不出数并提示",
        cardValue(tx, "不含税金额") === "--" && tx.textContent.indexOf("税率格式有误") >= 0,
        cardValue(tx, "不含税金额"));
      setVal(taxRate, "13"); await sleep(60);
      P("税务：税率改回后恢复计算", cardValue(tx, "不含税金额") === "10,000.00 元", cardValue(tx, "不含税金额"));

      clickNav("保安公司"); await sleep(60);
      var se = visiblePage();
      setVal(byPlaceholder(se, "含税价"), "11300");
      var params = [].slice.call(se.querySelectorAll(".param .input"));
      if (params.length >= 3) { setVal(params[0], "100"); setVal(params[1], "100"); setVal(params[2], "10"); }
      await sleep(60);
      P("保安：差额纳税 11300 → 税额 1130 元", cardValue(se, "税额") === "1130 元", cardValue(se, "税额"));
      P("保安：不含税金额 10170 元", cardValue(se, "不含税金额") === "10170 元", cardValue(se, "不含税金额"));
      var decInp = byPlaceholder(se, "位数");
      setVal(decInp, "200"); await sleep(60);
      P("保安：小数位超限钳制到 10（不抛 RangeError）",
        decInp.value === "10" && cardValue(se, "税额") !== "--",
        decInp.value + " / " + cardValue(se, "税额"));
      var allPill = [].slice.call(se.querySelectorAll(".decimal-row .pill")).filter(function (b) { return b.textContent === "全部"; })[0];
      if (allPill) allPill.click();
      await sleep(60);
      P("保安：切回「全部」显示", cardValue(se, "税额") === "1130 元", cardValue(se, "税额"));

      /* ---------- 成本测算页 ---------- */
      clickNav("成本测算"); await sleep(100);
      var co = visiblePage();
      var chipVal = function (k) {
        var e = co.querySelector('[data-key="' + k + '"] b');
        return e ? e.textContent : "无";
      };
      var qcell = function (k, c) {
        var tr = co.querySelector('.cost-q-row[data-key="' + k + '"]');
        var td = tr && tr.querySelector('td[data-col="' + c + '"]');
        return td ? td.textContent : "无";
      };
      var tabBtns = [].slice.call(co.querySelectorAll(".cost-tabs-row .seg-btn"));
      P("成本测算有成本/报价两个页签",
        tabBtns.length === 2 && tabBtns[0].textContent === "成本" && tabBtns[1].textContent === "报价",
        tabBtns.map(function (b) { return b.textContent; }).join(" / "));
      var nextBtn = co.querySelector(".cost-next");
      P("成本页有「下一步：报价」", !!nextBtn);
      if (nextBtn) nextBtn.click();
      await sleep(80);
      P("切到报价页签只显示报价",
        !!co.querySelector(".cost-pane-cost.hidden") && !!co.querySelector(".cost-pane-quote:not(.hidden)"));
      var backBtn = co.querySelector(".cost-back");
      P("报价页有「返回成本」", !!backBtn);
      if (backBtn) backBtn.click();
      await sleep(80);
      P("返回成本页签", !co.querySelector(".cost-pane-cost.hidden") && !!co.querySelector(".cost-pane-quote.hidden"));
      var tplTools = [].slice.call(co.querySelectorAll(".tpl-tools .tpl-tool")).map(function (b) { return b.textContent; });
      P("成本页模板条只导出模板",
        tplTools.indexOf("导出模板") >= 0 && tplTools.indexOf("导入模板") >= 0 && tplTools.indexOf("导出") < 0,
        tplTools.join(" / "));
      P("成本页说明计税口径", co.textContent.indexOf("差额纳税 / 一般计税共用口径") >= 0);
      var taxDiff = co.querySelector('[data-tax="diff"]');
      var taxGeneral = co.querySelector('[data-tax="general"]');
      P("成本页差额净收益（本表报价）179,343.36", !!taxDiff && taxDiff.textContent === "179,343.36 元", taxDiff ? taxDiff.textContent : "无");
      P("成本页一般净收益（本表报价）-5,917.37", !!taxGeneral && taxGeneral.textContent === "-5,917.37 元", taxGeneral ? taxGeneral.textContent : "无");
      P("成本页有成本/报价公式入口", co.textContent.indexOf("成本计算公式") >= 0 && co.textContent.indexOf("报价计算公式") >= 0);
      var costFormulaBtn = co.querySelector(".cost-pane-cost .cost-formula-wrap .sheet-btn");
      P("成本公式可展开", !!costFormulaBtn);
      if (costFormulaBtn) {
        costFormulaBtn.click();
        await sleep(50);
        var formulaPanel = co.querySelector(".cost-pane-cost .cost-formulas");
        P("成本公式显示人均月合计", !!formulaPanel && !formulaPanel.classList.contains("hidden") && formulaPanel.textContent.indexOf("人均月合计") >= 0);
      }
      P("成本测算：默认计划人数 56", chipVal("autoPeople") === "56", chipVal("autoPeople"));
      P("成本测算：人均月限价 5,264.00", chipVal("autoPerPerson") === "5,264.00", chipVal("autoPerPerson"));
      P("成本测算：成本合计 3,309,120.00", cardValue(co, "成本合计（不含利润）") === "3,309,120.00 元", cardValue(co, "成本合计（不含利润）"));
      P("成本测算：最低保本报价 3,330,232.42", qcell("quote", 3) === "3,330,232.42", qcell("quote", 3));
      P("成本测算：限价口径差额净收益 205,862.17", qcell("diffProfit", 1) === "205,862.17", qcell("diffProfit", 1));
      P("成本测算：测算口径差额净收益 179,343.36", qcell("diffProfit", 2) === "179,343.36", qcell("diffProfit", 2));
      P("成本测算：一般计税进项税 13,436.63", qcell("generalInput", 1) === "13,436.63", qcell("generalInput", 1));
      P("成本测算：一般计税保本报价 3,517,037.90", cardValue(co, "一般计税保本报价") === "3,517,037.90 元", cardValue(co, "一般计税保本报价"));
      P("成本测算：测算报价净利率 5.14%", cardValue(co, "测算报价净利率（差额纳税）") === "5.14%", cardValue(co, "测算报价净利率（差额纳税）"));

      /* 1.5.6：管理费 / 利润改成表里最前面两列的普通金额项，顶部不再有费率框 */
      var cellInput = function (r, key) {
        var tr = co.querySelectorAll(".cost-row")[r];
        return tr ? tr.querySelector('.cost-cell-input[data-key="' + key + '"]') : null;
      };
      var cellVal = function (r, key) {
        var inp = cellInput(r, key);
        return inp ? inp.value : "无";
      };
      var headLabels = function () {
        return [].slice.call(co.querySelectorAll(".cost-th-item .cost-head-input"))
          .map(function (i) { return i.value; });
      };
      P("成本测算：参数区没有管理费率 / 利润率输入框",
        !co.querySelector('.cost-param-input[data-key="mgmtRate"]') &&
        !co.querySelector('.cost-param-input[data-key="profitRate"]'),
        co.querySelectorAll(".cost-param-input").length + " 个参数框");
      P("成本测算：「取费」里显示反算的管理费率 / 利润率",
        /^管理费约 [0-9.]+% · 利润约 [0-9.]+%$/.test(chipVal("autoFee")), chipVal("autoFee"));

      // 「取费」点开就是填费率的地方（参数区不放这两个框）
      var feeChip = co.querySelector('.cost-chip[data-key="autoFee"]');
      var feePop = co.querySelector(".cost-fee-pop");
      P("取费：弹层默认收起、chip 可点",
        !!feeChip && !!feePop && feePop.classList.contains("hidden") &&
        feeChip.classList.contains("is-clickable"),
        feePop ? feePop.className : "无");
      if (feeChip && feePop) {
        feeChip.click();
        await sleep(80);
        var feeMgmtIn = feePop.querySelector('.cost-fee-input[data-key="mgmtRate"]');
        var feeProfitIn = feePop.querySelector('.cost-fee-input[data-key="profitRate"]');
        P("取费弹层：两个费率输入框，默认留空",
          !feePop.classList.contains("hidden") && !!feeMgmtIn && !!feeProfitIn &&
          feeMgmtIn.value === "" && feeProfitIn.value === "",
          (feeMgmtIn ? "[" + feeMgmtIn.value + "]" : "无") + " / " +
          (feeProfitIn ? "[" + feeProfitIn.value + "]" : "无"));
        setVal(feeMgmtIn, "8");
        setVal(feeProfitIn, "5");
        await sleep(160);
        P("填费率：管理费 = 6310 × 8% = 504.80", cellVal(0, "mgmt") === "504.80", cellVal(0, "mgmt"));
        P("填费率：利润 =（6310+504.80）× 5% = 340.74", cellVal(0, "profit") === "340.74", cellVal(0, "profit"));
        P("填费率：chip 写成「管理费 8% · 利润 5%」",
          chipVal("autoFee") === "管理费 8% · 利润 5%", chipVal("autoFee"));
        P("填费率：管理费 / 利润两列转只读",
          !!cellInput(0, "mgmt") && cellInput(0, "mgmt").readOnly &&
          !!cellInput(0, "profit") && cellInput(0, "profit").readOnly,
          (cellInput(0, "mgmt") || {}).readOnly + " / " + (cellInput(0, "profit") || {}).readOnly);
        var feeClear = feePop.querySelector(".cost-fee-clear");
        if (feeClear) feeClear.click();
        await sleep(160);
        P("清空两项：恢复手填 200 / 300，chip 回到反算值",
          cellVal(0, "mgmt") === "200" && cellVal(0, "profit") === "300" &&
          /^管理费约 /.test(chipVal("autoFee")),
          cellVal(0, "mgmt") + " / " + cellVal(0, "profit") + " / " + chipVal("autoFee"));
        document.body.click();
        await sleep(60);
        P("取费弹层：点别处收起", feePop.classList.contains("hidden"));
      }
      P("成本测算：成本项前两列就是管理费 / 利润",
        headLabels().slice(0, 3).join("/") === "管理费/利润/基本工资",
        headLabels().join("/"));
      // 表格用法收进标题旁的问号：页面上不再常显那一大段
      var helpBtn = co.querySelector(".cost-sec-head .cost-help-btn");
      var helpPop = co.querySelector(".cost-sec-head .cost-help-pop");
      P("成本测算：标题旁有问号说明，默认收起",
        !!helpBtn && helpBtn.textContent === "?" && !!helpPop && helpPop.classList.contains("hidden"),
        helpBtn ? helpBtn.textContent + " / " + (helpPop ? helpPop.className : "无") : "无");
      P("成本测算：页面上不再常显表格用法那段长说明",
        co.textContent.indexOf("输入框可改，其余自动计算") < 0);
      if (helpBtn) {
        helpBtn.click();
        await sleep(80);
        P("问号说明：点一下弹出来，里面写着快捷键 / 复制粘贴 / 算式",
          !helpPop.classList.contains("hidden") &&
          helpPop.textContent.indexOf("Ctrl+C") >= 0 &&
          helpPop.textContent.indexOf("算式") >= 0,
          helpPop.textContent.slice(0, 30));
        document.body.click();
        await sleep(60);
        P("问号说明：点别处就收起", helpPop.classList.contains("hidden"));
      }

      // 拖动左边的小把手换列序（用户：「不能移动顺序吗」）
      var headOf = function (key) {
        return co.querySelector('.cost-th-item .cost-head-input[data-item="' + key + '"]');
      };
      var thOf = function (key) {
        var i = headOf(key);
        return i ? i.closest("th") : null;
      };
      var gripOf = function (key) {
        var th = thOf(key);
        return th ? th.querySelector(".cost-th-grip") : null;
      };
      // 按住把手 → 移到目标列左半段 → 松手
      var dragCol = function (fromKey, toKey) {
        var g = gripOf(fromKey);
        var t = thOf(toKey);
        if (!g || !t) return false;
        g.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 0, clientY: 0 }));
        var r = t.getBoundingClientRect();
        var x = r.left + 2; // 落在左半段 → 插到这一列前面
        var y = r.top + r.height / 2;
        document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: x, clientY: y }));
        document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: x, clientY: y }));
        return true;
      };
      var orderKeep = App.Pages.cost.getDraftState();
      P("成本测算：每个成本项表头都有拖拽把手", !!gripOf("insurance"), gripOf("insurance") ? "有" : "无");
      var dragged = dragCol("insurance", "salary");
      await sleep(150);
      P("拖拽：把「保险」拖到「基本工资」前面，列序跟着变",
        dragged && headLabels().slice(0, 4).join("/") === "管理费/利润/保险/基本工资",
        headLabels().join("/"));
      P("拖拽：列序进了草稿（costItems 顺序变了）",
        App.Pages.cost.getDraftState().costItems.slice(0, 4).map(function (i) { return i.key; }).join(",") ===
          "mgmt,profit,insurance,salary",
        App.Pages.cost.getDraftState().costItems.map(function (i) { return i.key; }).join(","));
      App.Pages.cost.setDraftState(orderKeep);
      await sleep(200);
      P("恢复草稿：列序回到 管理费/利润/基本工资/保险",
        headLabels().slice(0, 4).join("/") === "管理费/利润/基本工资/保险", headLabels().join("/"));

      P("成本测算：管理费 / 利润仍按手填金额参与合计",
        cellVal(0, "mgmt") === "200" && cellVal(0, "profit") === "300" &&
        cardValue(co, "成本合计（不含利润）") === "3,309,120.00 元",
        cellVal(0, "mgmt") + " / " + cellVal(0, "profit") + " / " + cardValue(co, "成本合计（不含利润）"));

      // 填 0 和留空等价：成本和利润都清零后，成本合计 = 原值 − (200+300)×56×12
      var stateBeforeFee = App.Pages.cost.getDraftState();
      var mgmtInput = cellInput(0, "mgmt");
      var profitInput = cellInput(0, "profit");
      setVal(mgmtInput, "0");
      setVal(profitInput, "0");
      await sleep(150);
      var rowPerPerson = function (r) {
        var tr = co.querySelectorAll(".cost-row")[r];
        var cell = tr && tr.querySelector(".cost-td-calc .cost-num");
        return cell ? cell.textContent : "无";
      };
      P("成本测算：管理费 / 利润填 0 直接生效（不报错、不留只读）",
        rowPerPerson(0) === "6,310.00" &&
        !(mgmtInput && mgmtInput.readOnly) && !(profitInput && profitInput.readOnly),
        rowPerPerson(0));

      // 老草稿（管理费 / 利润在中后段、没有 itemOrder）：套用时挪到最前面，值不变
      var oldOrderState = App.Pages.cost.getDraftState();
      oldOrderState.itemOrder = 1;
      oldOrderState.costItems = [
        { key: "salary", label: "基本工资" },
        { key: "mgmt", label: "管理费" },
        { key: "profit", label: "利润" },
      ];
      App.Pages.cost.setDraftState(oldOrderState);
      await sleep(200);
      P("老草稿：管理费 / 利润自动挪到最前面",
        headLabels().join("/") === "管理费/利润/基本工资", headLabels().join("/"));
      // 恢复默认状态，后面的税负 / 报价断言还要用
      App.Pages.cost.setDraftState(stateBeforeFee);
      await sleep(200);
      P("恢复默认状态：列序仍是管理费 / 利润在前、合计回默认",
        headLabels().slice(0, 2).join("/") === "管理费/利润" &&
        cardValue(co, "成本合计（不含利润）") === "3,309,120.00 元",
        cardValue(co, "成本合计（不含利润）"));
      var methodBtns = [].slice.call(co.querySelectorAll(".cost-param-method .seg-btn"));
      P("成本测算：有计税方式切换（差额纳税 / 一般计税）",
        methodBtns.length === 2 && methodBtns[0].textContent === "差额纳税" && methodBtns[1].textContent === "一般计税",
        methodBtns.map(function (b) { return b.textContent; }).join(" / "));
      P("成本测算：默认按差额纳税",
        !!methodBtns[0] && methodBtns[0].classList.contains("active") &&
        co.querySelector(".cost-tax-title").textContent.indexOf("当前：差额纳税") >= 0);
      var taxDiffEl = co.querySelector('[data-tax="diff"]').closest(".cost-tax-value");
      var taxGenEl = co.querySelector('[data-tax="general"]').closest(".cost-tax-value");
      P("默认差额口径：一般计税净收益收起，不并列显示",
        !!taxDiffEl && !taxDiffEl.classList.contains("hidden") && !!taxGenEl && taxGenEl.classList.contains("hidden"),
        taxDiffEl ? taxDiffEl.className + " / " + taxGenEl.className : "无");
      P("默认差额口径：报价表隐藏一般计税明细",
        (function () {
          var g = co.querySelector('.cost-q-row[data-key="generalProfit"]');
          var d = co.querySelector('.cost-q-row[data-key="diffProfit"]');
          return !!g && !!d && g.classList.contains("hidden") && !d.classList.contains("hidden");
        })());
      if (methodBtns[1]) {
        methodBtns[1].click();
        await sleep(100);
        P("切换一般计税：第③档保本价",
          qcell("quote", 3) === "3,517,037.90", qcell("quote", 3));
        P("切换一般计税：可让利空间随之切换",
          cardValue(co, "限价 − 保本（可让利空间）") === "20,370.10 元",
          cardValue(co, "限价 − 保本（可让利空间）"));
        P("切换一般计税：计税口径标题",
          co.querySelector(".cost-tax-title").textContent.indexOf("当前：一般计税") >= 0,
          co.querySelector(".cost-tax-title").textContent);
        P("切换一般计税：只显示一般净收益、差额项收起",
          !taxGenEl.classList.contains("hidden") && taxDiffEl.classList.contains("hidden"),
          taxGenEl.className + " / " + taxDiffEl.className);
        P("切换一般计税：测算报价净利率",
          cardValue(co, "测算报价净利率（一般计税）") === "-0.18%",
          cardValue(co, "测算报价净利率（一般计税）"));
        P("切换一般计税：报价表只留一般计税明细",
          (function () {
            var g = co.querySelector('.cost-q-row[data-key="generalProfit"]');
            var d = co.querySelector('.cost-q-row[data-key="diffProfit"]');
            return !!g && !!d && !g.classList.contains("hidden") && d.classList.contains("hidden");
          })());
        P("切换一般计税：价税分离改按全额销项拆分（税额 198,720.00）",
          (function () {
            var cells = co.querySelectorAll(".cost-split-total .cost-split-cell");
            var c = cells[2];
            if (!c) return false;
            var vals = [].slice.call(c.querySelectorAll(".cost-split-val"));
            return vals.length === 3 && vals[2].textContent === "198,720.00";
          })());
        P("两种计税净收益差始终隐藏",
          (function () {
            var n = co.querySelector('.cost-q-row[data-key="netDiff"]');
            return !!n && n.classList.contains("hidden");
          })());
        await sleep(550);
        var savedTax = null;
        try { savedTax = JSON.parse(localStorage.getItem("smartcalc.settings")); } catch (e) { savedTax = null; }
        P("切换一般计税：随设置保存",
          !!savedTax && !!savedTax.cost && savedTax.cost.taxMethod === "general",
          savedTax && savedTax.cost ? savedTax.cost.taxMethod : "无");
        P("切换一般计税：模板状态含计税方式",
          App.Pages.cost.getTemplateState().taxMethod === "general",
          App.Pages.cost.getTemplateState().taxMethod);
        methodBtns[0].click();
        await sleep(100);
        P("切回差额纳税：第③档保本价恢复",
          qcell("quote", 3) === "3,330,232.42", qcell("quote", 3));
      }
      var exportBtn = [].slice.call(co.querySelectorAll(".cost-tabs-row .sheet-btn")).filter(function (b) {
        return b.textContent === "导出测算表";
      })[0];
      P("成本测算：有导出测算表按钮", !!exportBtn);
      var maxInput = co.querySelector('[data-key="maxPrice"]');
      if (maxInput) setVal(maxInput, "3600000");
      await sleep(60);
      P("成本测算：改最高限价后联动", qcell("quote", 1) === "3,600,000.00", qcell("quote", 1));
      if (maxInput) setVal(maxInput, "3537408");
      await sleep(60);
      var costDraft = App.Pages.cost.getDraftState();
      P("成本测算：同步快照包含岗位和成本项",
        costDraft.positions.length === 5 && costDraft.costItems.length === 8 && costDraft.taxMethod === "diff",
        costDraft.positions.length + " 行 / " + costDraft.costItems.length + " 项");
      if (maxInput) setVal(maxInput, "3500000");
      await sleep(60);
      App.Pages.cost.setDraftState(costDraft);
      await sleep(80);
      P("成本测算：同步快照可回放（参数+岗位+计税方式）",
        qcell("quote", 1) === "3,537,408.00" && App.Pages.cost.getDraftState().taxMethod === "diff",
        qcell("quote", 1));
      await sleep(60);
      var addBtn = [].slice.call(co.querySelectorAll(".cost-sec-head .sheet-btn")).filter(function (b) {
        return b.textContent.indexOf("岗位") >= 0;
      })[0];
      if (addBtn) addBtn.click();
      await sleep(60);
      P("成本测算：增加岗位行", co.querySelectorAll(".cost-row").length === 6, co.querySelectorAll(".cost-row").length);
      var lastRow = [].slice.call(co.querySelectorAll(".cost-row")).pop();
      var delBtn = lastRow && lastRow.querySelector(".cost-del");
      if (delBtn) delBtn.click();
      await sleep(60);
      P("成本测算：删除空白岗位行", co.querySelectorAll(".cost-row").length === 5, co.querySelectorAll(".cost-row").length);
      var addItemBtn = [].slice.call(co.querySelectorAll(".cost-sec-head .sheet-btn")).filter(function (b) {
        return b.textContent.indexOf("成本项") >= 0;
      })[0];
      P("成本测算：有新增成本项按钮", !!addItemBtn);
      P("成本测算：默认 8 个成本项列", co.querySelectorAll(".cost-head-input").length === 8, co.querySelectorAll(".cost-head-input").length);
      if (addItemBtn) addItemBtn.click();
      await sleep(60);
      P("成本测算：增加成本项列", co.querySelectorAll(".cost-head-input").length === 9, co.querySelectorAll(".cost-head-input").length);
      var extraDel = [].slice.call(co.querySelectorAll(".cost-th-item .cost-head-del")).pop();
      if (extraDel) extraDel.click();
      await sleep(60);
      P("成本测算：删除成本项列", co.querySelectorAll(".cost-head-input").length === 8, co.querySelectorAll(".cost-head-input").length);

      /* ---------- 1.5.2：格子支持 Excel 式算式（=50*3） ---------- */
      var rowCalc = function (r) {
        var tr = co.querySelectorAll(".cost-row")[r];
        if (!tr) return [];
        return [].slice.call(tr.querySelectorAll(".cost-td-calc .cost-num")).map(function (e) { return e.textContent; });
      };
      var foldCell = function (inp) {
        inp.focus();
        inp.blur();
      };
      var otherCell = cellInput(0, "other1");
      P("算式：成本项格子可写", !!otherCell);
      if (otherCell) {
        setVal(otherCell, "=50*3");
        await sleep(90);
        P("算式：=50*3 边填边按 150 算（人均月合计 6,960.00）",
          rowCalc(0)[0] === "6,960.00", rowCalc(0)[0]);
        foldCell(otherCell);
        await sleep(90);
        P("算式：离开格子折成 150，原式留在 title",
          otherCell.value === "150" && String(otherCell.title || "").indexOf("=50*3") >= 0 &&
          otherCell.classList.contains("is-formula"),
          otherCell.value + " / " + otherCell.title);
        P("算式：折成结果后合计不变", rowCalc(0)[0] === "6,960.00", rowCalc(0)[0]);
        setVal(otherCell, "(80+20)*3");
        await sleep(90);
        P("算式：带括号 (80+20)*3 = 300", rowCalc(0)[0] === "7,110.00", rowCalc(0)[0]);
        setVal(otherCell, "（50+50）*2");
        await sleep(90);
        P("算式：全角括号也能算（200 → 7,010.00）", rowCalc(0)[0] === "7,010.00", rowCalc(0)[0]);
        setVal(otherCell, "=2^3");
        await sleep(90);
        P("算式：乘方 2^3 = 8（与 Excel 一致）", rowCalc(0)[0] === "6,818.00", rowCalc(0)[0]);
        // 折成结果时不能丢角分：12,345,678.90 这种 10 位以上有效数字要原样留着
        setVal(otherCell, "=12345678.9+0.01");
        await sleep(90);
        foldCell(otherCell);
        await sleep(90);
        P("算式：折结果保留角分（12345678.91）", otherCell.value === "12345678.91", otherCell.value);
        setVal(otherCell, "50*×");
        await sleep(90);
        P("算式：写错的算式提示可填算式、不出数",
          co.querySelector(".cost-warn").textContent.indexOf("算式") >= 0,
          co.querySelector(".cost-warn").textContent);
        setVal(otherCell, "");
        await sleep(90);
        P("算式：清空后回到人均月合计 6,810.00", rowCalc(0)[0] === "6,810.00", rowCalc(0)[0]);
      }
      var peopleCell = cellInput(0, "people");
      if (peopleCell) {
        setVal(peopleCell, "1*2");
        await sleep(90);
        P("算式：人数 1*2 按 2 人算（合计 57）", chipVal("autoPeople") === "57", chipVal("autoPeople"));
        foldCell(peopleCell);
        await sleep(90);
        P("算式：人数离开格子写回 2", peopleCell.value === "2", peopleCell.value);
        setVal(peopleCell, "1");
        await sleep(90);
      }
      var shiftCell = cellInput(0, "shift");
      if (shiftCell) {
        setVal(shiftCell, "6/2");
        await sleep(90);
        P("算式：班次 6/2 按 3 班算（折算 58）", chipVal("autoPeople") === "58", chipVal("autoPeople"));
        setVal(shiftCell, "");
        await sleep(90);
        P("算式：班次清空回到合计 56", chipVal("autoPeople") === "56", chipVal("autoPeople"));
      }
      if (maxInput) {
        setVal(maxInput, "3500000+37408");
        await sleep(90);
        P("算式：最高限价 3500000+37408 按 3,537,408 算",
          qcell("quote", 1) === "3,537,408.00", qcell("quote", 1));
        foldCell(maxInput);
        await sleep(90);
        P("算式：参数框离开后折成 3537408",
          String(maxInput.value).replace(/,/g, "") === "3537408", maxInput.value);
      }

      /* ---------- 1.5.2：选中/单击进来的格子按 Backspace 能清空 ---------- */
      var bsCell = cellInput(0, "salary");
      if (bsCell) {
        var salaryBefore = bsCell.value;
        bsCell.focus();
        await sleep(70);
        P("清空：单击进格子内容自动全选（Excel 习惯）",
          bsCell.selectionStart === 0 && bsCell.selectionEnd === bsCell.value.length,
          bsCell.selectionStart + "~" + bsCell.selectionEnd + " / 长 " + bsCell.value.length);
        bsCell.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true }));
        await sleep(100);
        P("清空：全选后按 Backspace 清空整格（不是只删一个字符）",
          bsCell.value === "" && String(App.Pages.cost.getDraftState().positions[0].salary) === "",
          bsCell.value + " / 草稿 " + App.Pages.cost.getDraftState().positions[0].salary);
        bsCell.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
        await sleep(60);
        P("清空：Delete 同样可用", bsCell.value === "", bsCell.value);
        setVal(bsCell, salaryBefore);
        await sleep(90);
        P("清空：填回原值后恢复", bsCell.value === salaryBefore, bsCell.value);
      }

      /* ---------- 1.3.6：限价对比 / 价税分离 ---------- */
      var gapNum = function (cls) {
        var e = co.querySelector(".cost-gap-item." + cls + " .cost-gap-num");
        return e ? e.textContent : "无";
      };
      P("成本测算：限价对比 = 限价 − 年合计",
        gapNum("is-result") === "26,688.00" && gapNum("is-pct") !== "--",
        gapNum("is-result") + " / 占 " + gapNum("is-pct"));
      var splitTotalCells = co.querySelectorAll(".cost-split-total .cost-split-cell");
      var splitCellText = function (i) {
        var c = splitTotalCells[i];
        if (!c) return "无";
        return [].slice.call(c.querySelectorAll(".cost-split-val")).map(function (b) { return b.textContent; }).join("/");
      };
      P("成本测算：价税分离按差额率拆分（年 含税/不含税/增值税）",
        splitCellText(2) === "3,510,720.00/3,490,848.00/19,872.00", splitCellText(2));
      P("成本测算：价税分离按非空岗位出明细行",
        co.querySelectorAll(".cost-split-row").length === 3, co.querySelectorAll(".cost-split-row").length);
      P("成本汇总卡片区已移除（信息由价税分离/限价对比覆盖）",
        !co.querySelector(".cost-summary"));

      /* ---------- 1.4.5：表格外的基本工资参考提醒 ---------- */
      var hint = co.querySelector(".cost-salary-hint");
      var hintNum = function (cls) {
        var e = hint && hint.querySelector(".cost-salary-hint-" + cls);
        return e ? e.textContent : "无";
      };
      var hintDetail = hint ? hint.querySelector(".cost-salary-hint-detail").textContent : "无";
      P("基本工资参考：在成本表外，单元格里没有塞小字",
        !!hint && !co.querySelector(".cost-table .cost-salary-hint") &&
        co.querySelectorAll(".cost-td-item small, .cost-td-item .cost-cell-hint").length === 0,
        hint ? "表格外" : "无");
      P("基本工资参考：人均月限价 5,264.00", hintNum("limit") === "5,264.00", hintNum("limit"));
      P("基本工资参考：其他成本 810.00", hintNum("other") === "810.00", hintNum("other"));
      P("基本工资参考：基本工资上限 4,454.00", hintNum("cap") === "4,454.00", hintNum("cap"));
      P("基本工资参考：逐岗位对照当前填报值",
        hintDetail.indexOf("管理岗 现报 6,000.00 超 1,546.00") >= 0 &&
        hintDetail.indexOf("门岗、巡逻岗 现报 3,600.00 余 854.00") >= 0 &&
        hintDetail.indexOf("中控岗 现报 6,000.00 超 1,546.00") >= 0,
        hintDetail);
      P("基本工资参考：全年差额与限价对比一致（少 26,688.00）",
        hintDetail.indexOf("全年比限价少 26,688.00 元") >= 0, hintDetail);
      var maxInput2 = co.querySelector('[data-key="maxPrice"]');
      var savedMax = maxInput2 ? maxInput2.value : "";
      if (maxInput2) setVal(maxInput2, "");
      await sleep(60);
      P("基本工资参考：参数错误时提醒清空",
        hintNum("limit") === "--" && hintNum("cap") === "--",
        hintNum("limit") + " / " + hintNum("cap"));
      if (maxInput2) setVal(maxInput2, savedMax);
      await sleep(60);
      P("基本工资参考：参数恢复后自动重算", hintNum("cap") === "4,454.00", hintNum("cap"));
      if (maxInput2) setVal(maxInput2, "3600000");
      await sleep(60);
      var hintDetail2 = hint ? hint.querySelector(".cost-salary-hint-detail").textContent : "无";
      P("基本工资参考：改限价后上限跟着重算 4,547.14", hintNum("cap") === "4,547.14", hintNum("cap"));
      P("基本工资参考：人均价有尾差时全年差额仍与限价对比一致（少 89,280.00）",
        hintDetail2.indexOf("全年比限价少 89,280.00 元") >= 0, hintDetail2);
      if (maxInput2) setVal(maxInput2, savedMax);
      await sleep(60);
      P("基本工资参考：限价恢复后回到 4,454.00", hintNum("cap") === "4,454.00", hintNum("cap"));
      // 各岗位「其他成本」不同时，公式行给区间，别只写「各岗位不同 / 见下方」
      var hintOtherCell = cellInput(0, "other1");
      if (hintOtherCell) {
        setVal(hintOtherCell, "1000");
        await sleep(120);
        P("基本工资参考：岗位不同时其他成本给区间（810.00 ~ 1,810.00）",
          hintNum("other") === "810.00 ~ 1,810.00", hintNum("other"));
        P("基本工资参考：上限同样给区间（而不是「见下方」）",
          hintNum("cap").indexOf("~") > 0, hintNum("cap"));
        setVal(hintOtherCell, "");
        await sleep(120);
        P("基本工资参考：改回一致后只显示一个数", hintNum("other") === "810.00", hintNum("other"));
      }

      /* ---------- 1.3.7：让价试算 ---------- */
      var bidHead = [].slice.call(co.querySelectorAll(".cost-bid-table thead th")).map(function (e) { return e.textContent; });
      P("让价试算：表头依次是 岗位/编制/班次/折算人数/现人均月/其中利润/让价/让价后/年减少",
        bidHead.join("|") === "岗位|编制|班次|折算人数|现人均月|其中利润|让价/人·月|让价后人均月|年减少",
        bidHead.join("|"));
      var bidFirst = co.querySelector(".cost-bid-row");
      P("让价试算：行内编制 1 / 班次 1 / 折算 1",
        !!bidFirst &&
          bidFirst.querySelector(".cost-bid-posts").textContent === "1" &&
          bidFirst.querySelector(".cost-bid-shift").textContent === "1" &&
          bidFirst.querySelector(".cost-split-people").textContent === "1",
        bidFirst
          ? [bidFirst.querySelector(".cost-bid-posts").textContent,
             bidFirst.querySelector(".cost-bid-shift").textContent,
             bidFirst.querySelector(".cost-split-people").textContent].join("/")
          : "无");
      var bidInputs = [].slice.call(co.querySelectorAll(".cost-bid-input"));
      P("成本测算：让价试算按非空岗位出行（3 行）", bidInputs.length === 3, bidInputs.length);
      if (bidInputs.length) {
        setVal(bidInputs[0], "100");
        await sleep(80);
        P("让价试算：管理岗 1 人让 100 → 年减少 1,200.00",
          co.querySelector(".cost-bid-total td:last-child").textContent === "-1,200.00",
          co.querySelector(".cost-bid-total td:last-child").textContent);
        var bidCards = [].slice.call(co.querySelectorAll(".cost-bid .cost-gap-num"));
        P("让价试算：调整后总价 3,509,520.00",
          !!bidCards[1] && bidCards[1].textContent === "3,509,520.00",
          bidCards[1] ? bidCards[1].textContent : "无");
        P("让价试算：与最高限价剩余 27,888.00",
          !!bidCards[2] && bidCards[2].textContent === "27,888.00",
          bidCards[2] ? bidCards[2].textContent : "无");
        setVal(bidInputs[0], "abc");
        await sleep(80);
        P("让价试算：非法输入时汇总显示 --",
          co.querySelector(".cost-bid-total td:last-child").textContent === "--",
          co.querySelector(".cost-bid-total td:last-child").textContent);
        setVal(bidInputs[0], "");
        await sleep(80);
      }

      /* 让价快捷：整体降 % / 目标总价 → 一键分摊 */
      var quickPct = co.querySelector(".cost-bid-tool-input");
      var quickTarget = co.querySelector(".cost-bid-tool-input.wide");
      var quickApply = [].slice.call(co.querySelectorAll(".cost-bid-tools .sheet-btn")).filter(function (b) { return b.textContent === "摊到各岗位"; })[0];
      P("让价试算：有「整体降 % / 目标总价」快捷分摊", !!quickPct && !!quickTarget && !!quickApply);
      if (quickPct && quickTarget && quickApply) {
        setVal(quickPct, "2");
        await sleep(60);
        P("让价试算：降 2% 联动目标总价 3,440,505.60", quickTarget.value === "3,440,505.60", quickTarget.value);
        quickApply.click();
        await sleep(80);
        P("让价试算：一键分摊合计 -70,214.40",
          co.querySelector(".cost-bid-total td:last-child").textContent === "-70,214.40",
          co.querySelector(".cost-bid-total td:last-child").textContent);
        var quickCards = [].slice.call(co.querySelectorAll(".cost-bid .cost-gap-num"));
        P("让价试算：分摊后总价落在目标上",
          !!quickCards[1] && quickCards[1].textContent === "3,440,505.60",
          quickCards[1] ? quickCards[1].textContent : "无");
        var clearBtn = [].slice.call(co.querySelectorAll(".cost-bid-tools .sheet-btn")).filter(function (b) { return b.textContent === "清零"; })[0];
        if (clearBtn) {
          clearBtn.click();
          await sleep(60);
          P("让价试算：清零后年减少归零",
            co.querySelector(".cost-bid-total td:last-child").textContent === "0.00",
            co.querySelector(".cost-bid-total td:last-child").textContent);
        }
      }

      /* 删岗位行：让价按行存，必须跟着挪，不能串到上一行 */
      var bidIns2 = [].slice.call(co.querySelectorAll(".cost-bid-input"));
      if (bidIns2.length === 3) {
        setVal(bidIns2[0], "100");
        await sleep(50);
        setVal(bidIns2[1], "200");
        await sleep(50);
        var rowDel = co.querySelectorAll(".cost-row .cost-del")[0];
        if (rowDel) rowDel.click();
        await sleep(80);
        var okDlg = document.querySelector(".dialog-btns .btn-wide");
        if (okDlg) okDlg.click();
        await sleep(120);
        var bidAfter = [].slice.call(co.querySelectorAll(".cost-bid-input")).map(function (v) { return v.value; });
        P("删岗位行后让价跟着行挪（200 / 空）",
          bidAfter.length === 2 && bidAfter[0] === "200" && !bidAfter[1],
          JSON.stringify(bidAfter));
        P("删岗位行后让价合计 -88,800.00（门岗 37 人 × 200 × 12）",
          co.querySelector(".cost-bid-total td:last-child").textContent === "-88,800.00",
          co.querySelector(".cost-bid-total td:last-child").textContent);
      }

      /* ---------- 倒班折算：24 小时岗按「人数 × 班次」算成本 ---------- */
      var shiftIns = [].slice.call(co.querySelectorAll(".cost-cell-input.shift"));
      var headCells = function () {
        return [].slice.call(co.querySelectorAll(".cost-row .cost-td-head .cost-num")).map(function (e) { return e.textContent; });
      };
      var totalPosts = co.querySelector(".cost-total .cost-td-people .cost-num");
      var totalHead = co.querySelector(".cost-total .cost-td-head .cost-num");
      var totalCalc = [].slice.call(co.querySelectorAll(".cost-total .cost-td-calc .cost-num"));
      P("成本测算：每行都有「班次」输入，白班默认留空",
        shiftIns.length === co.querySelectorAll(".cost-row").length && shiftIns[0].value === "",
        shiftIns.length + " 个 / 首行=" + (shiftIns[0] ? shiftIns[0].value : "无"));
      P("成本测算：班次留空时折算人数 = 人数（37 / 合计 55）",
        headCells()[0] === "37" && totalHead.textContent === "55",
        headCells()[0] + " / 合计 " + totalHead.textContent);
      if (shiftIns[0]) {
        setVal(shiftIns[0], "3");
        await sleep(90);
        P("倒班：37 岗 × 3 班 → 折算 111 人", headCells()[0] === "111", headCells()[0]);
        P("倒班：岗位编制仍 55，折算人数变 129",
          totalPosts.textContent === "55" && totalHead.textContent === "129",
          totalPosts.textContent + " / " + totalHead.textContent);
        P("倒班：月合计按折算人数重算 612,090.00", totalCalc[0].textContent === "612,090.00", totalCalc[0].textContent);
        P("倒班：年合计 7,345,080.00", totalCalc[1].textContent === "7,345,080.00", totalCalc[1].textContent);
        P("倒班：计划人数跟着折算（129）", chipVal("autoPeople") === "129", chipVal("autoPeople"));
        P("倒班：chip 标出其中倒班岗（37 岗 · 111 人）",
          chipVal("autoShift") === "37 岗 · 111 人", chipVal("autoShift"));
        P("倒班：草稿快照带上班次", App.Pages.cost.getDraftState().positions[0].shift === "3",
          App.Pages.cost.getDraftState().positions[0].shift);
        P("倒班：折算人数标出 24 小时岗（行内 + 合计共 2 处）",
          co.querySelectorAll(".cost-td-head .cost-num.is-multi").length === 2,
          co.querySelectorAll(".cost-td-head .cost-num.is-multi").length);
        setVal(shiftIns[0], "abc");
        await sleep(90);
        P("倒班：班次填错时提示并停算",
          co.textContent.indexOf("班次请填") >= 0 && chipVal("autoPeople") === "--",
          chipVal("autoPeople"));
        setVal(shiftIns[0], "");
        await sleep(90);
        P("倒班：清掉班次后回到白班口径 285,750.00",
          totalCalc[0].textContent === "285,750.00" && totalHead.textContent === "55",
          totalCalc[0].textContent + " / " + totalHead.textContent);
      }

      /* ---------- 表内拖选 + 复制粘贴：横着、竖着都要能用 ---------- */
      var gridCell = function (r, c) {
        var tr = co.querySelectorAll(".cost-row")[r];
        return tr ? tr.querySelectorAll(".cost-cell-input")[c] : null;
      };
      var dragSelect = function (a, b) {
        var ra = a.getBoundingClientRect();
        var rb = b.getBoundingClientRect();
        a.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: ra.left + 4, clientY: ra.top + 4 }));
        b.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, cancelable: true, button: 0, clientX: rb.left + rb.width / 2, clientY: rb.top + rb.height / 2 }));
        document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, button: 0 }));
      };
      // 先把成本表滚进视口，否则命中测试取不到格子
      gridCell(0, 4).scrollIntoView({ block: "center" });
      await sleep(150);
      var firePaste = function (target, text) {
        var dt = new DataTransfer();
        dt.setData("text/plain", text);
        var ev = new Event("paste", { bubbles: true, cancelable: true });
        Object.defineProperty(ev, "clipboardData", { value: dt });
        target.dispatchEvent(ev);
      };

      P("复制粘贴：成本表每格都挂了行列坐标", !!gridCell(0, 4) && gridCell(0, 4).dataset.col === "4",
        gridCell(0, 4) ? gridCell(0, 4).dataset.row + "/" + gridCell(0, 4).dataset.col : "无");
      dragSelect(gridCell(0, 4), gridCell(0, 8));
      await sleep(80);
      P("复制粘贴：横着拖选 5 格会一起高亮",
        co.querySelectorAll(".cost-cell-input.is-grid-sel").length === 5,
        co.querySelectorAll(".cost-cell-input.is-grid-sel").length);
      gridCell(0, 4).dispatchEvent(new KeyboardEvent("keydown", { key: "c", ctrlKey: true, bubbles: true, cancelable: true }));
      await sleep(120);
      var copyText = co.querySelector(".cost-table").dataset.lastCopy;
      P("复制粘贴：Ctrl+C 收下选区内容（制表符分隔）",
        copyText === "300\t3600\t60\t100\t150",
        JSON.stringify(copyText));

      // 拖选后焦点其实已经离开输入框，Ctrl+C 要能在 document 上兜住
      co.querySelector(".cost-table").dataset.lastCopy = "";
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      await sleep(60);
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "c", ctrlKey: true, bubbles: true, cancelable: true }));
      await sleep(120);
      P("复制粘贴：焦点不在格子里也能 Ctrl+C",
        co.querySelector(".cost-table").dataset.lastCopy === "300\t3600\t60\t100\t150",
        JSON.stringify(co.querySelector(".cost-table").dataset.lastCopy));

      // 拖选之后焦点已经被 blur 掉，这时 Ctrl+V 不落在任何输入框上：
      // 必须由 document 接住，粘到选区左上角（用户报的「复制了粘不进来」就是这个）
      dragSelect(gridCell(0, 0), gridCell(3, 0));
      await sleep(80);
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      await sleep(40);
      firePaste(document.body, "保安队长\n大堂内保\n出入口岗\n巡视岗");
      await sleep(100);
      P("复制粘贴：焦点不在格子里也能 Ctrl+V（单列 4 行粘进岗位列）",
        [0, 1, 2, 3].map(function (r) { return gridCell(r, 0).value; }).join(",") === "保安队长,大堂内保,出入口岗,巡视岗",
        [0, 1, 2, 3].map(function (r) { return gridCell(r, 0).value; }).join(","));

      // 选中一片后直接敲字：按 Excel 习惯落到选区左上角（用户报的「选了改不进去」）
      dragSelect(gridCell(0, 4), gridCell(1, 4));
      await sleep(80);
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      await sleep(40);
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "7", bubbles: true, cancelable: true }));
      await sleep(90);
      P("复制粘贴：选中一片后直接敲数字写进左上角并接管焦点",
        gridCell(0, 4).value === "7" && document.activeElement === gridCell(0, 4),
        gridCell(0, 4).value + " / 焦点=" + (document.activeElement === gridCell(0, 4)));

      // 点空白行第 5 列（保险），把一整行粘到下一行
      var pasteTarget = gridCell(2, 4);
      pasteTarget.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 0, clientY: 0 }));
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, button: 0 }));
      firePaste(pasteTarget, "60\t100\t150\t200\t300");
      await sleep(100);
      var pastedRow = [].slice.call(co.querySelectorAll(".cost-row")[2].querySelectorAll(".cost-cell-input")).slice(4, 9).map(function (v) { return v.value; });
      P("复制粘贴：横向粘到下一行 5 格", pastedRow.join(",") === "60,100,150,200,300", pastedRow.join(","));
      P("复制粘贴：粘贴后目标区高亮 5 格",
        co.querySelectorAll(".cost-row")[2].querySelectorAll(".is-grid-sel").length === 5,
        co.querySelectorAll(".cost-row")[2].querySelectorAll(".is-grid-sel").length);

      // 竖着粘一列 3 行
      firePaste(gridCell(0, 4), "11\n22\n33");
      await sleep(100);
      P("复制粘贴：竖向粘一列 3 行",
        [gridCell(0, 4).value, gridCell(1, 4).value, gridCell(2, 4).value].join(",") === "11,22,33",
        [gridCell(0, 4).value, gridCell(1, 4).value, gridCell(2, 4).value].join(","));

      // Esc 取消选区
      dragSelect(gridCell(0, 4), gridCell(1, 5));
      await sleep(60);
      gridCell(0, 4).dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
      await sleep(80);
      P("复制粘贴：Delete 一次清空选中格",
        !gridCell(0, 4).value && !gridCell(1, 5).value,
        JSON.stringify([gridCell(0, 4).value, gridCell(1, 5).value]));
      dragSelect(gridCell(0, 4), gridCell(1, 6));
      await sleep(60);
      gridCell(0, 4).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await sleep(60);
      P("复制粘贴：Esc 取消选区", co.querySelectorAll(".cost-cell-input.is-grid-sel").length === 0,
        co.querySelectorAll(".cost-cell-input.is-grid-sel").length);

      // 焦点不在格子里时，Delete 也要能清空选中（document 兜底）
      setVal(gridCell(0, 4), "7");
      setVal(gridCell(0, 5), "8");
      await sleep(60);
      dragSelect(gridCell(0, 4), gridCell(0, 5));
      await sleep(60);
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      await sleep(40);
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
      await sleep(90);
      P("复制粘贴：焦点不在格子里也能 Delete 清空",
        !gridCell(0, 4).value && !gridCell(0, 5).value,
        JSON.stringify([gridCell(0, 4).value, gridCell(0, 5).value]));

      // 切走再回来，旧选区要自动清掉，免得 Ctrl+C 复制到看不见的内容
      dragSelect(gridCell(0, 4), gridCell(0, 6));
      await sleep(60);
      var selBefore = co.querySelectorAll(".cost-cell-input.is-grid-sel").length;
      clickNav("税务计算"); await sleep(60);
      clickNav("成本测算"); await sleep(110);
      P("复制粘贴：切页回来选区自动清掉",
        selBefore > 0 && co.querySelectorAll(".cost-cell-input.is-grid-sel").length === 0,
        selBefore + " → " + co.querySelectorAll(".cost-cell-input.is-grid-sel").length);

      /* ---------- 回车 / Tab 的键盘跳转 ---------- */
      var where = function () {
        var a = document.activeElement;
        return a && a.dataset && a.dataset.row != null ? a.dataset.row + "/" + a.dataset.col : "非单元格";
      };
      gridCell(0, 4).focus(); await sleep(40);
      gridCell(0, 4).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await sleep(60);
      P("键盘跳转：回车到下一行同一列", document.activeElement === gridCell(1, 4), where());
      document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
      await sleep(60);
      P("键盘跳转：Tab 到右边一格", document.activeElement === gridCell(1, 5), where());
      document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true }));
      await sleep(60);
      P("键盘跳转：Shift+Tab 退回左边一格", document.activeElement === gridCell(1, 4), where());
      document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true }));
      await sleep(60);
      P("键盘跳转：Shift+回车回到上一行", document.activeElement === gridCell(0, 4), where());

      // 行末 Tab 折到下一行第一格，并且跳过去自动全选（直接输入即覆盖）
      var rowCells = co.querySelectorAll(".cost-row")[0].querySelectorAll(".cost-cell-input");
      var lastCol = rowCells.length - 1;
      setVal(gridCell(2, 0), "折行回到这里");
      gridCell(0, lastCol).focus(); await sleep(40);
      gridCell(0, lastCol).dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
      await sleep(60);
      P("键盘跳转：行末 Tab 折到下一行第一格（岗位）", document.activeElement === gridCell(1, 0), where());
      var a2 = document.activeElement;
      P("键盘跳转：跳过去内容自动全选",
        !!a2 && a2.selectionStart === 0 && a2.selectionEnd === a2.value.length && a2.value.length > 0,
        a2 ? a2.selectionStart + "~" + a2.selectionEnd + " / " + a2.value.length : "无");

      // Esc 撤销这一格的改动（Excel 习惯）
      gridCell(3, 4).focus(); await sleep(50);
      var snapBefore = JSON.stringify(App.Pages.cost.getDraftState().positions[3]);
      setVal(gridCell(3, 4), "999");
      await sleep(80);
      gridCell(3, 4).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await sleep(140);
      var snapAfter = JSON.stringify(App.Pages.cost.getDraftState().positions[3]);
      P("键盘跳转：Esc 撤销这一格的改动", snapAfter === snapBefore && gridCell(3, 4).value !== "999",
        gridCell(3, 4).value);

      // 方向键：空单元格 / 全选时移格，光标在文字中间时只移光标
      var rowN = co.querySelectorAll(".cost-row").length;
      var r0 = rowN - 2; // 倒数第二行，↓ 一定有位可去
      setVal(gridCell(r0, 4), ""); await sleep(40);
      gridCell(r0, 4).focus(); await sleep(40);
      gridCell(r0, 4).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
      await sleep(60);
      P("键盘跳转：方向键↓在空单元格里移到下一行", document.activeElement === gridCell(r0 + 1, 4), where());
      gridCell(r0 + 1, 4).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
      await sleep(60);
      P("键盘跳转：方向键→在空单元格里移到右一格", document.activeElement === gridCell(r0 + 1, 5), where());
      setVal(gridCell(r0, 4), "12345"); await sleep(60);
      gridCell(r0, 4).focus();
      gridCell(r0, 4).setSelectionRange(2, 2);
      await sleep(30);
      gridCell(r0, 4).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }));
      await sleep(60);
      P("键盘跳转：光标在文字中间时方向键不换格", document.activeElement === gridCell(r0, 4), where());

      // 拖选后焦点在 body 上，Tab 也要右移，不能跳进「×」删除按钮
      dragSelect(gridCell(0, 4), gridCell(0, 5));
      await sleep(60);
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      await sleep(40);
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
      await sleep(70);
      P("键盘跳转：拖选后按 Tab 也从选区左上角右移", document.activeElement === gridCell(0, 5), where());

      /* ---------- 小数班次：chip 不能四舍五入 ---------- */
      [].slice.call(co.querySelectorAll(".cost-row")).forEach(function (row) {
        var ins = row.querySelectorAll(".cost-cell-input");
        setVal(ins[1], "1");
        setVal(ins[2], "1");
      });
      setVal(gridCell(0, 1), "1");
      setVal(gridCell(0, 2), "3.5");
      await sleep(120);
      var chipTxt = (co.querySelector('.cost-chip[data-key="autoPeople"] b') || {}).textContent;
      var totTxt = (co.querySelector(".cost-total .cost-head-num") || {}).textContent;
      P("倒班：班次 3.5 时「计划人数」与合计行一致（不四舍五入）",
        !!chipTxt && chipTxt === totTxt && chipTxt.indexOf(".5") > 0, chipTxt + " / " + totTxt);

      // 让价试算表：回车到下一行的让价（报价页签里才有焦点）
      var tabBtns2 = co.querySelectorAll(".cost-tabs-row .seg-btn");
      if (tabBtns2[1]) { tabBtns2[1].click(); await sleep(140); }
      var bidIns3 = [].slice.call(co.querySelectorAll(".cost-bid-input"));
      if (bidIns3.length >= 2) {
        bidIns3[0].focus(); await sleep(50);
        bidIns3[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        await sleep(70);
        P("键盘跳转：让价表回车到下一行的让价", document.activeElement === bidIns3[1],
          document.activeElement === bidIns3[1] ? "第 2 行" : "没动");
      }
      if (tabBtns2[0]) { tabBtns2[0].click(); await sleep(120); }

      /* ---------- 导入测算表：把导出的 xlsx 拖回来，省得重录 ---------- */
      var importBtn = [].slice.call(co.querySelectorAll(".cost-tabs-row .sheet-btn")).filter(function (b) {
        return b.textContent === "导入测算表";
      })[0];
      P("成本测算：有「导入测算表」按钮", !!importBtn);
      var dropBody = co.querySelector(".page-body");
      var T2 = function (t) { return { text: String(t) }; };
      var N2 = function (n) { return { num: n }; };
      var importMatrix = [
        [T2("保安服务项目成本测算表")],
        [],
        [T2("最高限价（含税，元）"), N2(2400000), T2("计划人数（折算）"), N2(4)],
        [T2("服务期（月）"), N2(12), T2("人均月限价"), N2(50000)],
        [T2("增值税率（%）"), N2(6), T2("差额率（%）"), N2(10)],
        [T2("管理费率（%）"), N2(8), T2("利润率（%）"), N2(5)],
        [T2("计税方式"), T2("一般计税")],
        [],
        [T2("岗位"), T2("人数"), T2("班次"), T2("折算人数"), T2("基本工资"), T2("保险"), T2("管理费"), T2("利润"), T2("人均月合计"), T2("月合计"), T2("年合计")],
        [T2("队长"), N2(1), N2(1), N2(1), N2(6000), N2(60), N2(504.8), N2(340.74), N2(6905.54), N2(6905.54), N2(82866.48)],
        [T2("门岗"), N2(1), N2(3), N2(3), N2(3600), N2(60), N2(312.8), N2(211.14), N2(4183.94), N2(12551.82), N2(150621.84)],
        [T2("合计"), N2(2), T2(""), N2(4), T2(""), T2(""), T2(""), T2(""), T2(""), N2(19457.36), N2(233488.32)],
      ];
      var dropMatrix = function (matrix, fileName) {
        var bytes = App.excel.buildXlsx(matrix, "成本测算", { tableStyle: true });
        var file = new File([bytes], fileName, {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        });
        var dt = new DataTransfer();
        dt.items.add(file);
        dropBody.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true }));
        dropBody.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
      };
      if (dropBody) {
        // 读文件是异步的（xlsx 要解压），固定 sleep 会抢在确认框之前点，改成等确认框出现
        var importOkBtn = function () {
          return [].slice.call(document.querySelectorAll("#modalMask .prompt-dialog button")).filter(function (b) {
            return b.textContent === "导入";
          })[0];
        };
        var dropAndConfirm = async function (matrix, name) {
          dropMatrix(matrix, name);
          var got = await waitFor(function () { return !!importOkBtn(); }, 4000);
          if (got) importOkBtn().click();
          await sleep(250);
        };
        await dropAndConfirm(importMatrix, "成本测算-1.xlsx");
        await sleep(150);
        P("导入测算表：岗位 2 行 / 成本项 4 项",
          co.querySelectorAll(".cost-row").length === 2 && co.querySelectorAll(".cost-head-input").length === 4,
          co.querySelectorAll(".cost-row").length + " 行 / " + co.querySelectorAll(".cost-head-input").length + " 项");
        var importedState = App.Pages.cost.getDraftState();
        P("导入测算表：最高限价与计税方式读回来",
          importedState.maxPrice === "2400000" && importedState.taxMethod === "general",
          importedState.maxPrice + " / " + importedState.taxMethod);
        P("导入测算表：老表的费率 8% / 5% 读回「取费」里，管理费 504.8",
          String(importedState.positions[0].mgmt) === "504.8" &&
          chipVal("autoFee") === "管理费 8% · 利润 5%",
          String(importedState.positions[0].mgmt) + " / " + chipVal("autoFee"));
        P("导入测算表：倒班行按班次 3 折算，计划人数 4",
          chipVal("autoPeople") === "4", chipVal("autoPeople"));
        P("导入测算表：各成本项落进行里（队长基本工资 6000、管理费按 8% 重算 504.80）",
          String(importedState.positions[0].salary) === "6000" &&
          String(importedState.positions[0].mgmt) === "504.8",
          importedState.positions[0].salary + " / " + importedState.positions[0].mgmt);

        // 导出表里费率行现在写的是「按金额填列（约 4.23）」：导回来必须还是按金额，不能被当成费率
        var impliedMatrix = [
          [T2("最高限价（含税，元）"), N2(2400000), T2("服务期（月）"), N2(12)],
          [T2("增值税率（%）"), N2(6), T2("差额率（%）"), N2(10)],
          [T2("管理费率（%）"), T2("按金额填列（约 4.23）"), T2("利润率（%）"), T2("按金额填列（约 6.09）")],
          [T2("计税方式"), T2("差额纳税")],
          [],
          [T2("岗位"), T2("人数"), T2("班次"), T2("折算人数"), T2("基本工资"), T2("保险"), T2("管理费"), T2("利润"), T2("人均月合计"), T2("月合计"), T2("年合计")],
          [T2("队长"), N2(1), N2(1), N2(1), N2(6000), N2(60), N2(200), N2(300), N2(6560), N2(6560), N2(78720)],
          [T2("合计"), N2(1), T2(""), N2(1), T2(""), T2(""), T2(""), T2(""), T2(""), N2(6560), N2(78720)],
        ];
        await dropAndConfirm(impliedMatrix, "成本测算-9.xlsx");
        await sleep(160);
        P("导入：「按金额填列（约 x）」不会被当成费率（管理费仍是 200）",
          String(cellVal(0, "mgmt")) === "200" && String(cellVal(0, "profit")) === "300",
          cellVal(0, "mgmt") + " / " + cellVal(0, "profit"));
        P("导入：老表里的费率行不影响金额（仍是 200 / 300）",
          String(cellVal(0, "mgmt")) === "200" && String(cellVal(0, "profit")) === "300",
          cellVal(0, "mgmt") + " / " + cellVal(0, "profit"));

        // 老版本导出的表没有「班次」列：按 折算人数 ÷ 人数 反推
        var oldMatrix = [
          [T2("最高限价（含税，元）"), N2(500000), T2("服务期（月）"), N2(12)],
          [],
          [T2("岗位"), T2("人数"), T2("折算人数"), T2("基本工资"), T2("保险"), T2("人均月合计"), T2("月合计"), T2("年合计")],
          [T2("夜班岗"), N2(1), N2(3), N2(4000), N2(60), N2(4060), N2(12180), N2(146160)],
          [T2("合计"), N2(1), N2(3)],
        ];
        var stateKeep = App.Pages.cost.getDraftState();
        dropMatrix(oldMatrix, "老版本导出.xlsx");
        await sleep(0);
        var oldBtn = await waitFor(function () {
          return [].slice.call(document.querySelectorAll("#modalMask .prompt-dialog button")).some(function (b) {
            return b.textContent === "导入";
          });
        }, 4000);
        if (oldBtn) {
          [].slice.call(document.querySelectorAll("#modalMask .prompt-dialog button")).filter(function (b) {
            return b.textContent === "导入";
          })[0].click();
        }
        await sleep(300);
        P("导入老表：没有班次列时按折算人数反推（1 人 × 3 班）",
          chipVal("autoPeople") === "3", chipVal("autoPeople"));

        // 认不出来的表：要提示，且不能把现有数据冲掉
        var before = App.Pages.cost.getDraftState().positions.length;
        dropMatrix([[T2("随便一个表")], [T2("1"), N2(2)]], "乱七八糟.xlsx");
        await waitFor(function () {
          var t = document.getElementById("appToast");
          return !!t && t.textContent.indexOf("表头") >= 0;
        }, 4000);
        var toastEl = document.getElementById("appToast");
        P("导入认不出的表：提示且数据不变",
          !!toastEl && toastEl.textContent.indexOf("表头") >= 0 &&
          App.Pages.cost.getDraftState().positions.length === before,
          toastEl ? toastEl.textContent : "没提示");
      }

      clickNav("个税计算"); await sleep(60);
      var it = visiblePage();
      setVal(byPlaceholder(it, "例如：15000"), "15000");
      await sleep(60);
      P("个税：15000 首月扣税 200.01（累计预扣率表一 3% 档）", cardValue(it, "这个月扣个税") === "200.01 元", cardValue(it, "这个月扣个税"));
      P("个税：首月到手 11,466.99", cardValue(it, "这个月到手") === "11,466.99 元", cardValue(it, "这个月到手"));
      var siInp = byPlaceholder(it, "留空");
      setVal(siInp, "abc"); await sleep(60);
      P("个税：五险一金非法时提示且不出数",
        cardValue(it, "这个月扣个税") === "--" && it.textContent.indexOf("五险一金格式有误") >= 0,
        cardValue(it, "这个月扣个税"));
      setVal(siInp, ""); await sleep(60);
      P("个税：清空后回到自动计算", cardValue(it, "这个月扣个税") === "200.01 元", cardValue(it, "这个月扣个税"));
      var spInp = byPlaceholder(it, "例如：3000");
      setVal(spInp, "abc"); await sleep(60);
      P("个税：专项附加扣除非法时提示",
        cardValue(it, "这个月扣个税") === "--" && it.textContent.indexOf("专项附加扣除格式有误") >= 0,
        cardValue(it, "这个月扣个税"));
      setVal(spInp, ""); await sleep(30);
      // 累计预扣：把月份拨到 12 月，看是否按预扣率表一跳档（80,004 累计 → 10% 档）
      var monthInp = byPlaceholder(it, "1 ~ 12");
      setVal(monthInp, "12"); await sleep(80);
      P("个税：12 月当月扣税 666.70（累计 80,004 落在 10% 档）",
        cardValue(it, "这个月扣个税") === "666.70 元", cardValue(it, "这个月扣个税"));
      P("个税：全年合计 5,480.40（80,004×10%−2,520）",
        cardValue(it, "全年合计交税") === "5,480.40 元", cardValue(it, "全年合计交税"));
      setVal(monthInp, "1"); await sleep(60);

      if (SEEDED) {
        // 存档把「得分计算」设为隐藏：导航里不应出现它（页面仍可从设置里重新显示）
        P("隐藏的模块不出现在导航里", nav.indexOf("得分计算") < 0);
      } else {
        clickNav("得分计算"); await sleep(60);
        var so = visiblePage();
        setVal(so.querySelector("textarea"), "40500, 41200, 39800");
        setVal(byPlaceholder(so, "请输入我方报价"), "40500");
        await sleep(60);
        P("得分：基准价 40,500.00", cardValue(so, "基准价（平均值）") === "40,500.00 元", cardValue(so, "基准价（平均值）"));
        P("得分：等于基准价得满分 40.00 分", cardValue(so, "得分") === "40.00 分", cardValue(so, "得分"));
      }

      clickNav("扩展计算"); await sleep(60);
      var sx = visiblePage();
      var exBtn = [].slice.call(sx.querySelectorAll(".sheet-btn")).filter(function (b) { return b.textContent === "示例"; })[0];
      if (exBtn) exBtn.click();
      await sleep(60);
      var fillBtn = [].slice.call(sx.querySelectorAll(".sheet-btn")).filter(function (b) { return b.textContent.indexOf("一键填入示例表格") === 0; })[0];
      if (fillBtn) fillBtn.click();
      await sleep(150);
      var sizeTxt = sx.querySelector(".sheet-size").textContent;
      var cols = parseInt((sizeTxt.split("×")[1] || "5").trim(), 10);
      var cells = [].slice.call(sx.querySelectorAll(".sheet-input"));
      P("表格：一键填入示例后 B2×C2 = 600", cells[1 * cols + 3] && cells[1 * cols + 3].value === "600", cells[1 * cols + 3] ? cells[1 * cols + 3].value : "无");
      P("表格：SUM(D2:D4) = 2070", cells[4 * cols + 3] && cells[4 * cols + 3].value === "2070", cells[4 * cols + 3] ? cells[4 * cols + 3].value : "无");
      P("表格：抬头行文字保留（张三）", cells[1 * cols + 0] && cells[1 * cols + 0].value === "张三", cells[1 * cols + 0] ? cells[1 * cols + 0].value : "无");

      /* ---------- 扩展计算：拖选一片 → 复制 → 粘到别处 ---------- */
      var sCell = function (r, c) { return sx.querySelectorAll(".sheet-input")[r * cols + c]; };
      var sDrag = function (a, b) {
        var ra = a.getBoundingClientRect();
        var rb = b.getBoundingClientRect();
        a.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: ra.left + 4, clientY: ra.top + 4 }));
        b.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, cancelable: true, button: 0, clientX: rb.left + rb.width / 2, clientY: rb.top + rb.height / 2 }));
        document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, button: 0 }));
      };
      var sPaste = function (target, text) {
        var dt = new DataTransfer();
        dt.setData("text/plain", text);
        var ev = new Event("paste", { bubbles: true, cancelable: true });
        Object.defineProperty(ev, "clipboardData", { value: dt });
        target.dispatchEvent(ev);
      };
      sDrag(sCell(0, 0), sCell(0, 1));
      await sleep(100);
      P("扩展计算：拖选 A1:B1 高亮 2 格", sx.querySelectorAll(".sheet-cell.range").length === 2,
        sx.querySelectorAll(".sheet-cell.range").length);
      sCell(0, 0).dispatchEvent(new KeyboardEvent("keydown", { key: "c", ctrlKey: true, bubbles: true, cancelable: true }));
      await sleep(120);
      P("扩展计算：Ctrl+C 收下 A1:B1 内容",
        sx.querySelector(".sheet-grid").dataset.lastCopy === "人员\t单价",
        JSON.stringify(sx.querySelector(".sheet-grid").dataset.lastCopy));

      var sTarget = sCell(2, 0);
      sTarget.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, clientX: 0, clientY: 0 }));
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, button: 0 }));
      sPaste(sTarget, "收到\t啊");
      await sleep(120);
      P("扩展计算：横向粘到第 3 行两格", sCell(2, 0).value === "收到" && sCell(2, 1).value === "啊",
        [sCell(2, 0).value, sCell(2, 1).value].join("/"));

      sPaste(sCell(2, 0), "10\n20\n30");
      await sleep(120);
      P("扩展计算：竖向粘一列 3 行",
        [sCell(2, 0).value, sCell(3, 0).value, sCell(4, 0).value].join(",") === "10,20,30",
        [sCell(2, 0).value, sCell(3, 0).value, sCell(4, 0).value].join(","));

      sDrag(sCell(4, 0), sCell(4, 1));
      await sleep(80);
      sCell(4, 0).dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
      await sleep(100);
      P("扩展计算：Delete 清空选中格", !sCell(4, 0).value && !sCell(4, 1).value,
        JSON.stringify([sCell(4, 0).value, sCell(4, 1).value]));

      // 选中一片后直接敲字：落到选区左上角
      sDrag(sCell(4, 0), sCell(4, 1));
      await sleep(80);
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      await sleep(40);
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "8", bubbles: true, cancelable: true }));
      await sleep(110);
      P("扩展计算：选中一片后直接敲数字写进左上角",
        sCell(4, 0).value === "8" && document.activeElement === sCell(4, 0),
        sCell(4, 0).value + " / 焦点=" + (document.activeElement === sCell(4, 0)));

      // 切走再回来，旧选区自动清掉
      sDrag(sCell(1, 0), sCell(1, 2));
      await sleep(80);
      var sRangeBefore = sx.querySelectorAll(".sheet-cell.range").length;
      clickNav("税务计算"); await sleep(60);
      clickNav("扩展计算"); await sleep(110);
      P("扩展计算：切页回来选区自动清掉",
        sRangeBefore > 0 && sx.querySelectorAll(".sheet-cell.range").length === 0,
        sRangeBefore + " → " + sx.querySelectorAll(".sheet-cell.range").length);

      /* ---------- 快照不能把公式冲成数字 ---------- */
      // 失焦后输入框里显示的是计算结果，草稿 / 模板快照只能读原文，不能写回数据
      var a1cell = sx.querySelectorAll(".sheet-input")[0];
      if (a1cell) {
        a1cell.focus();
        setVal(a1cell, "=1+2");
        a1cell.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        await sleep(80);
        a1cell.focus(); await sleep(20);
        a1cell.blur(); await sleep(80);
        var snap1 = App.Pages.sheet.getDraftState();
        var snap2 = App.Pages.sheet.getDraftState();
        P("草稿快照不把公式冲成数字（A1 仍是 =1+2）",
          snap1.cells && snap1.cells["0,0"] === "=1+2", snap1.cells ? snap1.cells["0,0"] : "无");
        P("草稿快照幂等：连做两次快照公式不变",
          snap2.cells && snap2.cells["0,0"] === "=1+2", snap2.cells ? snap2.cells["0,0"] : "无");
        P("公式照常算出结果（A1 显示 3）",
          a1cell.value === "3", a1cell.value);
      }

      /* ---------- 恢复默认 ---------- */
      // 扩展计算：恢复默认 → 默认尺寸的空表 + 居中
      sx.querySelector(".tpl-reset").click();
      await sleep(120);
      var resetBtn = [].slice.call(document.querySelectorAll("#modalMask .prompt-dialog button")).filter(function (b) { return b.textContent === "恢复"; })[0];
      P("恢复默认：扩展计算点按钮先弹确认", !!resetBtn);
      var resetDlg = document.querySelector("#modalMask .prompt-dialog");
      P("确认弹窗：确定键自动聚焦（回车就能确认）",
        !!resetDlg && document.activeElement === resetBtn,
        resetDlg ? String(document.activeElement && document.activeElement.textContent) : "没弹窗");
      // 用回车确认，不点按钮
      if (resetDlg) resetDlg.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await sleep(180);
      P("确认弹窗：回车后弹窗关闭", !document.querySelector("#modalMask .prompt-dialog"));
      var size2 = sx.querySelector(".sheet-size").textContent;
      var cells2 = [].slice.call(sx.querySelectorAll(".sheet-input"));
      var empty2 = cells2.every(function (i) { return i.value === ""; });
      P("恢复默认：扩展计算回到 5 行 × 5 列", size2 === "5 行 × 5 列", size2);
      P("恢复默认：扩展计算表格清空且居中", empty2 && !!sx.querySelector(".sheet-grid.ta-center"), "空格=" + empty2);

      // 科学计数法不是单元格引用：不该把表撑到 50 行
      var a1 = sx.querySelectorAll(".sheet-input")[0];
      if (a1) {
        a1.focus();
        setVal(a1, "=1E50");
        a1.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        await sleep(160);
        P("扩展计算：科学计数法不当引用（仍是 5 行）",
          sx.querySelector(".sheet-size").textContent === "5 行 × 5 列",
          sx.querySelector(".sheet-size").textContent);
        setVal(a1, "");
        a1.blur();
        await sleep(60);
      }

      /* ---------- 公式：乘方 ^（Excel 运算符，1.4.7 补） ---------- */
      var rowPlus = [].slice.call(sx.querySelectorAll(".sheet-dim-group .sheet-mini"))[1];
      for (var rp = 0; rp < 2; rp++) if (rowPlus) { rowPlus.click(); await sleep(60); }
      var sAll = function () { return [].slice.call(sx.querySelectorAll(".sheet-input")); };
      var sCols = parseInt((sx.querySelector(".sheet-size").textContent.split("×")[1] || "5").trim(), 10);
      var putFx = async function (r, c, v) {
        var el2 = sAll()[r * sCols + c];
        if (!el2) return "无格子";
        el2.focus();
        setVal(el2, v);
        el2.blur();
        await sleep(80);
        return el2.value;
      };
      P("公式：=2^3 得 8", (await putFx(6, 0, "=2^3")) === "8", (sAll()[6 * sCols + 0] || {}).value);
      P("公式：乘方右结合 =2^3^2 得 512", (await putFx(6, 1, "=2^3^2")) === "512", (sAll()[6 * sCols + 1] || {}).value);
      P("公式：=-2^2 得 4（负号先结合，与 Excel 一致）", (await putFx(6, 2, "=-2^2")) === "4", (sAll()[6 * sCols + 2] || {}).value);
      P("公式：=2^0.5 得 1.414213562（开方）", (await putFx(6, 3, "=2^0.5")) === "1.414213562", (sAll()[6 * sCols + 3] || {}).value);
      P("公式：乘方优先级高于乘法 =2*3^2 得 18", (await putFx(6, 4, "=2*3^2")) === "18", (sAll()[6 * sCols + 4] || {}).value);

      // 税务：改税率 + 存模板 → 恢复默认后税率回到 13、模板保留但不选中
      clickNav("税务计算"); await sleep(60);
      var tx2 = visiblePage();
      var rate2 = byPlaceholder(tx2, "输入税率");
      if (rate2) setVal(rate2, "9");
      await sleep(60);
      var addChip = tx2.querySelector(".tpl-chip.add");
      if (addChip) addChip.click();
      await sleep(80);
      var promptInput = document.querySelector("#modalMask .prompt-dialog input");
      var promptOk = [].slice.call(document.querySelectorAll("#modalMask .prompt-dialog button")).filter(function (b) { return b.textContent === "确定"; })[0];
      if (promptInput && promptOk) { promptInput.value = "回归用模板"; promptOk.click(); }
      await sleep(100);
      var chipsBefore = [].slice.call(tx2.querySelectorAll(".tpl-chip:not(.add)"));
      P("模板条：存模板后 chip 出现并高亮",
        chipsBefore.length === 1 && chipsBefore[0].classList.contains("active"),
        chipsBefore.map(function (c) { return c.querySelector(".tpl-name").textContent; }).join(" / "));
      tx2.querySelector(".tpl-reset").click();
      await sleep(80);
      var resetBtn2 = [].slice.call(document.querySelectorAll("#modalMask .prompt-dialog button")).filter(function (b) { return b.textContent === "恢复"; })[0];
      if (resetBtn2) resetBtn2.click();
      await sleep(120);
      P("恢复默认：税务税率回到默认 13", !!rate2 && rate2.value === "13", rate2 ? rate2.value : "无");
      var chipsAfter = [].slice.call(tx2.querySelectorAll(".tpl-chip:not(.add)"));
      P("恢复默认：模板还在、高亮取消",
        chipsAfter.length === 1 && !chipsAfter[0].classList.contains("active"),
        chipsAfter.length + " 个");

      /* ---------- 设置弹窗 ---------- */
      document.getElementById("btnSettings").click();
      await sleep(100);
      var rowEls = [].slice.call(document.querySelectorAll(".settings-dialog .settings-row"));
      var rowTexts = rowEls.map(function (e) { return e.querySelector(".row-title").textContent; });
      var rows = rowTexts.map(function (t) { return t.replace(/^[0-9]+\.\s*/, "").replace(/\s*（已隐藏）$/, ""); });
      P("设置弹窗列出全部 7 个模块且顺序为新默认顺序",
        JSON.stringify(rows) === JSON.stringify(ALL),
        rows.join(" / "));
      var swEl = document.querySelector(".settings-switch input[type=checkbox]");
      P("设置里有独立窗口开关", !!swEl && swEl.checked);
      if (swEl) {
        swEl.checked = false;
        swEl.dispatchEvent(new Event("change", { bubbles: true }));
        await sleep(250);
        var offSt = null;
        try { offSt = JSON.parse(localStorage.getItem("smartcalc.settings")); } catch (e) { offSt = null; }
        P("独立窗口开关可关闭并保存", !!offSt && offSt.standaloneWindows === false, offSt ? offSt.standaloneWindows : "无");
        swEl.checked = true;
        swEl.dispatchEvent(new Event("change", { bubbles: true }));
        await sleep(250);
      }
      var rowScore = rowTexts.filter(function (t) { return t.indexOf("得分计算") >= 0; })[0] || "";
      P("设置弹窗：得分计算的隐藏状态与存档一致",
        (rowScore.indexOf("已隐藏") >= 0) === SEEDED,
        rowScore);
      var sideBtns = [].slice.call(document.querySelectorAll(".settings-dialog .sidebar .nav-btn"));
      P("设置弹窗有 4 个设置项（含导出位置）",
        sideBtns.length === 4 && sideBtns[2].textContent === "导出位置",
        sideBtns.map(function (b) { return b.textContent; }).join(" / "));
      sideBtns[2].click(); await sleep(100);
      var expPage = [].slice.call(document.querySelectorAll(".settings-dialog .dialog-panel")).filter(function (p) { return !p.classList.contains("hidden"); })[0];
      P("导出位置页在浏览器预览下给出说明",
        !!expPage && expPage.textContent.indexOf("浏览器预览模式") >= 0,
        expPage ? expPage.textContent.slice(0, 60) : "无");
      var expBtns = expPage ? [].slice.call(expPage.querySelectorAll(".export-actions button")).map(function (b) { return b.textContent; }) : [];
      P("导出位置页可改目录（选择文件夹 / 恢复默认）",
        expBtns.indexOf("选择文件夹…") >= 0 && expBtns.indexOf("恢复默认") >= 0,
        expBtns.join(" / "));
      sideBtns[3].click(); await sleep(60);
      var about = [].slice.call(document.querySelectorAll(".settings-dialog .dialog-panel")).filter(function (p) { return !p.classList.contains("hidden"); })[0];
      P("关于程序文案使用新名称", !!about && about.textContent.indexOf("成本测算") >= 0 && about.textContent.indexOf("自定义计算") >= 0 && about.textContent.indexOf("一般计算") < 0 && about.textContent.indexOf("快捷计算") < 0);

      /* ---------- 备份与恢复：列表 / 恢复 / 删除 ---------- */
      document.querySelector(".settings-dialog .dot-close").click();
      await sleep(80);
      var origListBackups = App.storage.listBackups;
      var origDeleteBackup = App.storage.deleteBackup;
      var origRestoreBackup = App.storage.restoreBackup;
      var delCalls = [];
      var restoreCalls = [];
      App.storage.listBackups = function () {
        return Promise.resolve([
          { name: "manual-2026-12-08-1730.json", kind: "manual", label: "2026-12-08-1730", size: 5321, modified: 2, has_draft: true },
          { name: "auto-2026-12-08.json", kind: "auto", label: "2026-12-08", size: 4096, modified: 1, has_draft: false },
        ]);
      };
      App.storage.deleteBackup = function (n) { delCalls.push(n); return Promise.resolve({ ok: true }); };
      App.storage.restoreBackup = function (n) { restoreCalls.push(n); return Promise.resolve({ ok: false, error: "（测试里不打桩真正恢复）" }); };
      document.getElementById("btnSettings").click();
      await sleep(160);
      var sBtns3 = [].slice.call(document.querySelectorAll(".settings-dialog .sidebar .nav-btn"));
      if (sBtns3[3]) sBtns3[3].click();
      await sleep(120);
      var bkPage = [].slice.call(document.querySelectorAll(".settings-dialog .dialog-panel")).filter(function (p) {
        return !p.classList.contains("hidden");
      })[0];
      var bkBarBtns = bkPage ? [].slice.call(bkPage.querySelectorAll(".backup-bar button")).map(function (b) { return b.textContent; }) : [];
      P("备份管理：关于程序页有「立即备份 / 打开备份文件夹」",
        bkBarBtns.join("/") === "立即备份/打开备份文件夹", bkBarBtns.join("/"));
      var bkRows = bkPage ? [].slice.call(bkPage.querySelectorAll(".backup-row")) : [];
      P("备份管理：列出备份并标出自动/手动",
        bkRows.length === 2 &&
        bkRows[0].querySelector(".backup-tag").textContent === "手动" &&
        bkRows[1].querySelector(".backup-tag").textContent === "自动",
        bkRows.map(function (r) { return r.querySelector(".backup-tag").textContent; }).join("/"));
      P("备份管理：时间与内容摘要",
        bkRows.length === 2 &&
        bkRows[0].querySelector(".backup-time").textContent === "12-08 17:30" &&
        bkRows[0].querySelector(".backup-meta").textContent.indexOf("含填写内容") >= 0 &&
        bkRows[1].querySelector(".backup-meta").textContent.indexOf("仅设置与模板") >= 0,
        bkRows.length ? bkRows[0].querySelector(".backup-time").textContent + " / " + bkRows[0].querySelector(".backup-meta").textContent : "无");
      if (bkRows.length) {
        var delBtn = [].slice.call(bkRows[0].querySelectorAll(".backup-act")).filter(function (b) { return b.textContent === "删除"; })[0];
        if (delBtn) delBtn.click();
        await sleep(60);
        P("备份管理：删除第一次只进入确认态",
          delCalls.length === 0 && delBtn.textContent.indexOf("确认删除") >= 0, delBtn.textContent);
        if (delBtn) delBtn.click();
        await sleep(120);
        P("备份管理：再点一次才真删除（并移除这一行）",
          delCalls.length === 1 && delCalls[0] === "manual-2026-12-08-1730.json" &&
          bkPage.querySelectorAll(".backup-row").length === 1,
          delCalls.join(",") + " / 剩 " + bkPage.querySelectorAll(".backup-row").length + " 行");
        var restoreBtn = [].slice.call(bkPage.querySelectorAll(".backup-row .backup-act")).filter(function (b) { return b.textContent === "恢复"; })[0];
        if (restoreBtn) {
          restoreBtn.click();
          await sleep(50);
          restoreBtn.click();
        }
        await sleep(150);
        P("备份管理：恢复也要两段确认，第二次才发起",
          restoreCalls.length === 1 && restoreCalls[0] === "auto-2026-12-08.json", restoreCalls.join(","));
      }
      App.storage.listBackups = origListBackups;
      App.storage.deleteBackup = origDeleteBackup;
      App.storage.restoreBackup = origRestoreBackup;

      document.querySelector(".settings-dialog .dot-close").click();
      await sleep(60);
      P("设置弹窗可关闭", document.querySelector(".modal-mask").classList.contains("hidden"));

      // 实时保存：改表格对齐后立即生效，关掉弹窗仍停在原页面
      clickNav("扩展计算"); await sleep(60);
      var onSheetBefore = !!visiblePage() && visiblePage().textContent.indexOf("一键填入示例表格") >= 0;
      document.getElementById("btnSettings").click();
      await sleep(120);
      var saveBtn = [].slice.call(document.querySelectorAll(".settings-dialog .dialog-btns .btn-wide")).filter(function (b) { return b.textContent === "保存"; })[0];
      P("设置弹窗无保存按钮（实时保存）", !saveBtn);
      var closeBtn = [].slice.call(document.querySelectorAll(".settings-dialog .dialog-btns .btn-plain")).filter(function (b) { return b.textContent === "关闭"; })[0];
      P("设置弹窗有关闭按钮", !!closeBtn);
      var sideBtns2 = [].slice.call(document.querySelectorAll(".settings-dialog .sidebar .nav-btn"));
      sideBtns2[1].click(); await sleep(60);
      var alignPage = [].slice.call(document.querySelectorAll(".settings-dialog .dialog-panel")).filter(function (p) { return !p.classList.contains("hidden"); })[0];
      var leftBtn = alignPage ? [].slice.call(alignPage.querySelectorAll(".seg-btn")).filter(function (b) { return b.textContent === "左对齐"; })[0] : null;
      P("表格对齐页有「左对齐」", !!leftBtn);
      if (leftBtn) leftBtn.click();
      await sleep(100);
      if (closeBtn) closeBtn.click();
      else document.querySelector(".settings-dialog .dot-close").click();
      await sleep(100);
      P("实时修改后仍停在原页面（扩展计算）",
        onSheetBefore && !!visiblePage() && visiblePage().textContent.indexOf("一键填入示例表格") >= 0,
        visiblePage() ? visiblePage().className : "无");
      P("表格对齐即时生效（左对齐）", !!visiblePage() && !!visiblePage().querySelector(".sheet-grid.ta-left"));

      /* ---------- 落盘内容 ---------- */
      await sleep(1700);
      var st = null;
      try { st = JSON.parse(localStorage.getItem("smartcalc.settings")); } catch (e) { st = null; }
      P("设置已写入，含 navVersion=3", !!st && st.navVersion === 3, st ? "navVersion=" + st.navVersion : "无设置");
      P("独立窗口开关已保存", !!st && st.standaloneWindows === true, st ? String(st.standaloneWindows) : "无设置");
      P("实时修改已落盘：表格对齐 left", !!st && st.sheet && st.sheet.align === "left", st && st.sheet ? st.sheet.align : "无");
      P("设置文件里的导航顺序已按新默认重排",
        !!st && JSON.stringify(st.nav) === JSON.stringify(expectedKeys),
        st ? JSON.stringify(st.nav) : "无设置");
      P("老设置里的显隐被保留（得分计算仍隐藏）", !SEEDED || (st && st.nav.filter(function (x) { return x[0] === "score"; })[0] || [])[1] === false);

      /* ---------- 1.3.4：成本表居中 / 输入草稿 / 导出带框 ---------- */
      clickNav("成本测算");
      await sleep(250);
      var costPage = visiblePage();
      var maxInput = costPage ? costPage.querySelector('.cost-param-input[data-key="maxPrice"]') : null;
      P("成本测算：参数框内容居中", !!maxInput && getComputedStyle(maxInput).textAlign === "center",
        maxInput ? getComputedStyle(maxInput).textAlign : "无参数框");
      var numCell = costPage ? costPage.querySelector(".cost-cell-input.int") : null;
      P("成本测算：人数/金额单元格居中", !!numCell && getComputedStyle(numCell).textAlign === "center",
        numCell ? getComputedStyle(numCell).textAlign : "无单元格");
      var nameCell = costPage ? costPage.querySelector(".cost-cell-input.name") : null;
      P("成本测算：岗位名列居中", !!nameCell && getComputedStyle(nameCell).textAlign === "center",
        nameCell ? getComputedStyle(nameCell).textAlign : "无岗位名");
      var thCell = costPage ? costPage.querySelector(".cost-table th") : null;
      P("成本测算：表头居中", !!thCell && getComputedStyle(thCell).textAlign === "center",
        thCell ? getComputedStyle(thCell).textAlign : "无表头");
      var totalCell = costPage ? costPage.querySelector(".cost-num") : null;
      P("成本测算：合计数字居中", !!totalCell && getComputedStyle(totalCell).justifyContent === "center",
        totalCell ? getComputedStyle(totalCell).justifyContent : "无合计");

      if (maxInput) setVal(maxInput, "1234567");
      await sleep(1100); // 草稿防抖 700ms，等它写一次
      var draft = null;
      try { draft = JSON.parse(localStorage.getItem("smartcalc.draft")); } catch (e) { draft = null; }
      P("草稿已落盘：最高限价", !!draft && draft.pages && draft.pages.cost && draft.pages.cost.maxPrice === "1234567",
        draft && draft.pages && draft.pages.cost ? draft.pages.cost.maxPrice : "无草稿");
      P("草稿已落盘：岗位表",
        !!draft && draft.pages && draft.pages.cost && Array.isArray(draft.pages.cost.positions) && draft.pages.cost.positions.length > 0,
        draft && draft.pages && draft.pages.cost && draft.pages.cost.positions ? draft.pages.cost.positions.length + " 行" : "无岗位");

      var bin = function (bytes) {
        var s = "";
        for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
        return s;
      };
      var withStyle = null, noStyle = null;
      try {
        withStyle = bin(App.excel.buildXlsx([[{ text: "a" }]], "测算", { tableStyle: true }));
        noStyle = bin(App.excel.buildXlsx([[{ text: "a" }]], "普通"));
      } catch (e) {
        withStyle = null;
      }
      P("导出测算表：带样式表 styles.xml", !!withStyle && withStyle.indexOf("xl/styles.xml") >= 0);
      P("导出测算表：仍是合法 xlsx 包", !!withStyle && withStyle.slice(0, 2) === "PK" && withStyle.indexOf("xl/worksheets/sheet1.xml") >= 0);
      P("扩展计算导出：不受测算表样式影响", !!noStyle && noStyle.indexOf("xl/styles.xml") < 0);

      P("运行期无 JS 错误", (window.__ERRS || []).length === 0, (window.__ERRS || []).join(" ;; "));
    } catch (e) {
      out.push("FAIL | 测试脚本异常：" + (e && e.stack ? e.stack : e));
    }
    var pre = document.createElement("pre");
    pre.id = "testout";
    pre.textContent = out.join("\n");
    document.body.appendChild(pre);
  })();
})();
