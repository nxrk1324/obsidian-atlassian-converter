// Obsidian -> ADF converter core (POC, dependency-free).
// Designed to be ported into an Obsidian plugin: pure functions, no Node APIs
// except the optional vault reader injected by the caller.
let createHash; try { ({ createHash } = require("node:crypto")); } catch (e) { createHash = null; }

const sha256 = (data) => {
  if (createHash) return createHash("sha256").update(data).digest("hex");
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  const s = typeof data === "string" ? data : Buffer.from(data).toString("latin1");
  for (let i = 0; i < s.length; i++) { h1 = Math.imul(h1 ^ s.charCodeAt(i), 0x01000193) >>> 0; h2 = Math.imul(h2 + s.charCodeAt(i), 31) >>> 0; }
  return (h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0")).repeat(4);
};

const PANEL_MAP = {
  note: "note", info: "info", important: "info", abstract: "info", todo: "info",
  tip: "success", success: "success", check: "success", done: "success",
  warning: "warning", caution: "error", danger: "error", error: "error", bug: "error",
  question: "note", example: "note", quote: "note",
};
const KNOWN_LANGS = new Set(["python","javascript","typescript","java","c","cpp","csharp","go","rust","sql","bash","shell","json","yaml","html","css","xml","markdown","text","kotlin","swift","php","ruby"]);

function textNode(text, marks = []) {
  const n = { type: "text", text };
  if (marks.length) n.marks = marks;
  return n;
}
function para(content) { return { type: "paragraph", content }; }

// ---------- inline parsing ----------
const INLINE_PATTERNS = [
  ["htmlbr", /<br\s*\/?>/i],
  ["code", /`([^`]+)`/],
  ["wikilink", /\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]/],
  ["extimage", /!\[([^\]]*)\]\((https?:[^)\s]+)\)/],
  ["link", /\[([^\]]+)\]\(([^)\s]+)\)/],
  ["footnote", /\[\^([^\]]+)\]/],
  ["bold", /\*\*([^*]+)\*\*|__([^_]+)__/],
  ["strike", /~~([^~]+)~~/],
  ["highlight", /==([^=]+)==/],
  ["italic", /\*([^*]+)\*|_([^_]+)_/],
  ["math", /\$([^$\n]+)\$/],
  ["issuekey", /\b([A-Z][A-Z0-9]+-\d+)\b/],
  ["tag", /(^|\s)#([\p{L}\p{N}_/-]+)/u],
];


// Symbols that break table/wiki formats are swapped for safe fullwidth
// equivalents, and every swap is reported (never silent).
function sanitizeText(text, ctx) {
  let out = text;
  const swap = (re, replacement, label) => {
    if (re.test(out)) {
      ctx.report.push({ severity: "yellow", line: ctx.line, kind: "symbol-replaced", message: `${label} 已自動換成安全符號` });
      out = out.replace(re, replacement);
    }
  };
  swap(/\|/g, "｜", "直線符號 |");
  swap(/\{([A-Za-z][\w-]*)(:[^}]*)?\}/g, "｛$1$2｝", "巨集式 {…}");
  swap(/<\/?[A-Za-z][^>]*>/g, "", "HTML 標籤");
  out = out.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  return out;
}

function parseInline(text, ctx, marks = []) {
  const out = [];
  let rest = text;
  while (rest.length) {
    let best = null;
    for (const [kind, re] of INLINE_PATTERNS) {
      const m = rest.match(re);
      if (m && (best === null || m.index < best.m.index)) best = { kind, m };
    }
    if (!best) { out.push(textNode(sanitizeText(rest, ctx), marks)); break; }
    const { kind, m } = best;
    if (m.index > 0) out.push(textNode(sanitizeText(rest.slice(0, m.index), ctx), marks));
    rest = rest.slice(m.index + m[0].length);
    const withMark = (mark) => [...marks, mark];
    switch (kind) {
      case "htmlbr": out.push({ type: "hardBreak" }); break;
      case "code": out.push(textNode(m[1], withMark({ type: "code" }))); break;
      case "bold": out.push(...parseInline(m[1] ?? m[2], ctx, withMark({ type: "strong" }))); break;
      case "italic": out.push(...parseInline(m[1] ?? m[2], ctx, withMark({ type: "em" }))); break;
      case "strike": out.push(...parseInline(m[1], ctx, withMark({ type: "strike" }))); break;
      case "highlight":
        ctx.report.push({ severity: "yellow", line: ctx.line, kind: "highlight", message: "==highlight== 轉為背景色標記，目標欄位是否支援待實測" });
        out.push(...parseInline(m[1], ctx, withMark({ type: "backgroundColor", attrs: { color: "#fff3a3" } })));
        break;
      case "link":
        out.push(...parseInline(m[1], ctx, withMark({ type: "link", attrs: { href: m[2] } })));
        break;
      case "extimage":
        ctx.report.push({ severity: "yellow", line: ctx.line, kind: "external-image", message: `外部圖片 ${m[2]} 以 external media 嵌入，顯示效果待實測` });
        out.push(textNode(m[1] || m[2], withMark({ type: "link", attrs: { href: m[2] } })));
        break;
      case "footnote":
        out.push(textNode(`[${m[1]}]`, withMark({ type: "subsup", attrs: { type: "sup" } })));
        break;
      case "math":
        ctx.report.push({ severity: "yellow", line: ctx.line, kind: "math", message: `數學式 $${m[1]}$ 保留原文，正式版渲染成圖` });
        out.push(textNode(`$${m[1]}$`, marks));
        break;
      case "issuekey":
        out.push(textNode(m[1], withMark({ type: "link", attrs: { href: `${ctx.mapping.site}/browse/${m[1]}` } })));
        break;
      case "tag":
        if (m[1]) out.push(textNode(m[1], marks));
        ctx.report.push({ severity: "yellow", line: ctx.line, kind: "tag", message: `#${m[2]} 保留為文字，正式版對應 labels` });
        out.push(textNode(`#${m[2]}`, marks));
        break;
      case "wikilink": {
        const [, target, heading, alias] = m;
        const label = alias ?? (heading ? `${target}#${heading}` : target);
        const entry = ctx.mapping.notes?.[target.trim()];
        if (!entry) {
          ctx.report.push({ severity: "yellow", line: ctx.line, kind: "wikilink-unresolved", message: `[[${target}]] 無 mapping，降級為純文字「${label}」` });
          out.push(textNode(label, marks));
        } else {
          let href = ctx.profile === "confluence" ? entry.confluence_url : entry.jira_url;
          if (heading) {
            if (ctx.profile === "confluence") href += `#${encodeURIComponent(heading.trim())}`;
            else ctx.report.push({ severity: "yellow", line: ctx.line, kind: "wikilink-anchor", message: `[[${target}#${heading}]] Jira 無段落錨點，連到目標本身` });
          }
          out.push(textNode(label, withMark({ type: "link", attrs: { href } })));
        }
        break;
      }
    }
  }
  return out.filter((n) => n.text !== "");
}

