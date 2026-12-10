/* Excel 导入导出（纯前端，不引第三方库）
   导出：自己拼一个最小 xlsx（zip 用「存储」不压缩），Excel / WPS 能直接打开；
         公式用 <f> 写进单元格，同时带上算好的缓存值，打开就能看到数。
   导入：读 .xlsx（解压后解析第一个工作表）或 .csv，只取「值」——
         公式按 Excel 算好的结果读进来，不还原成公式（两边公式模型不同）。
   说明：只处理第一个工作表；合并单元格、颜色、字体等格式不保留。 */
"use strict";

App.excel = (function () {
  const enc = new TextEncoder();
  const dec = new TextDecoder("utf-8");
  const ALIGN_EXPORT = ["left", "center", "right"];

  /* ---------- CRC32（zip 需要） ---------- */
  const CRC_TABLE = (() => {
    const t = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = -1;
    for (let i = 0; i < bytes.length; i++) c = (c >>> 8) ^ CRC_TABLE[(c ^ bytes[i]) & 0xff];
    return (c ^ -1) >>> 0;
  }

  /* ---------- 列号 ---------- */
  function colName(c) {
    let s = "";
    let n = c + 1;
    while (n > 0) {
      s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  function colIndex(letters) {
    let n = 0;
    for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n - 1;
  }

  function escXml(s) {
    return String(s)
      // XML 1.0 不允许控制字符（制表/换行除外）：粘贴进来的不可见字符会让 Excel 判为损坏文件
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /* ---------- 写 zip（存储模式，不压缩） ---------- */
  function zipStore(files) {
    const chunks = [];
    const central = [];
    let offset = 0;

    for (const f of files) {
      const nameBytes = enc.encode(f.name);
      const crc = crc32(f.data);

      const local = new Uint8Array(30 + nameBytes.length);
      const dv = new DataView(local.buffer);
      dv.setUint32(0, 0x04034b50, true);
      dv.setUint16(4, 20, true);
      dv.setUint16(6, 0, true);
      dv.setUint16(8, 0, true); // 0 = 存储
      dv.setUint16(10, 0, true);
      dv.setUint16(12, 0x21, true);
      dv.setUint32(14, crc, true);
      dv.setUint32(18, f.data.length, true);
      dv.setUint32(22, f.data.length, true);
      dv.setUint16(26, nameBytes.length, true);
      dv.setUint16(28, 0, true);
      local.set(nameBytes, 30);

      chunks.push(local, f.data);

      const cen = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(cen.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, 0, true);
      cv.setUint16(14, 0x21, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, f.data.length, true);
      cv.setUint32(24, f.data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint32(42, offset, true);
      cen.set(nameBytes, 46);
      central.push(cen);

      offset += local.length + f.data.length;
    }

    const centralSize = central.reduce((s, c) => s + c.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);

    const out = new Uint8Array(offset + centralSize + 22);
    let p = 0;
    for (const c of chunks) {
      out.set(c, p);
      p += c.length;
    }
    for (const c of central) {
      out.set(c, p);
      p += c.length;
    }
    out.set(eocd, p);
    return out;
  }

  /* ---------- 读 zip ---------- */
  async function unzip(buf) {
    const u8 = new Uint8Array(buf);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (u8.length < 22) throw new Error("不是有效的 xlsx 文件（文件内容太少）");

    let eocd = -1;
    const minStart = Math.max(0, u8.length - 66000);
    for (let i = u8.length - 22; i >= minStart; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error("不是有效的 xlsx 文件（找不到 zip 结构）");

    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const entries = {};
    for (let i = 0; i < count; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nameLen = dv.getUint16(p + 28, true);
      const extraLen = dv.getUint16(p + 30, true);
      const commentLen = dv.getUint16(p + 32, true);
      const localOff = dv.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nameLen));

      const lNameLen = dv.getUint16(localOff + 26, true);
      const lExtraLen = dv.getUint16(localOff + 28, true);
      const start = localOff + 30 + lNameLen + lExtraLen;
      entries[name] = { method, raw: u8.subarray(start, start + csize) };
      p += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  }

  async function readEntryText(entry) {
    if (!entry) return "";
    if (entry.method === 0) return dec.decode(entry.raw);
    if (typeof DecompressionStream === "undefined") {
      throw new Error("当前环境不支持解压 xlsx，请在 Excel 里另存为 CSV 再导入");
    }
    const stream = new Blob([entry.raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    const out = await new Response(stream).arrayBuffer();
    return dec.decode(out);
  }

  /* ---------- 解析 xlsx ---------- */
  function textOf(el) {
    if (!el) return "";
    const ts = el.getElementsByTagName("t");
    if (!ts.length) return el.textContent || "";
    let s = "";
    for (let i = 0; i < ts.length; i++) s += ts[i].textContent || "";
    return s;
  }

  function parseSharedStrings(xml) {
    if (!xml) return [];
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    const sis = doc.getElementsByTagName("si");
    const out = [];
    for (let i = 0; i < sis.length; i++) out.push(textOf(sis[i]));
    return out;
  }

  /** 解析工作表 XML，返回 [行][列] 的字符串矩阵（按真实行号/列号摆放） */
  function parseSheet(xml, shared) {
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    const rowsEls = doc.getElementsByTagName("row");
    const grid = [];
    for (let i = 0; i < rowsEls.length; i++) {
      const rowEl = rowsEls[i];
      const rIdxRaw = parseInt(rowEl.getAttribute("r"), 10);
      const rIdx = Number.isInteger(rIdxRaw) ? rIdxRaw - 1 : i;
      const cells = rowEl.getElementsByTagName("c");
      const line = [];
      for (let j = 0; j < cells.length; j++) {
        const c = cells[j];
        const ref = c.getAttribute("r") || "";
        const letters = (ref.match(/^[A-Za-z]+/) || [""])[0];
        const cIdx = letters ? colIndex(letters) : j;
        const t = c.getAttribute("t") || "n";
        let val = "";
        if (t === "inlineStr") {
          val = textOf(c.getElementsByTagName("is")[0]);
        } else {
          const vEl = c.getElementsByTagName("v")[0];
          const raw = vEl ? vEl.textContent || "" : "";
          if (t === "s") val = shared[parseInt(raw, 10)] || "";
          else if (t === "b") val = raw === "1" ? "TRUE" : "FALSE";
          else val = raw;
        }
        if (val !== "") line[cIdx] = val;
      }
      if (line.length) grid[rIdx] = line;
    }
    // 补齐空洞行
    const rows = [];
    for (let r = 0; r < grid.length; r++) rows.push(grid[r] || []);
    return rows;
  }

  /** 读 xlsx Buffer → 字符串矩阵 */
  async function readXlsx(buf) {
    const entries = await unzip(buf);
    const shared = parseSharedStrings(await readEntryText(entries["xl/sharedStrings.xml"]));

    // 找第一个工作表的实际路径（workbook.xml.rels 里 Target 可能是 worksheets/sheet1.xml）
    let sheetPath = "xl/worksheets/sheet1.xml";
    const relsXml = await readEntryText(entries["xl/_rels/workbook.xml.rels"]);
    if (relsXml) {
      const relsDoc = new DOMParser().parseFromString(relsXml, "application/xml");
      const rels = relsDoc.getElementsByTagName("Relationship");
      for (let i = 0; i < rels.length; i++) {
        const type = rels[i].getAttribute("Type") || "";
        if (type.indexOf("/worksheet") >= 0) {
          const target = rels[i].getAttribute("Target") || "";
          if (target) {
            sheetPath = target.startsWith("/") ? target.slice(1) : "xl/" + target.replace(/^\.\//, "");
            break;
          }
        }
      }
    }
    const xml = await readEntryText(entries[sheetPath]) || await readEntryText(entries["xl/worksheets/sheet1.xml"]);
    if (!xml) throw new Error("文件里没有找到工作表");
    return parseSheet(xml, shared);
  }

  /* ---------- 解析 csv ---------- */
  function readCsv(text) {
    const t = String(text).replace(/^\uFEFF/, ""); // 去掉 Excel 加的 BOM
    const rows = [];
    let row = [];
    let field = "";
    let inQ = false;
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (inQ) {
        if (ch === '"') {
          if (t[i + 1] === '"') {
            field += '"';
            i += 1;
          } else inQ = false;
        } else field += ch;
      } else if (ch === '"') {
        inQ = true;
      } else if (ch === ",") {
        row.push(field);
        field = "";
      } else if (ch === "\n") {
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else if (ch !== "\r") {
        field += ch;
      }
    }
    if (field !== "" || row.length) {
      row.push(field);
      rows.push(row);
    }
    return rows;
  }

  /* ---------- 生成 xlsx ---------- */
  // 中文函数名换成 Excel 认的英文名（只换紧跟左括号的）
  const FN_MAP = {
    求和: "SUM",
    合计: "SUM",
    总和: "SUM",
    相加: "SUM",
    加总: "SUM",
    平均: "AVERAGE",
    平均值: "AVERAGE",
    均值: "AVERAGE",
    最大: "MAX",
    最大值: "MAX",
    最小: "MIN",
    最小值: "MIN",
    计数: "COUNT",
    个数: "COUNT",
  };

  /** 把程序里的公式原文变成 Excel 能认的写法 */
  function toExcelFormula(raw) {
    let f = String(raw)
      .trim()
      .replace(/^[=＝]/, "");
    f = f
      .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
      .replace(/[×✕]/g, "*")
      .replace(/[÷]/g, "/")
      .replace(/[−–—]/g, "-");
    f = f.replace(/([A-Za-z\u4e00-\u9fff]{1,10})(\s*)\(/g, (m, name, sp) => {
      const mapped = FN_MAP[name] || name.toUpperCase();
      return mapped + sp + "(";
    });
    return f;
  }

  /**
   * cells: [行][列]，每格是 { text, formula, num, style } 或 null
   *   formula: 公式原文（含 =），有它就写成 Excel 公式
   *   num: 数值（公式格子传算好的结果，普通数字格子也传）
   *   text: 文字
   *   style: 可选，覆盖默认样式编号（见 tableStylesXml / alignStylesXml）
   *   merge: 可选，向右合并几列（2 起生效）
   *   ht:    可选，所在行行高（同一行取第一个带 ht 的格子）
   * opts.tableStyle: true 时所有格子默认套「居中 + 细边框」（测算表这类要带框的导出）
   * opts.align: "left" / "center" / "right"，按整表对齐导出（扩展计算用，和屏幕一致）
   */
  function buildXlsx(cells, sheetName, opts) {
    const options = opts || {};
    const alignOnly = !options.tableStyle && ALIGN_EXPORT.includes(options.align);
    const baseStyle = options.tableStyle || alignOnly ? 1 : 0;
    let usedStyle = false;
    const rowsXml = [];
    const merges = [];
    for (let r = 0; r < cells.length; r++) {
      const line = cells[r] || [];
      const parts = [];
      let rowHt = null;
      for (let c = 0; c < line.length; c++) {
        const cell = line[c];
        if (!cell) continue;
        const ref = colName(c) + (r + 1);
        const s = cell.style != null ? cell.style : baseStyle;
        const sAttr = s ? ` s="${s}"` : "";
        if (s) usedStyle = true;
        if (rowHt == null && cell.ht) rowHt = cell.ht;
        if (cell.merge && cell.merge > 1) {
          merges.push(`${ref}:${colName(c + cell.merge - 1)}${r + 1}`);
        }
        if (cell.formula) {
          const f = toExcelFormula(cell.formula);
          const v = cell.num != null && isFinite(cell.num) ? `<v>${cell.num}</v>` : "";
          parts.push(`<c r="${ref}"${sAttr}><f>${escXml(f)}</f>${v}</c>`);
        } else if (cell.num != null && isFinite(cell.num)) {
          parts.push(`<c r="${ref}"${sAttr}><v>${cell.num}</v></c>`);
        } else if (cell.text) {
          parts.push(`<c r="${ref}"${sAttr} t="inlineStr"><is><t xml:space="preserve">${escXml(cell.text)}</t></is></c>`);
        } else if (s) {
          // 只有样式的空格子：保留边框，避免合计行/空列出现断框
          parts.push(`<c r="${ref}"${sAttr}/>`);
        }
      }
      const htAttr = rowHt ? ` ht="${rowHt}" customHeight="1"` : "";
      if (parts.length) rowsXml.push(`<row r="${r + 1}"${htAttr}>${parts.join("")}</row>`);
    }

    const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const pkgRel = "http://schemas.openxmlformats.org/package/2006/relationships";
    const safeName = escXml(sheetName || "Sheet1");

    const files = [
      {
        name: "[Content_Types].xml",
        data: head +
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
          '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
          (usedStyle
            ? '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
            : "") +
          "</Types>",
      },
      {
        name: "_rels/.rels",
        data: head +
          `<Relationships xmlns="${pkgRel}">` +
          `<Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/>` +
          "</Relationships>",
      },
      {
        name: "xl/workbook.xml",
        data: head +
          `<workbook xmlns="${ns}" xmlns:r="${rel}">` +
          `<sheets><sheet name="${safeName}" sheetId="1" r:id="rId1"/></sheets>` +
          "</workbook>",
      },
      {
        name: "xl/_rels/workbook.xml.rels",
        data: head +
          `<Relationships xmlns="${pkgRel}">` +
          `<Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/>` +
          (usedStyle
            ? `<Relationship Id="rId2" Type="${rel}/styles" Target="styles.xml"/>`
            : "") +
          "</Relationships>",
      },
      {
        name: "xl/worksheets/sheet1.xml",
        data: head +
          `<worksheet xmlns="${ns}">` +
          // 测算表列宽：A 列放岗位 / 项目名（长），B 列数字，其余等宽；不加列宽时长句会挤成一列长条
          (options.tableStyle
            ? '<cols><col min="1" max="1" width="32" customWidth="1"/><col min="2" max="2" width="12" customWidth="1"/><col min="3" max="30" width="16" customWidth="1"/></cols>'
            : "") +
          `<sheetData>${rowsXml.join("")}</sheetData>` +
          (merges.length
            ? `<mergeCells count="${merges.length}">${merges
                .map((m) => `<mergeCell ref="${m}"/>`)
                .join("")}</mergeCells>`
            : "") +
          "</worksheet>",
      },
    ];

    if (usedStyle) {
      files.push({
        name: "xl/styles.xml",
        data: head + (alignOnly ? alignStylesXml(ns, options.align) : tableStylesXml(ns)),
      });
    }

    return zipStore(files.map((f) => ({ name: f.name, data: enc.encode(f.data) })));
  }

  /** 整表对齐用的样式表（不加边框）：1 = 按指定水平对齐 + 自动折行 */
  function alignStylesXml(ns, align) {
    return (
      `<styleSheet xmlns="${ns}">` +
      '<fonts count="1"><font><sz val="11"/><color theme="1"/><name val="等线"/><family val="2"/></font></fonts>' +
      '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="2">' +
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
      `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="${align}" vertical="center" wrapText="1"/></xf>` +
      "</cellXfs>" +
      '<cellStyles count="1"><cellStyle name="常规" xfId="0" builtinId="0"/></cellStyles>' +
      "</styleSheet>"
    );
  }

  /**
   * 测算表用的单元格样式表：
   *   1 = 水平/垂直居中 + 细边框（数据区默认，数字不折行）
   *   2 = 居中、无边框、自动折行（标题、说明这类长文本行）
   *   3 = 居中 + 细边框 + 加粗（表头、合计行）
   *   4 = 左对齐、无边框、自动折行（公式、注释这类长段落）
   *   5 = 金额（#,##0.00）+ 居中含框
   *   6 = 整数（0）+ 居中含框（人数、月数）
   *   7 = 加粗金额 + 居中含框（合计行）
   *   8 = 加粗整数 + 居中含框（合计人数）
   *   9 = 小数（0.00##）+ 居中含框（百分比这类小数值）
   *   10 = 加粗 + 细边框 + 左对齐（跨列的分组条）
   */
  function tableStylesXml(ns) {
    const border = (style) =>
      `<border>` +
      ["left", "right", "top", "bottom"]
        .map((side) =>
          style
            ? `<${side} style="${style}"><color rgb="FF666666"/></${side}>`
            : `<${side}/>`
        )
        .join("") +
      `<diagonal/></border>`;
    const xf = (fontId, borderId, wrap, align, numFmt) =>
      `<xf numFmtId="${numFmt || 0}" fontId="${fontId}" fillId="0" borderId="${borderId}" xfId="0"` +
      (fontId ? ' applyFont="1"' : "") +
      (borderId ? ' applyBorder="1"' : "") +
      (numFmt ? ' applyNumberFormat="1"' : "") +
      ' applyAlignment="1"' +
      `><alignment horizontal="${align || "center"}" vertical="center"${wrap ? ' wrapText="1"' : ""}/></xf>`;

    return (
      `<styleSheet xmlns="${ns}">` +
      '<numFmts count="1"><numFmt numFmtId="164" formatCode="0.00##"/></numFmts>' +
      '<fonts count="2">' +
      '<font><sz val="11"/><color theme="1"/><name val="等线"/><family val="2"/></font>' +
      '<font><b/><sz val="11"/><color theme="1"/><name val="等线"/><family val="2"/></font>' +
      "</fonts>" +
      '<fills count="2">' +
      '<fill><patternFill patternType="none"/></fill>' +
      '<fill><patternFill patternType="gray125"/></fill>' +
      "</fills>" +
      '<borders count="2">' +
      border("") +
      border("thin") +
      "</borders>" +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="11">' +
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
      xf(0, 1, false) +
      xf(0, 0, true) +
      xf(1, 1, false) +
      xf(0, 0, true, "left") +
      xf(0, 1, false, "center", 4) +
      xf(0, 1, false, "center", 1) +
      xf(1, 1, false, "center", 4) +
      xf(1, 1, false, "center", 1) +
      xf(0, 1, false, "center", 164) +
      xf(1, 1, false, "left") +
      "</cellXfs>" +
      '<cellStyles count="1"><cellStyle name="常规" xfId="0" builtinId="0"/></cellStyles>' +
      "</styleSheet>"
    );
  }

  /* ---------- 对外 ---------- */
  /** 按扩展名读文件 → 字符串矩阵 */
  async function readFile(file) {
    const name = (file.name || "").toLowerCase();
    if (name.endsWith(".csv") || name.endsWith(".txt")) {
      const text = await file.text();
      return readCsv(text);
    }
    if (name.endsWith(".xlsx")) {
      const buf = await file.arrayBuffer();
      return readXlsx(buf);
    }
    if (name.endsWith(".xls")) {
      throw new Error("不支持老式 .xls，请在 Excel 里另存为 .xlsx 或 .csv");
    }
    throw new Error("只支持 .xlsx 和 .csv 文件");
  }

  return { buildXlsx, readFile, readCsv, readXlsx };
})();
