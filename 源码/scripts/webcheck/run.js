/* 无头 Chrome 回归：改名 / 导航顺序 / 迁移 / 页面基本功能 / 控制台错误 */
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const SRC = path.resolve(__dirname, "..", "..", "src");
const ROOT = path.resolve(__dirname, "..", "..", "_dev", "verify");
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";

const ERR_CATCH = `
<script>
window.__ERRS = [];
window.addEventListener("error", function (e) {
  // 带上栈的前两帧，报错时能直接定位到文件行号
  var st = e.error && e.error.stack ? String(e.error.stack).split("\\n").slice(0, 3).join(" / ") : "";
  window.__ERRS.push("error: " + e.message + (st ? "  @ " + st : ""));
});
window.addEventListener("unhandledrejection", function (e) { window.__ERRS.push("reject: " + e.reason); });
</script>
`;

// 老设置文件（含已删除的「快捷计算」+ 旧导航顺序 + 隐藏得分计算 + 没有 navVersion）
const SEED = `
<script>
window.__SEEDED__ = true;
try {
  localStorage.setItem("smartcalc.settings", JSON.stringify({
    nav: [["tax", true], ["security", true], ["income_tax", true],
          ["score", false], ["general", true], ["custom", true], ["sheet", true]],
    tax: { type: 0, rate: "9", direction: 0 },
    sheet: { rows: 3, cols: 2, align: "left" }
  }));
} catch (e) {}
</script>
`;

const TEST = fs.readFileSync(path.join(__dirname, "test.js"), "utf8");

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name);
    const b = path.join(to, e.name);
    if (e.isDirectory()) copyDir(a, b);
    else fs.copyFileSync(a, b);
  }
}

function prepare(name, seed) {
  const dir = path.join(ROOT, name);
  fs.rmSync(dir, { recursive: true, force: true });
  copyDir(SRC, dir);
  const idx = path.join(dir, "index.html");
  let html = fs.readFileSync(idx, "utf8");
  html = html.replace("</head>", ERR_CATCH + (seed ? SEED : "") + "</head>");
  html = html.replace("</body>", "<script>" + TEST + "</script>\n</body>");
  fs.writeFileSync(idx, html);
  return dir;
}

function run(dir, label) {
  const profile = path.join(ROOT, "profile-" + label);
  try {
    fs.rmSync(profile, { recursive: true, force: true });
  } catch (e) {}
  let out;
  try {
    out = execFileSync(
      CHROME,
      [
        "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
        "--disable-extensions", "--allow-file-access-from-files",
        "--user-data-dir=" + profile,
        // 断言变多后所有 await sleep 的累计虚拟时间也变长；预算不够会在测试跑完前就 dump，
        // 表现为「没拿到测试输出」。加断言时留一截余量。
        "--virtual-time-budget=26000",
        "--dump-dom",
        "file:///" + dir + "/index.html",
      ],
      {
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 60000,
      }
    );
  } catch (e) {
    return "!! Chrome 运行失败或超时：" + (e && e.message ? e.message : e);
  }
  const m = /<pre id="testout">([\s\S]*?)<\/pre>/.exec(out);
  if (!m) return "!! 没拿到测试输出（页面可能没跑起来）\n" + out.slice(0, 1500);
  const body = m[1].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/&quot;/g, '"');
  return body;
}

const results = [];
results.push("========== 场景 A：老设置文件（旧顺序 + 隐藏得分计算，无 navVersion）==========");
results.push(run(prepare("caseA", true), "A"));
results.push("");
results.push("========== 场景 B：全新安装（无设置文件）==========");
results.push(run(prepare("caseB", false), "B"));

console.log(results.join("\n"));
