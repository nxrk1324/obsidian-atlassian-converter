# Atlassian Converter for Obsidian

把 Obsidian 筆記轉成 Jira / Confluence 能吃的格式（ADF），發布前先給一份遺失報告：哪些完整轉換、哪些降級、哪些會遺失，逐項標行號。不默默弄丟東西。

> 目前是 POC 試用版（0.1.0）。離線轉換核心已通過 22 項自動檢查；真站發布與圖片上傳嵌入尚未驗證，含本機圖片或紅色遺失的筆記會被擋下不發布，避免破圖。

## 安裝（試用）

方法一：BRAT
1. Obsidian 社群外掛安裝 BRAT 並啟用
2. BRAT 設定 → Add Beta Plugin → 貼上 `nxrk1324/obsidian-atlassian-converter`
3. 啟用 Atlassian Converter

方法二：手動
到 [Releases](https://github.com/nxrk1324/obsidian-atlassian-converter/releases) 下載 `main.js`、`manifest.json`、`styles.css`，放進 vault 的 `.obsidian/plugins/cnr-atlassian-converter/`，重新啟動 Obsidian 後啟用。

## 使用

打開一篇筆記，命令面板（Ctrl/Cmd+P）搜尋：
- **轉換預覽：遺失報告** — 先看這篇轉過去會降級／遺失什麼
- **複製 Jira ADF / 複製 Confluence ADF** — 轉換結果複製到剪貼簿
- **發布到 Jira / 發布到 Confluence** — POC，未實測；需先在設定填站台、email、API token

支援：標題、粗斜體、刪除線、行內 code、連結、wikilink（需 mapping）、callout→panel、任務清單、表格、程式碼區塊、巢狀清單、引言、圖片 embed（附件計畫）、transclusion 快照、footnote 轉文末註腳、frontmatter 不進內文。

降級會報告：Dataview 未執行（紅）、Mermaid 保留原始碼、數學式保留原文、tag 未對 labels、外部圖片待實測。

## 設定

- Atlassian 站台網址、email、API token（只存本機 Obsidian 設定，不上傳任何伺服器）
- Jira project key、Confluence space ID
- Wikilink mapping JSON：`{"目標筆記":{"jira_url":"...","confluence_url":"..."}}`

## 揭露

- 外掛會讀取當前筆記與其 embed 的筆記／圖片做轉換。
- 「複製 ADF」指令會寫入系統剪貼簿。
- 「發布」指令會連到你設定的 Atlassian 站台，用你的 email＋API token 建立／更新 issue 或頁面，並把 `jira_key`／`confluence_page_id` 寫回筆記 frontmatter。
- 除你設定的 Atlassian 站台外，不連任何第三方服務，無遙測。

## 開發

```bash
node test.mjs   # 22 項離線檢查
node run.mjs    # 產出 fixtures 的轉換結果與報告到 out/
```

轉換核心在 `src/core.mjs`（無外部依賴），`main.js` 為外掛打包檔。

## License

MIT
