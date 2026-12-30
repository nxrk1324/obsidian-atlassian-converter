import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { join, basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { convertNote, simulatePublish } from "./src/core.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const vault = join(here, "fixtures/vault");
const mapping = JSON.parse(readFileSync(join(here, "fixtures/mapping.json"), "utf8"));
const note = readFileSync(join(vault, "黃金測試筆記.md"), "utf8");

function findFile(name) {
  const walk = (dir) => {
    for (const e of readdirSync(dir)) {
      const p = join(dir, e);
      if (statSync(p).isDirectory()) { const r = walk(p); if (r) return r; }
      else if (e === name || e === `${name}.md`) return p;
    }
    return null;
  };
  return walk(vault);
}
function pngSize(bytes) {
  if (bytes.length > 24 && bytes.toString("ascii", 1, 4) === "PNG")
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  return { width: undefined, height: undefined };
}
const opts = (profile) => ({
  profile, mapping,
  readVaultFile: (name) => { const p = findFile(name); return p ? { path: p, text: readFileSync(p, "utf8") } : null; },
  resolveAttachment: (name) => { const p = findFile(basename(name)); if (!p) return null; const bytes = readFileSync(p); return { path: p, bytes, ...pngSize(bytes) }; },
});

const results = {};
for (const profile of ["jira", "confluence"]) {
  const r = convertNote(note, opts(profile));
  results[profile] = r;
  writeFileSync(join(here, `out/${profile}.adf.json`), JSON.stringify(r.adf, null, 2));
  writeFileSync(join(here, `out/${profile}.report.json`), JSON.stringify(r.report, null, 2));
}
writeFileSync(join(here, "out/attachment-plan.json"), JSON.stringify(results.jira.attachments, null, 2));

// H4 simulation: create -> update (same target, no re-upload) -> conflict
const attHashes = results.jira.attachments.map((a) => a.sha256);
const run1 = simulatePublish(null, { contentHash: results.jira.contentHash, attachmentHashes: attHashes });
const state = { targetId: "ABC-999", contentHash: results.jira.contentHash, attachmentHashes: attHashes };
const run2 = simulatePublish(state, { contentHash: results.jira.contentHash, attachmentHashes: attHashes, remoteHash: state.contentHash });
const run3 = simulatePublish(state, { contentHash: "changed", attachmentHashes: attHashes, remoteHash: "someone-edited-remote" });
const simulation = { run1, run2, run3 };
writeFileSync(join(here, "out/simulation.json"), JSON.stringify(simulation, null, 2));

const md = ["# 離線轉換驗證報告", ""];
for (const profile of ["jira", "confluence"]) {
  const r = results[profile];
  const counts = { green: 0, yellow: 0, red: 0 };
  for (const e of r.report) counts[e.severity]++;
  md.push(`## ${profile}`, "", `- ADF 節點數（頂層）：${r.adf.content.length}`, `- 內容 hash：\`${r.contentHash.slice(0, 16)}…\``, `- 報告：綠 ${counts.green}／黃 ${counts.yellow}／紅 ${counts.red}`, "");
  for (const e of r.report) md.push(`- [${e.severity}] 第 ${e.line} 行 ${e.kind}：${e.message}`);
  md.push("");
}
md.push("## 附件計畫", "", ...results.jira.attachments.map((a) => `- ${a.name}（${a.bytes} bytes，sha256 ${a.sha256.slice(0, 12)}…，離線 placeholder id ${a.placeholderId}）`), "");
md.push("## 發布模擬（H4）", "", `- 第一次：${run1.action}，上傳附件 ${run1.upload.length} 個`, `- 第二次：${run2.action} 同一目標 ${run2.targetId}，上傳附件 ${run2.upload.length} 個`, `- 遠端被改後：${run3.action}，${run3.reason}`, "");
writeFileSync(join(here, "out/報告.md"), md.join("\n"));
console.log(md.join("\n"));
