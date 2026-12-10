/* 自定义计算页：批量数字混合运算
   支持逗号、顿号、空格、换行分隔，也可手写 + − × ÷ 算式（先乘除后加减），
   支持百分率（3% 按 0.03 计）；纯数字列表默认全部相加，并给出统计
   （对应 Python 版 data/general_calc.py） */
"use strict";

App.Pages = App.Pages || {};

App.Pages.general = (function () {
  const { ResultCard } = App.components;
  const { el, showNum, safeEval } = App.util;

  // 运算符统一映射为程序符号（键盘上的 * 与全角 × 均视为乘号；括号保留给表达式引擎）
  const OP_MAP = { "×": "*", "÷": "/", "−": "-", "－": "-", "＋": "+", "／": "/", "（": "(", "）": ")" };
  const OP_CHARS = "+-*/^×÷−－＋／()（）";
  const TOKEN_RE = /\d+(?:\.\d+)?%?|[+\-*/^×÷−－＋／()（）]|[^\d+\-*/^×÷−－＋／()（）]+/g;

  /** 解析输入，返回 {expr, numbers}；分隔符（两个数字之间）视为加号，
      % 紧跟数字时按百分率处理（3% = 3/100） */
  function parseGeneral(text) {
    const tokens = text.match(TOKEN_RE) || [];
    const seq = tokens.map((t) => {
      if (/^\d/.test(t)) return ["num", t];
      if (t.length === 1 && OP_CHARS.includes(t)) return ["op", OP_MAP[t] || t];
      return ["sep", t];
    });

    const parts = [];
    const numbers = [];
    let prevKind = "";
    let prevVal = "";
    // 前一个记号是不是「一个完整的数」：数字或右括号
    const operandEnded = () => prevKind === "num" || prevVal === ")";
    for (const [kind, val] of seq) {
      if (kind === "sep") continue;
      if (kind === "num") {
        if (operandEnded()) parts.push("+"); // 分隔处（含「10, (20+30)」这种）默认按相加处理
        parts.push(val);
        const isPct = val.endsWith("%");
        numbers.push(parseFloat(isPct ? val.slice(0, -1) : val) / (isPct ? 100 : 1));
      } else {
        if (val === "(" && operandEnded()) parts.push("+");
        parts.push(val);
      }
      prevKind = kind;
      prevVal = val;
    }

    const expr = parts.join("");
    // 只挡「明显写了一半」的情况；正负号、连续符号（如 10*-3、3--2）交给表达式引擎判断，
    // 别在这里一刀切成「算式不完整」
    if (!expr || expr.startsWith("*") || expr.startsWith("/") || expr.startsWith("^") || "+-*/^".includes(expr[expr.length - 1])) {
      throw new Error("算式不完整，请检查运算符");
    }
    return { expr, numbers };
  }

  let textArea, cardResult, cardCnt, cardSum, cardAvg, cardMm, exprLabel;

  function build(container) {
    const body = el("div", "page-body");

    body.appendChild(
      el("div", "section-title", "输入数字（支持逗号、顿号、空格或换行分隔，也可以手写 + − × ÷ ^ 算式（可带括号），支持百分率 %）")
    );

    textArea = el("textarea", "textarea h110");
    textArea.placeholder =
      "例如：10, 20, 30、40 50\n" +
      "或：1 + 2 × 3、（1 + 2）× 3\n" +
      "或：158400*3%、158400×13%（% 按百分率计算，3% = 0.03）\n" +
      "或：1, 2 × 3, 10 ÷ 2（分隔处默认按相加处理）";
    textArea.addEventListener("input", recalc);
    body.appendChild(textArea);

    cardResult = ResultCard("计算结果", "var(--warn)");
    body.appendChild(cardResult.el);

    cardCnt = ResultCard("数字个数", "var(--ok-bright)");
    cardSum = ResultCard("合计（相加）", "var(--indigo)");
    cardAvg = ResultCard("平均值", "var(--cyan)");
    cardMm = ResultCard("最大 / 最小", "var(--pink)");
    const row = el("div", "cards-row");
    row.append(cardCnt.el, cardSum.el, cardAvg.el, cardMm.el);
    body.appendChild(row);

    exprLabel = el("div", "formula selectable");
    body.appendChild(exprLabel);

    body.appendChild(
      el(
        "div",
        "formula",
        "提示：只写数字时默认全部相加；写了运算符则按先乘除后加减计算（^ 是乘方，如 2^3 = 8），括号可改变优先级；" +
          "% 表示百分率，如 158400*3% = 158400×0.03 = 4752，" +
          "158400×13% = 20592。数字请勿使用千位分隔逗号（1000 请写成 1000）。"
      )
    );

    container.appendChild(body);
    recalc();
  }

  function recalc() {
    const text = textArea.value;
    if (!text.trim()) {
      cardResult.setValue("--");
      [cardCnt, cardSum, cardAvg, cardMm].forEach((c) => c.setValue("--"));
      exprLabel.textContent = "";
      return;
    }
    let expr, numbers, value;
    try {
      ({ expr, numbers } = parseGeneral(text));
      value = safeEval(expr);
    } catch (e) {
      // 出错时统计卡和算式行也要清掉，别留着上一组输入的旧数据
      [cardCnt, cardSum, cardAvg, cardMm].forEach((c) => c.setValue("--"));
      exprLabel.textContent = "";
      const msg = e && e.message;
      if (msg === "ZeroDivisionError") cardResult.setValue("除数不能为 0");
      else if (msg === "算式不完整，请检查运算符") cardResult.setValue(msg);
      else if (msg === "ParseError") cardResult.setValue("算式写法有误，请检查括号与运算符");
      else cardResult.setValue("无法识别，请检查输入");
      return;
    }
    const total = numbers.reduce((s, v) => s + v, 0);
    // 理论上表达式能算出来就至少有一个数字；这里仍然不假设，避免空数组让 reduce 抛异常
    const max = numbers.length ? Math.max(...numbers) : null;
    const min = numbers.length ? Math.min(...numbers) : null;
    cardResult.setValue(showNum(value));
    cardCnt.setValue(String(numbers.length));
    cardSum.setValue(showNum(total));
    cardAvg.setValue(numbers.length ? showNum(total / numbers.length) : "--");
    cardMm.setValue(max == null ? "--" : `${showNum(max)} / ${showNum(min)}`);
    exprLabel.textContent = "算式：" + expr.replaceAll("*", " × ").replaceAll("/", " ÷ ");
  }

  // 只存设置项；输入的算式走草稿（draft.json）自动保存
  function getState() {
    return {};
  }
  function setState() {}

  function getDraftState() {
    return { expr: textArea.value };
  }

  function setDraftState(s) {
    if (!s || typeof s !== "object") return;
    textArea.value = typeof s.expr === "string" ? s.expr : "";
    recalc();
  }

  return { build, getState, setState, getDraftState, setDraftState };
})();