// ---------- block parsing ----------
function splitTableRow(line) {
  const cells = [];
  let cur = "";
  const s = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && s[i + 1] === "|") { cur += "|"; i++; }
    else if (s[i] === "|") { cells.push(cur.trim()); cur = ""; }
    else cur += s[i];
  }
  cells.push(cur.trim());
  return cells;
}

function convertNote(markdown, opts) {
  // opts: { profile: 'jira'|'confluence', mapping, readVaultFile(name)->{path,bytes}|null, resolveAttachment(name)->{path,bytes,width,height}|null }
  const ctx = { ...opts, report: [], attachments: new Map(), line: 0 };
  const lines = markdown.split(/\r?\n/);
  const blocks = [];
  const footnotes = [];
  let i = 0;

  // frontmatter
  if (lines[0]?.trim() === "---") {
    const end = lines.indexOf("---", 1);
    if (end > 0) {
      const fm = lines.slice(1, end).join("\n");
      ctx.frontmatter = fm;
      ctx.report.push({ severity: "green", line: 1, kind: "frontmatter", message: "frontmatter 不進內文，mapping 欄位保留" });
      i = end + 1;
    }
  }

  const inline = (t, line) => parseInline(t, { ...ctx, line });

  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.trim();
    const lineNo = i + 1;
    if (!line) { i++; continue; }

    const footDef = line.match(/^\[\^([^\]]+)\]:\s*(.*)$/);
    if (footDef) { footnotes.push({ id: footDef[1], text: footDef[2], line: lineNo }); i++; continue; }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      blocks.push({ type: "heading", attrs: { level: heading[1].length }, content: inline(heading[2], lineNo) });
      i++; continue;
    }
    if (/^(-{3,}|\*{3,})$/.test(line)) { blocks.push({ type: "rule" }); i++; continue; }

    const fence = line.match(/^```(\S*)\s*$/);
    if (fence) {
      const lang = fence[1].toLowerCase();
      const buf = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i].trim())) buf.push(lines[i++]);
      i++;
      if (lang === "dataview") ctx.report.push({ severity: "red", line: lineNo, kind: "dataview", message: "Dataview 查詢未執行，保留原始碼；正式版發布當下執行成快照表格" });
      else if (lang === "mermaid" || lang === "plantuml") ctx.report.push({ severity: "yellow", line: lineNo, kind: "diagram", message: `${lang} 圖保留原始碼，正式版渲染成 SVG 附件` });
      else if (lang && !KNOWN_LANGS.has(lang)) ctx.report.push({ severity: "yellow", line: lineNo, kind: "code-lang", message: `程式語言 ${lang} 不在已知清單，降級為無語言 code block` });
      const node = { type: "codeBlock", content: [textNode(buf.join("\n"))] };
      if (KNOWN_LANGS.has(lang)) node.attrs = { language: lang };
      blocks.push(node);
      continue;
    }

    const embed = line.match(/^!\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/);
    if (embed) {
      const [, name, param] = embed;
      if (/\.(png|jpe?g|gif|webp|svg)$/i.test(name)) {
        const att = opts.resolveAttachment?.(name.trim());
        if (!att) {
          ctx.report.push({ severity: "red", line: lineNo, kind: "attachment-missing", message: `圖片 ${name} 在 vault 找不到，無法嵌入` });
          blocks.push(para([textNode(`[圖片遺失：${name}]`)]));
        } else {
          const hash = sha256(att.bytes);
          if (!ctx.attachments.has(hash)) ctx.attachments.set(hash, { name: name.trim(), path: att.path, bytes: att.bytes.length, sha256: hash, placeholderId: `offline-${hash.slice(0, 12)}` });
          const width = param && /^\d+$/.test(param.trim()) ? Number(param.trim()) : att.width;
          blocks.push({ type: "mediaSingle", attrs: { layout: "center" }, content: [{ type: "media", attrs: { type: "file", id: ctx.attachments.get(hash).placeholderId, collection: "", alt: name.trim(), width, height: att.height } }] });
        }
      } else {
        const target = opts.readVaultFile?.(name.trim());
        ctx.report.push({ severity: "yellow", line: lineNo, kind: "transclusion", message: `![[${name}]] 展開為快照內容＋來源標示，非即時嵌入` });
        if (target) {
          const sub = convertNote(target.text, { ...opts, _nested: true });
          ctx.report.push(...sub.report.filter((r) => r.severity !== "green"));
          for (const [h, a] of sub.attachments) if (!ctx.attachments.has(h)) ctx.attachments.set(h, a);
          const inner = [para([textNode(`嵌入自《${name.trim()}》`, [{ type: "em" }])]), ...sub.adf.content];
          if (ctx.profile === "confluence") blocks.push({ type: "expand", attrs: { title: `嵌入：${name.trim()}` }, content: inner });
          else blocks.push({ type: "panel", attrs: { panelType: "info" }, content: inner });
        } else {
          ctx.report.push({ severity: "red", line: lineNo, kind: "transclusion-missing", message: `嵌入目標 ${name} 找不到` });
          blocks.push(para([textNode(`[嵌入遺失：${name}]`)]));
        }
      }
      i++; continue;
    }

    const extImg = line.match(/^!\[([^\]]*)\]\((https?:[^)\s]+)\)$/);
    if (extImg) {
      ctx.report.push({ severity: "yellow", line: lineNo, kind: "external-image", message: `外部圖片 ${extImg[2]} 以 external media 嵌入，顯示效果待實測` });
      blocks.push({ type: "mediaSingle", attrs: { layout: "center" }, content: [{ type: "media", attrs: { type: "external", url: extImg[2], alt: extImg[1] } }] });
      i++; continue;
    }

    if (line.startsWith(">")) {
      const buf = [];
      const startLine = lineNo;
      while (i < lines.length && lines[i].trim().startsWith(">")) buf.push(lines[i++].trim().replace(/^>\s?/, ""));
      const callout = buf[0]?.match(/^\[!(\w+)\]([+-])?\s*(.*)$/);
      if (callout) {
        const [, typeRaw, fold, title] = callout;
        const panelType = PANEL_MAP[typeRaw.toLowerCase()] ?? "info";
        if (!PANEL_MAP[typeRaw.toLowerCase()]) ctx.report.push({ severity: "yellow", line: startLine, kind: "callout-type", message: `callout 類型 ${typeRaw} 無對應 panel，降級 info` });
        const inner = [];
        if (title) inner.push(para([textNode(title, [{ type: "strong" }])]));
        const body = buf.slice(1).join(" ").trim();
        if (body) inner.push(para(inline(body, startLine)));
        if (fold === "-") {
          if (ctx.profile === "confluence") blocks.push({ type: "expand", attrs: { title: title || typeRaw }, content: inner.slice(title ? 1 : 0) });
          else { ctx.report.push({ severity: "yellow", line: startLine, kind: "callout-fold", message: "摺疊 callout 在 Jira 降級為 panel（不摺疊）" }); blocks.push({ type: "panel", attrs: { panelType }, content: inner }); }
        } else blocks.push({ type: "panel", attrs: { panelType }, content: inner });
      } else {
        blocks.push({ type: "blockquote", content: [para(inline(buf.join(" "), startLine))] });
      }
      continue;
    }

    if (line.startsWith("|") && lines[i + 1] && /^\|?[\s:|-]+\|?$/.test(lines[i + 1].trim()) && lines[i + 1].includes("-")) {
      const header = splitTableRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) rows.push(splitTableRow(lines[i++]));
      const cell = (t, isHeader) => ({ type: isHeader ? "tableHeader" : "tableCell", content: [para(inline(t, lineNo))] });
      const fixRow = (r, idx) => {
        if (r.length > header.length) {
          ctx.report.push({ severity: "yellow", line: lineNo + 2 + idx, kind: "table-overflow", message: `表格第 ${idx + 1} 列欄位過多（疑似內文含未跳脫的 |），多出欄位已併回最後一欄` });
          return [...r.slice(0, header.length - 1), r.slice(header.length - 1).join(" | ")];
        }
        if (r.length < header.length) ctx.report.push({ severity: "yellow", line: lineNo + 2 + idx, kind: "table-short", message: `表格第 ${idx + 1} 列欄位不足，已補空欄` });
        return r;
      };
      blocks.push({ type: "table", content: [
        { type: "tableRow", content: header.map((h) => cell(h, true)) },
        ...rows.map((r, idx) => { const fixed = fixRow(r, idx); return { type: "tableRow", content: header.map((_, c) => cell(fixed[c] ?? "", false)) }; }),
      ]});
      continue;
    }

    if (/^(\s*)([-*+]|\d+[.)])\s+/.test(raw)) {
      const items = [];
      while (i < lines.length && /^(\s*)([-*+]|\d+[.)])\s+/.test(lines[i])) {
        const m = lines[i].match(/^(\s*)([-*+]|(\d+)[.)])\s+(.*)$/);
        const indent = m[1].replace(/\t/g, "  ").length;
        let text = m[4];
        let kind = m[3] ? "ordered" : "bullet";
        let checked = null;
        const task = text.match(/^\[([ xX])\]\s+(.*)$/);
        if (task && kind === "bullet") { kind = "task"; checked = task[1].toLowerCase() === "x"; text = task[2]; }
        items.push({ indent, kind, checked, start: m[3] ? Number(m[3]) : null, text, line: i + 1, children: [] });
        i++;
      }
      // build tree by indent
      const roots = [];
      const stack = [];
      for (const it of items) {
        while (stack.length && stack[stack.length - 1].indent >= it.indent) stack.pop();
        if (stack.length) stack[stack.length - 1].children.push(it); else roots.push(it);
        stack.push(it);
      }
      const convertList = (siblings) => {
        const out = [];
        let run = [siblings[0]];
        const flush = () => {
          const kind = run[0].kind;
          if (kind === "task") {
            out.push({ type: "taskList", content: run.map((it) => {
              const node = { type: "taskItem", attrs: { state: it.checked ? "DONE" : "TODO" }, content: inline(it.text, it.line) };
              return node;
            })});
            for (const it of run) if (it.children.length) out.push(...convertList(it.children));
          } else {
            const node = { type: kind === "ordered" ? "orderedList" : "bulletList", content: run.map((it) => ({
              type: "listItem",
              content: [para(inline(it.text, it.line)), ...(it.children.length ? convertList(it.children) : [])],
            }))};
            if (kind === "ordered" && run[0].start && run[0].start !== 1) node.attrs = { order: run[0].start };
            out.push(node);
          }
        };
        for (let k = 1; k < siblings.length; k++) {
          if (siblings[k].kind === run[0].kind) run.push(siblings[k]);
          else { flush(); run = [siblings[k]]; }
        }
        flush();
        return out;
      };
      blocks.push(...convertList(roots));
      continue;
    }

    // paragraph: collect until blank or block start
    const buf = [raw];
    i++;
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|>|```|\||!\[\[)/.test(lines[i].trim()) && !/^(\s*)([-*+]|\d+[.)])\s+/.test(lines[i])) buf.push(lines[i++]);
    const content = [];
    buf.forEach((l, idx) => {
      const hard = / {2}$/.test(l);
      content.push(...inline(l.trim(), lineNo + idx));
      if (idx < buf.length - 1) content.push(hard ? { type: "hardBreak" } : textNode(" "));
    });
    blocks.push(para(content));
  }

  if (footnotes.length) {
    ctx.report.push({ severity: "yellow", line: footnotes[0].line, kind: "footnote", message: "footnote 轉為文末註腳區" });
    blocks.push({ type: "heading", attrs: { level: 2 }, content: [textNode("註腳")] });
    blocks.push({ type: "orderedList", content: footnotes.map((f) => ({ type: "listItem", content: [para(inline(f.text, f.line))] })) });
  }

  const adf = { version: 1, type: "doc", content: blocks };
  return { adf, report: ctx.report, attachments: [...ctx.attachments.values()], frontmatter: ctx.frontmatter ?? null, contentHash: sha256(JSON.stringify(adf)) };
}

