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

安裝選項：
- `--stack-with-default`：保留內建狀態列並上下並排顯示
- `--no-title`：只啟用 Statusline，不改終端機 Tab 標題
- `uninstall`：還原並移除 `settings.json` 內的設定

## 設定

安裝後會自動建立 `~/.gemini/antigravity-cli/plugins/agy-statusline/config.json`，修改後**立即生效**（免重開終端機，更新 Plugin 時設定也會保留）：

```json
{
  "quotaFilter": "auto",
  "quotaMode": "remaining",
  "disabled": false
}
```

| 欄位 | 可選值 | 預設 | 說明 |
| --- | --- | --- | --- |
| `quotaFilter` | `auto` / `gemini` / `3p` / `all` | `auto` | `auto` 依目前模型只顯示對應配額池 |
| `quotaMode` | `remaining` / `used` | `remaining` | 配額顯示剩餘百分比或已用百分比 |
| `disabled` | `false` / `true` | `false` | 設為 `true` 暫時隱藏 Statusline |

也可以直接用 `setup.mjs config` 修改，不必手動開檔：

```bash
node ~/.gemini/config/plugins/agy-statusline/scripts/setup.mjs config --quota-mode used
node ~/.gemini/config/plugins/agy-statusline/scripts/setup.mjs config --quota-filter gemini
node ~/.gemini/config/plugins/agy-statusline/scripts/setup.mjs config --disable
node ~/.gemini/config/plugins/agy-statusline/scripts/setup.mjs config --enable
```

## 測試與預覽

```bash
npm test                     # 執行測試
npm run demo                 # 在終端機預覽樣式
agy plugin validate --strict # 驗證 plugin.json
```
