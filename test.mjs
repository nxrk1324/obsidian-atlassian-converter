import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert";
import { convertNote, simulatePublish, collectText, collectTypes } from "./src/core.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const vault = join(here, "fixtures/vault");
const mapping = JSON.parse(readFileSync(join(here, "fixtures/mapping.json"), "utf8"));
const note = readFileSync(join(vault, "黃金測試筆記.md"), "utf8");
function findFile(name) {
  const walk = (dir) => { for (const e of readdirSync(dir)) { const p = join(dir, e); if (statSync(p).isDirectory()) { const r = walk(p); if (r) return r; } else if (e === name || e === `${name}.md`) return p; } return null; };
  return walk(vault);
}
const opts = (profile) => ({ profile, mapping,
  readVaultFile: (n) => { const p = findFile(n); return p ? { path: p, text: readFileSync(p, "utf8") } : null; },
  resolveAttachment: (n) => { const p = findFile(basename(n)); if (!p) return null; const bytes = readFileSync(p); return { path: p, bytes, width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }; } });

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log(`ok - ${name}`); };

for (const profile of ["jira", "confluence"]) {
  const r = convertNote(note, opts(profile));
  const types = collectTypes(r.adf);
  const text = collectText(r.adf).join(" ");
  check(`${profile}: ADF root 合法`, () => { assert.equal(r.adf.type, "doc"); assert.equal(r.adf.version, 1); assert.ok(r.adf.content.length > 10); });
  check(`${profile}: 核心節點齊全`, () => { for (const t of ["heading","paragraph","bulletList","orderedList","taskList","table","codeBlock","panel","blockquote","mediaSingle","rule","hardBreak"]) assert.ok(types.has(t), `missing ${t}`); });
  check(`${profile}: 無 wikilink 殘骸`, () => assert.ok(!text.includes("[["), text.slice(0, 200)));
  check(`${profile}: 任務狀態正確`, () => { const s = JSON.stringify(r.adf); assert.ok(s.includes('"DONE"') && s.includes('"TODO"')); });
  check(`${profile}: 表格管線字元換安全符號`, () => assert.ok(text.includes("含 ｜ 管線字元")));
  check(`${profile}: 附件計畫含圖且去重`, () => { assert.equal(r.attachments.length, 1); assert.equal(r.attachments[0].name, "diagram.png"); });
  check(`${profile}: 圖片寬度 400`, () => assert.ok(JSON.stringify(r.adf).includes('"width": 400') || JSON.stringify(r.adf).includes('"width":400')));
  check(`${profile}: dataview 紅色報告`, () => assert.ok(r.report.some((e) => e.severity === "red" && e.kind === "dataview")));
  check(`${profile}: 未解析 wikilink 黃色報告`, () => assert.ok(r.report.some((e) => e.kind === "wikilink-unresolved")));
  check(`${profile}: 確定性 hash`, () => assert.equal(convertNote(note, opts(profile)).contentHash, r.contentHash));
}
const jira = convertNote(note, opts("jira"));
const conf = convertNote(note, opts("confluence"));
check("profile 差異：Confluence 有 expand、Jira 沒有", () => { assert.ok(collectTypes(conf.adf).has("expand")); assert.ok(!collectTypes(jira.adf).has("expand")); });
check("H4 模擬：create/update/conflict", () => {
  const h = jira.attachments.map((a) => a.sha256);
  assert.equal(simulatePublish(null, { contentHash: "a", attachmentHashes: h }).action, "create");
  const st = { targetId: "ABC-999", contentHash: "a", attachmentHashes: h };
  const up = simulatePublish(st, { contentHash: "a", attachmentHashes: h, remoteHash: "a" });
  assert.equal(up.action, "update"); assert.equal(up.upload.length, 0);
  assert.equal(simulatePublish(st, { contentHash: "b", attachmentHashes: h, remoteHash: "edited" }).action, "conflict");
});
console.log(`\n${passed} checks passed`);

check("符號自動替換＋表格溢位併回", () => {
  const md = "| # | 結果 |\n|---|---|\n| 1 | 甲|乙 {code} <b>粗</b><br>下一行 |\n| 6 | 同編號1 |";
  const r = convertNote(md, opts("jira"));
  const t = collectText(r.adf).join(" ");
  assert.ok(t.includes("甲 ｜ 乙") && t.includes("｛code｝") && !t.includes("<b>") && !t.includes("<br>"));
  assert.ok(r.report.some((e) => e.kind === "table-overflow"));
  assert.ok(r.report.some((e) => e.kind === "symbol-replaced"));
});
console.log("extra checks passed");
