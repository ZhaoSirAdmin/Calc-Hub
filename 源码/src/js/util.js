/* 工具函数：格式化、数值解析、安全表达式求值、DOM 助手 */
"use strict";

window.App = window.App || {};

App.util = (function () {
  /** 与 Python float() 更接近的数值转换：空值/空串 → NaN（调用方按非法处理） */
  function toNumber(v) {
    if (v === null || v === undefined) return NaN;
    if (typeof v === "string") {
      const t = v.trim();
      return t ? Number(t) : NaN;
    }
    return Number(v);
  }

  /** 金额格式化：12345.6 -> "12,345.60"（对应 Python 版 fmt） */
  function fmt(v, nd = 2) {
    const n = toNumber(v);
    if (!isFinite(n)) return "--";
    const fixed = n.toFixed(nd);
    // 四舍五入后是 0 的小负数（-0.001 → "-0.00"）不要带负号
    const neg = fixed.startsWith("-") && Number(fixed) !== 0;
    const body = fixed.startsWith("-") ? fixed.slice(1) : fixed;
    const [int, dec] = body.split(".");
    const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return (neg ? "-" : "") + grouped + (dec ? "." + dec : "");
  }

  /** 对应 Python format(v, ".{p}g")：最多 p 位有效数字并去掉多余的 0 */
  function fmtG(v, p = 6) {
    const n = toNumber(v);
    if (!isFinite(n)) return "--";
    return String(Number(n.toPrecision(p)));
  }

  /** 四舍五入到 nd 位小数；数值过大时直接返回原值（避免 n×10^nd 溢出丢精度） */
  function roundTo(v, nd) {
    const n = Number(v);
    if (!isFinite(n) || Math.abs(n) >= 1e15) return n;
    return Number(n.toFixed(nd));
  }

  /** 全精度显示（自定义计算用）：整数值不带浮点尾巴（对应 show_num） */
  function showNum(v) {
    const n = roundTo(v, 12);
    if (!isFinite(n)) return String(v);
    if (Number.isInteger(n)) return String(n);
    return String(Number(n.toPrecision(12)));
  }

  /** 对应 Python format(v, ".10g")（自定义计算 / 扩展计算显示用） */
  function numStr(v) {
    const n = Number(v);
    if (!isFinite(n)) return String(v);
    return String(Number(n.toPrecision(10)));
  }

  /** 严格解析数字：与 Python float() 行为接近，失败返回 null */
  function parseNum(text) {
    const t = String(text == null ? "" : text).trim();
    if (!t || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(t)) return null;
    const v = Number(t);
    return isFinite(v) ? v : null;
  }

  /**
   * 金额/数量解析：普通数字照旧；算式（"=50*3"、"7500+500"、"(80+20)*3"）交给 safeEval。
   * 返回 { empty } / { bad } / { value, formula }，formula 非空表示这一格填的是算式。
   */
  function parseAmount(text) {
    const raw = String(text == null ? "" : text);
    const t = raw.replace(/,/g, "").trim();
    if (!t) return { empty: true, value: 0 };
    const body = t.replace(/^=\s*/, "");
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(body)) return { value: Number(body) };
    // 只放行算式会用到的字符，别的（"abc"、"50元"）直接判非法，不进 safeEval
    if (!/^[=+\-*/^×÷()（）%\d\s.]+$/.test(body)) return { bad: true };
    try {
      const v = safeEval(body);
      if (!isFinite(v)) return { bad: true };
      return { value: v, formula: t };
    } catch (err) {
      return { bad: true };
    }
  }

  /** 解析整数，失败返回 null */
  function parseIntStrict(text) {
    const t = String(text == null ? "" : text).trim();
    if (!/^[+-]?\d+$/.test(t)) return null;
    return parseInt(t, 10);
  }

  /**
   * 安全表达式求值（对应 Python 版 safe_eval 的 AST 白名单）：
   * 仅允许数字、+ - * / ^、括号、一元正负号；% 视为除以 100；× ÷ − 先归一化。
   * 除数为 0 时抛出 Error("ZeroDivisionError")，语法错误抛 Error("ParseError")。
   * `^` 与 Excel 一致：优先级高于 × ÷、右结合（2^3^2 = 512）、负号先结合（-2^2 = 4）。
   */
  function safeEval(expr) {
    const s = String(expr)
      .replace(/×/g, "*")
      .replace(/÷/g, "/")
      .replace(/−/g, "-")
      .replace(/－/g, "-")
      .replace(/＋/g, "+")
      .replace(/／/g, "/")
      // 全角括号直接当半角用：手机上/中文输入法下打出来的就是（）
      .replace(/（/g, "(")
      .replace(/）/g, ")")
      .replace(/%/g, "/100");

    let i = 0;
    const skipWs = () => {
      while (i < s.length && /\s/.test(s[i])) i++;
    };

    function parseExpr() {
      let v = parseTerm();
      for (;;) {
        skipWs();
        const c = s[i];
        if (c === "+" || c === "-") {
          i++;
          const r = parseTerm();
          v = c === "+" ? v + r : v - r;
        } else {
          return v;
        }
      }
    }

    function parseTerm() {
      let v = parsePower();
      for (;;) {
        skipWs();
        const c = s[i];
        if (c === "*" || c === "/") {
          i++;
          const r = parsePower();
          if (c === "/") {
            if (r === 0) throw new Error("ZeroDivisionError");
            v = v / r;
          } else {
            v = v * r;
          }
        } else {
          return v;
        }
      }
    }

    /** 一元正负号先结合到数字上（-2^2 = 4，和 Excel 一样），再算右结合的 ^ */
    function parsePower() {
      skipWs();
      let sign = 1;
      for (;;) {
        const c = s[i];
        if (c === "+") {
          i++;
        } else if (c === "-") {
          sign = -sign;
          i++;
        } else {
          break;
        }
        skipWs();
      }
      let v = parseAtom();
      if (sign < 0) v = -v;
      skipWs();
      if (s[i] === "^") {
        i++;
        const e = parsePower(); // 右结合：2^3^2 = 2^(3^2)
        v = Math.pow(v, e);
        // 负数开分数次方是 NaN、溢出是 Infinity：都当成「算不出来」，别把 NaN 往下传
        if (!isFinite(v)) throw new Error("ParseError");
      }
      return v;
    }

    function parseAtom() {
      skipWs();
      const c = s[i];
      if (c === "(") {
        i++;
        const v = parseExpr();
        skipWs();
        if (s[i] !== ")") throw new Error("ParseError");
        i++;
        return v;
      }
      const m = /^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(s.slice(i));
      if (!m) throw new Error("ParseError");
      i += m[0].length;
      return Number(m[0]);
    }

    const v = parseExpr();
    skipWs();
    if (i !== s.length) throw new Error("ParseError");
    return v;
  }

  /** 创建元素快捷方式 */
  function el(tag, className, text) {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (text != null) e.textContent = text;
    return e;
  }

  /** 导出文件名用的时间戳 "YYYYMMDD_HHmm" */
  function fileStamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
  }

  let toastTimer = 0;
  /** 页面内 Toast：3 秒自动消失，不阻塞操作 */
  function toast(message, kind) {
    let box = document.getElementById("appToast");
    if (!box) {
      box = el("div", "toast");
      box.id = "appToast";
      document.body.appendChild(box);
    }
    box.textContent = message;
    box.className = "toast show" + (kind === "error" ? " err" : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      box.className = "toast";
    }, 3000);
  }

  return {
    fmt,
    fmtG,
    roundTo,
    showNum,
    numStr,
    parseNum,
    parseAmount,
    parseIntStrict,
    safeEval,
    el,
    fileStamp,
    toast,
  };
})();
