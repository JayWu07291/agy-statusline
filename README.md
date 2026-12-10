# agy-statusline

輕量、零依賴的 **Google Antigravity CLI (`agy`)** 即時 Statusline HUD 與終端機 Tab 標題 Plugin。

- **純標準 16 色 ANSI**：不使用寫死的 RGB 或固定背景色，文字顏色自動跟隨你的終端機主題（深色／淺色皆可讀）。
- **零上下文開銷**：不附帶 `SKILL.md`、Rules 或 MCP server，不會占用任何模型 context window。
- **同時支援 Statusline + Tab 標題**：自動在終端機分頁顯示目前對話標題（無標題時顯示專案資料夾名）。
- **零外部依賴**：原生 ESM，支援 **Bun** 與 **Node.js (>= 18)**。

## 預覽

```text
◔ 5h 72% 3h47m │ ▦ 7d 52% 2d12h │ in 24.4k │ out 80.6k │ ⚡ 130 t/s │ cache 802k 88% hit │ ~$6.96 │ ▤ ctx 23% 242k/1M
[Gemini 4 Neon ◕ high] │ agy-statusline git:(main*) │ #426 Statusline 與 Tab 標題整合 │ ⏱ 24m         📄 2 · 🔒 sandbox
✓ fastsh:run ×16 │ ✓ Read ×6 │ ✓ Write ×5 │ ✓ Edit ×2
✓ Skills (2): antigravity-guide, agy-customizations
◐ research: Standards review of #426 branch (1m 42s)
⚙ Tasks (2 running): Dev server startup (3m 12s) │ Build watcher (1m 05s)
▸▸ auto mode on (shift+tab to cycle)
```

Tab 標題：`#426 Statusline 與 Tab 標題整合`（新對話無標題時自動顯示工作區資料夾名）。

## 顯示資訊

1. **用量列**：各配額 bucket 百分比與重置倒數、Input / Output Tokens、輸出速率 (`t/s`)、Prompt Cache 讀取量與命中率、預估花費 (USD)、Context Window 使用率與比例、等待授權 / 錯誤警示。
2. **核心列**：模型名稱與 Effort 等級、工作目錄與 Git 分支 (`*` 表示 dirty)、對話標題、對話持續時間、Artifact 數、排隊訊息數、Sandbox 狀態。
3. **活動列**：工具執行狀態與累計次數、已載入 Skills、執行中／已完成 Subagents、**正在背景運行的 Tasks**（名稱摘要、耗時與數量）、執行模式與 Vim 模式。
4. **Tab 標題**：純對話標題（無標題時 fallback 為專案資料夾名稱）。

## 安裝與啟用

### 1. 安裝 Plugin

從 GitHub 安裝：

```bash
agy plugin install https://github.com/JayWu07291/agy-statusline.git
```

或從本機目錄安裝：

```bash
agy plugin install E:/GitHub/agy-statusline
```

### 2. 寫入 Antigravity CLI `settings.json`

執行安裝腳本（會自動備份原本的 `settings.json` 並同時設定 `statusLine` 與 `title`）：

```bash
# 建議用 Bun（啟動更快）
bun ~/.gemini/config/plugins/agy-statusline/scripts/setup.mjs install

# 或使用 Node.js
node ~/.gemini/config/plugins/agy-statusline/scripts/setup.mjs install
```

常用參數：
- `--stack-with-default`：保留 Antigravity 內建狀態列並與自訂 HUD 並排顯示
- `--no-title`：只設定 Statusline，不覆寫終端機 Tab 標題
- `inspect`：檢視目前 `settings.json` 狀態而不做修改
- `uninstall`：還原移除 `agy-statusline` 設定與 Windows `.cmd` shim

啟用後在 Antigravity CLI 內確認 `/statusline on` 與 `/title on` 即可。

## 環境變數微調

| 環境變數 | 說明 |
| --- | --- |
| `AGY_STATUSLINE_QUOTA_FILTER` | 配額過濾：`auto`（預設，依目前模型只顯示 Gemini 或 3p 配額）、`gemini`、`3p`、`all` |
| `AGY_STATUSLINE_QUOTA_MODE=used` | 配額改顯示「已用 %」（預設顯示 Antigravity 原生「剩餘 %」） |
| `AGY_STATUSLINE_DISABLE=1` | 單次終端機 session 暫時隱藏 Statusline |

## 開發與測試

```bash
npm test                     # 執行單元測試
npm run demo                 # 在目前終端機預覽 16 色 ANSI 渲染效果
agy plugin validate --strict # 驗證 plugin.json 規格
```
