/* 通用组件：分段控件、结果卡片、输入行、税率选择器、运算符选择（对应 Python 版 common.py） */
"use strict";

App.components = (function () {
  const el = App.util.el;

  /** iOS 风格分段控件 */
  function Segmented(items, onChange) {
    const root = el("div", "seg");
    let idx = 0;
    const btns = items.map((text, i) => {
      const b = el("button", "seg-btn", text);
      b.type = "button";
      b.addEventListener("click", () => setIndex(i, true));
      root.appendChild(b);
      return b;
    });
    function setIndex(i, emit = false) {
      // 下标越界（如设置文件被改坏）时回退到第一项，避免所有按钮都不高亮
      idx = Number.isInteger(i) && i >= 0 && i < btns.length ? i : 0;
      btns.forEach((b, j) => b.classList.toggle("active", j === idx));
      if (emit && onChange) onChange(idx);
    }
    if (btns.length) btns[0].classList.add("active");
    return { el: root, index: () => idx, setIndex };
  }

  /** 圆角结果卡片：标题 + 数值（数值颜色跟随 accent） */
  function ResultCard(title, accent = "var(--text-bright)") {
    const root = el("div", "card");
    const titleEl = el("div", "card-title", title);
    const valueEl = el("div", "card-value", "--");
    valueEl.style.color = accent;
    root.append(titleEl, valueEl);
    return {
      el: root,
      setValue(text) {
        valueEl.textContent = text;
      },
      setTitle(text) {
        titleEl.textContent = text;
      },
    };
  }

  /** 左侧标题 + 右侧输入框的一行 */
  function InputRow(title, placeholder = "", suffix = "") {
    const root = el("div", "row");
    const lab = el("span", "row-title", title);
    const spacer = el("div", "spacer");
    const input = el("input", "input");
    input.type = "text";
    input.placeholder = placeholder;
    root.append(lab, spacer, input);
    if (suffix) root.appendChild(el("span", "suffix", suffix));
    return {
      el: root,
      input,
      onInput(fn) {
        input.addEventListener("input", fn);
      },
      text: () => input.value,
      value: () => App.util.parseNum(input.value),
      setText: (t) => {
        input.value = t;
      },
    };
  }

  const OPS = [
    ["+", "+"],
    ["−", "-"],
    ["×", "*"],
    ["÷", "/"],
  ];

  /** 加减乘除运算符选择：一组药丸按钮，单选 */
  function OperatorPicker(onChange) {
    const root = el("div", "pills");
    let cur = 0;
    const pills = OPS.map(([sym], i) => {
      const p = el("button", "pill", sym);
      p.type = "button";
      p.addEventListener("click", () => {
        cur = i;
        sync();
        if (onChange) onChange();
      });
      root.appendChild(p);
      return p;
    });
    function sync() {
      pills.forEach((p, i) => p.classList.toggle("active", i === cur));
    }
    sync();
    return {
      el: root,
      op: () => OPS[cur][0],
      code: () => OPS[cur][1],
    };
  }

  /** 税率选择：预设药丸按钮 + 自定义输入 */
  function RatePicker(presets, title, onChange) {
    const root = el("div", "rate-picker");
    const pillRow = el("div", "pills");
    const row = el("div", "row");
    const lab = el("span", "row-title", title);
    const spacer = el("div", "spacer");
    const input = el("input", "input");
    input.type = "text";
    input.placeholder = "输入税率，如 13";
    const pct = el("span", "suffix", "%");
    row.append(lab, spacer, input, pct);
    root.append(pillRow, row);

    let presetList = (presets || []).slice();
    let pills = [];
    let customPill = null;

    function rate() {
      return App.util.parseNum(input.value);
    }

    function syncPills() {
      const v = rate();
      let matched = false;
      pills.forEach((p, i) => {
        const on = v !== null && Math.abs(v - presetList[i]) < 1e-9;
        p.classList.toggle("active", on);
        matched = matched || on;
      });
      if (customPill) {
        customPill.classList.toggle("active", !!input.value.trim() && !matched);
      }
    }

    function buildPills() {
      pillRow.textContent = "";
      pills = presetList.map((r) => {
        const p = el("button", "pill", App.util.fmtG(r) + "%");
        p.type = "button";
        p.addEventListener("click", () => {
          input.value = String(r);
          syncPills();
          if (onChange) onChange();
        });
        pillRow.appendChild(p);
        return p;
      });
      customPill = el("button", "pill", "自定义");
      customPill.type = "button";
      customPill.addEventListener("click", () => input.focus());
      pillRow.appendChild(customPill);
      syncPills();
    }

    input.addEventListener("input", () => {
      syncPills();
      if (onChange) onChange();
    });

    buildPills();

    return {
      el: root,
      input,
      rate,
      setRateText: (t) => {
        input.value = String(t);
        syncPills();
      },
      setPresets: (presets) => {
        presetList = presets.slice();
        buildPills();
      },
    };
  }

  /** 标签 + 数字输入的小组合（评分参数、计税参数用） */
  function ParamInput(label, defaultValue = "") {
    const root = el("div", "param");
    const lab = el("span", "row-title", label);
    const input = el("input", "input");
    input.type = "text";
    input.value = defaultValue;
    root.append(lab, input);
    return { el: root, input, labelEl: lab };
  }

  return { Segmented, ResultCard, InputRow, OperatorPicker, RatePicker, ParamInput };
})();