// ---------- publish state simulation (offline H4 logic) ----------
function simulatePublish(state, { contentHash, attachmentHashes, remoteHash }) {
  // state: null | { targetId, contentHash, attachmentHashes: [] }
  if (!state) return { action: "create", upload: attachmentHashes, reason: "無 mapping，建立新目標" };
  if (remoteHash !== undefined && remoteHash !== state.contentHash)
    return { action: "conflict", upload: [], reason: "遠端已被修改，停下報告，不覆蓋" };
  const upload = attachmentHashes.filter((h) => !state.attachmentHashes.includes(h));
  return { action: "update", targetId: state.targetId, upload, reason: contentHash === state.contentHash ? "內容未變更，仍更新同一目標（冪等）" : "更新同一目標" };
}

function collectText(node, acc = []) {
  if (node.type === "text") acc.push(node.text);
  for (const c of node.content ?? []) collectText(c, acc);
  return acc;
}
function collectTypes(node, acc = new Set()) {
  acc.add(node.type);
  for (const c of node.content ?? []) collectTypes(c, acc);
  return acc;
}


// ---- Obsidian plugin glue (POC) ----
const { Plugin, PluginSettingTab, Setting, Notice, Modal, requestUrl } = require("obsidian");

const DEFAULT_SETTINGS = {
  site: "https://example.atlassian.net",
  email: "",
  apiToken: "",
  jiraProject: "",
  confluenceSpaceId: "",
  mappingJson: "{}",
};

