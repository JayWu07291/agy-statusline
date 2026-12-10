# agy-statusline

[Google Antigravity CLI (`agy`)](https://antigravity.google/docs/cli/statusline) 的即時 Statusline 與終端機 Tab 標題 Plugin。

純標準 16 色 ANSI（自動跟隨終端機深／淺色主題）、零依賴、不附帶 `SKILL.md`（不占用 context window）。

## 預覽

```text
◔ 5h 72% 3h47m │ ▦ 7d 52% 2d12h │ in 24.4k │ out 80.6k │ ⚡ 130 t/s │ cache 802k 88% hit │ ▤ ctx 23% 242k/1M
[Gemini 4 Neon ◕ high] │ my-app git:(main*) │ Refactor auth middleware │ ⏱ 24m              📄 2 · 🔒 sandbox
✓ Read ×6 │ ✓ Edit ×4 │ ✓ Shell ×3
✓ Skills (2): code-review, tdd
◐ research: Review auth middleware (1m 42s)
⚙ Tasks (1 running): Dev server startup (3m 12s)
▸▸ auto mode on (shift+tab to cycle)
```

Tab 標題顯示目前對話標題（尚未產生標題時顯示專案資料夾名）。

## 安裝

需要 **Node.js >= 18** 或 **Bun**。

```bash
# 1. 安裝 Plugin
agy plugin install https://github.com/JayWu07291/agy-statusline.git

# 2. 寫入 ~/.gemini/antigravity-cli/settings.json（自動備份原檔）
node ~/.gemini/config/plugins/agy-statusline/scripts/setup.mjs install
# 若本機有裝 Bun，改用 bun 啟動更快：
# bun ~/.gemini/config/plugins/agy-statusline/scripts/setup.mjs install
```

開啟 `agy` 後確認執行 `/statusline on` 與 `/title on` 即可生效。

常用指令與參數：
- `--stack-with-default`：保留內建狀態列並上下並排顯示
- `--no-title`：只啟用 Statusline，不改終端機 Tab 標題
- `uninstall`：還原並移除 `settings.json` 內的設定

## 選用環境變數

| 變數 | 可選值 | 預設 | 用途 |
| --- | --- | --- | --- |
| `AGY_STATUSLINE_QUOTA_FILTER` | `auto` / `gemini` / `3p` / `all` | `auto` | 過濾配額顯示（`auto` 依目前模型只顯示對應配額池） |
| `AGY_STATUSLINE_QUOTA_MODE` | `remaining` / `used` | `remaining` | 配額顯示剩餘百分比或已用百分比 |
| `AGY_STATUSLINE_DISABLE` | `1` | （未設定） | 暫時關閉 Statusline |

### 怎麼設定環境變數

**Windows（PowerShell）**

```powershell
# 永久設定（重開終端機後生效）
[Environment]::SetEnvironmentVariable("AGY_STATUSLINE_QUOTA_MODE", "used", "User")

# 取消永久設定
[Environment]::SetEnvironmentVariable("AGY_STATUSLINE_QUOTA_MODE", $null, "User")

# 僅本次視窗暫時關閉
$env:AGY_STATUSLINE_DISABLE = "1"; agy
```

**macOS / Linux（Zsh / Bash）**

```bash
# 永久設定：加到 ~/.zshrc 或 ~/.bashrc 後重開終端機
export AGY_STATUSLINE_QUOTA_MODE=used

# 僅本次暫時關閉
AGY_STATUSLINE_DISABLE=1 agy
```

## 測試與預覽

```bash
npm test                     # 執行測試
npm run demo                 # 在終端機預覽樣式
agy plugin validate --strict # 驗證 plugin.json
```