class ReportModal extends Modal {
  constructor(app, title, lines) { super(app); this.title = title; this.lines = lines; }
  onOpen() {
    this.contentEl.createEl("h2", { text: this.title });
    const pre = this.contentEl.createEl("pre");
    pre.setText(this.lines.join("\n"));
    pre.style.whiteSpace = "pre-wrap";
  }
  onClose() { this.contentEl.empty(); }
}

module.exports = class ObsidianAtlassianConverter extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    this.addSettingTab(new ConverterSettingTab(this.app, this));
    this.addCommand({ id: "preview-report", name: "轉換預覽：遺失報告（Jira＋Confluence）", callback: () => this.previewReport() });
    this.addCommand({ id: "copy-jira-adf", name: "複製 Jira ADF", callback: () => this.copyAdf("jira") });
    this.addCommand({ id: "copy-confluence-adf", name: "複製 Confluence ADF", callback: () => this.copyAdf("confluence") });
    this.addCommand({ id: "publish-jira", name: "發布到 Jira（POC，未實測）", callback: () => this.publishJira() });
    this.addCommand({ id: "publish-confluence", name: "發布到 Confluence（POC，未實測）", callback: () => this.publishConfluence() });
  }

  mapping() {
    let notes = {};
    try { notes = JSON.parse(this.settings.mappingJson || "{}"); } catch (e) { new Notice("mapping JSON 格式錯誤，wikilink 將全部降級"); }
    return { site: this.settings.site.replace(/\/$/, ""), notes };
  }

  async convertActive(profile) {
    const file = this.app.workspace.getActiveFile();
    if (!file) { new Notice("先打開一篇筆記"); return null; }
    const markdown = await this.app.vault.read(file);
    const resolve = (name) => {
      const dest = this.app.metadataCache.getFirstLinkpathDest(name, file.path);
      return dest;
    };
    // Pre-read embedded notes and images synchronously from cache where possible.
    const embedCache = new Map();
    const attachmentCache = new Map();
    const embedNames = [...markdown.matchAll(/!\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g)].map((m) => m[1].trim());
    for (const name of embedNames) {
      const dest = resolve(name);
      if (!dest) continue;
      if (/\.(png|jpe?g|gif|webp|svg)$/i.test(name)) {
        const buf = await this.app.vault.readBinary(dest);
        attachmentCache.set(name, { path: dest.path, bytes: Buffer.from(buf) });
      } else {
        embedCache.set(name, { path: dest.path, text: await this.app.vault.read(dest) });
      }
    }
    const result = convertNote(markdown, {
      profile,
      mapping: this.mapping(),
      readVaultFile: (name) => embedCache.get(name) ?? null,
      resolveAttachment: (name) => attachmentCache.get(name) ?? null,
    });
    return { file, markdown, result };
  }

  reportLines(profile, result) {
    const counts = { green: 0, yellow: 0, red: 0 };
    for (const e of result.report) counts[e.severity]++;
    return [`${profile}：綠 ${counts.green}／黃 ${counts.yellow}／紅 ${counts.red}`,
      ...result.report.map((e) => `[${e.severity}] 第 ${e.line} 行：${e.message}`)];
  }

  async previewReport() {
    const lines = [];
    for (const profile of ["jira", "confluence"]) {
      const c = await this.convertActive(profile);
      if (!c) return;
      lines.push(...this.reportLines(profile, c.result), "");
    }
    new ReportModal(this.app, "轉換遺失報告", lines).open();
  }

  async copyAdf(profile) {
    const c = await this.convertActive(profile);
    if (!c) return;
    await navigator.clipboard.writeText(JSON.stringify(c.result.adf, null, 2));
    new Notice(`${profile} ADF 已複製（${c.result.adf.content.length} 個頂層節點）`);
  }

  authHeader() {
    return "Basic " + Buffer.from(`${this.settings.email}:${this.settings.apiToken}`).toString("base64");
  }

  guardPublish(c) {
    if (!this.settings.email || !this.settings.apiToken) { new Notice("先在設定填 Atlassian email 與 API token"); return false; }
    if (c.result.attachments.length) { new Notice("POC 尚未驗證附件上傳嵌入，含本機圖片的筆記先不發布，避免破圖"); return false; }
    const reds = c.result.report.filter((e) => e.severity === "red");
    if (reds.length) { new Notice(`有 ${reds.length} 項紅色遺失，先看轉換預覽報告`); return false; }
    return true;
  }

  async publishJira() {
    const c = await this.convertActive("jira");
    if (!c || !this.guardPublish(c)) return;
    const fm = this.app.metadataCache.getFileCache(c.file)?.frontmatter ?? {};
    const site = this.settings.site.replace(/\/$/, "");
    try {
      let key = fm.jira_key;
      if (key) {
        await requestUrl({ url: `${site}/rest/api/3/issue/${key}`, method: "PUT", headers: { Authorization: this.authHeader(), "Content-Type": "application/json" }, body: JSON.stringify({ fields: { description: c.result.adf } }) });
      } else {
        if (!this.settings.jiraProject) { new Notice("先在設定填 Jira project key"); return; }
        const res = await requestUrl({ url: `${site}/rest/api/3/issue`, method: "POST", headers: { Authorization: this.authHeader(), "Content-Type": "application/json" },
          body: JSON.stringify({ fields: { project: { key: this.settings.jiraProject }, summary: c.file.basename, issuetype: { name: "Task" }, description: c.result.adf } }) });
        key = res.json.key;
        await this.app.fileManager.processFrontMatter(c.file, (f) => { f.jira_key = key; });
      }
      new Notice(`已發布到 Jira ${key}`);
    } catch (e) { new Notice(`Jira 發布失敗：${e.message ?? e}`); }
  }

  async publishConfluence() {
    const c = await this.convertActive("confluence");
    if (!c || !this.guardPublish(c)) return;
    const fm = this.app.metadataCache.getFileCache(c.file)?.frontmatter ?? {};
    const site = this.settings.site.replace(/\/$/, "");
    const body = { representation: "atlas_doc_format", value: JSON.stringify(c.result.adf) };
    try {
      let pageId = fm.confluence_page_id;
      if (pageId) {
        const cur = await requestUrl({ url: `${site}/wiki/api/v2/pages/${pageId}`, headers: { Authorization: this.authHeader() } });
        await requestUrl({ url: `${site}/wiki/api/v2/pages/${pageId}`, method: "PUT", headers: { Authorization: this.authHeader(), "Content-Type": "application/json" },
          body: JSON.stringify({ id: String(pageId), status: "current", title: c.file.basename, body, version: { number: (cur.json.version?.number ?? 1) + 1 } }) });
      } else {
        if (!this.settings.confluenceSpaceId) { new Notice("先在設定填 Confluence space ID"); return; }
        const res = await requestUrl({ url: `${site}/wiki/api/v2/pages`, method: "POST", headers: { Authorization: this.authHeader(), "Content-Type": "application/json" },
          body: JSON.stringify({ spaceId: this.settings.confluenceSpaceId, status: "current", title: c.file.basename, body }) });
        pageId = res.json.id;
        await this.app.fileManager.processFrontMatter(c.file, (f) => { f.confluence_page_id = pageId; });
      }
      new Notice(`已發布到 Confluence 頁面 ${pageId}`);
    } catch (e) { new Notice(`Confluence 發布失敗：${e.message ?? e}`); }
  }
};

class ConverterSettingTab extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    const fields = [
      ["site", "Atlassian 站台網址", "https://你的站台.atlassian.net"],
      ["email", "Email", ""],
      ["apiToken", "API token（只存本機）", ""],
      ["jiraProject", "Jira project key", "ABC"],
      ["confluenceSpaceId", "Confluence space ID", ""],
      ["mappingJson", "Wikilink mapping JSON", '{"目標筆記":{"jira_url":"...","confluence_url":"..."}}'],
    ];
    for (const [key, name, placeholder] of fields) {
      new Setting(containerEl).setName(name).addText((t) => {
        t.setPlaceholder(placeholder).setValue(this.plugin.settings[key] ?? "");
        if (key === "apiToken") t.inputEl.type = "password";
        t.onChange(async (v) => { this.plugin.settings[key] = v; await this.plugin.saveData(this.plugin.settings); });
      });
    }
  }
}
