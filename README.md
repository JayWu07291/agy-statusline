# agy-statusline

A real-time HUD statusline plugin for **Google Antigravity CLI (`agy`)**, modeled after **Claude Code's `claude-hud` + `context-band`** look and functionality.

Zero runtime dependencies — pure Node.js (>= 18) ESM.

## Preview

```text
 ◔ 5h 12% │ 4h50m   ▦ 7d 12% │ 2d20h   in 42k   out 1.85k   ϟ 36 t/s   cache 108k │ 72% hit   $ $0.18   ▤ ctx 14% │ 150k/1M 
[Gemini 4 Neon ◑ high] │ agy-statusline git:(main) │ Build AGY statusline plugin │ ⏱️  12m
◐ edit_file: .../context-band.mjs | ✓ read_file ×2 | ✓ call_mcp_tool ×1
✓ Skills (1): plugin
✓ MCPs (1): cloudflare_cloudflare
◐ research [gemini-4-neon]: Standards review of #335 branch (11m 55s)
◐ research [flash]: Spec review of #335 branch (11m 55s)
▸ Run verification tests (2/4)
▶▶ auto mode on · 2 background agents
● main
○ research  正在讀取舊版 web icon 對應檔
○ research  正在搜尋 dev.vars 等殘留引用
```

## Features

- **Pixel-Faithful `context-band` Colored Pill Strip (Row 1)**:
  - Truecolor dark/light background pills matching `EricJamie/claude-code-mods` (`context-band`): `◔ 5h`, `▦ 7d`, `in`, `out`, `ϟ t/s`, `cache │ hit`, `$ cost`, `▤ ctx │ tokens/window`
  - Priority-based single-line fitting so narrow terminals drop lower-priority details cleanly without splitting a pill
  - Also supports `contextBandStyle: "bar"` and `contextBandTheme: "dark" | "light"`
- **Exact `claude-hud` Visual Grammar (Row 2+)**:
  - Cyan model badge with effort symbols (`○ low`, `◔ medium`, `◑ high`, `◕ xhigh`, `● max`) and automatic deduplication of trailing `(High)` suffixes
  - Yellow clickable project directory (OSC 8 `file://` hyperlink) + magenta/cyan `git:(branch)` indicator
  - Dim conversation title (`conversation_title`) and elapsed session duration (`⏱️  12m`) computed from Antigravity's `transcript.jsonl`
  - Live **Tools**, **Skills** (`SKILL.md` reads), **MCPs** (`call_mcp_tool` + error alerts), **Subagents** (`invoke_subagent`), and **Todos** (`update_steps`) parsed natively from Antigravity's `transcript.jsonl`
- **Integrated `context-band` Telemetry Row**:
  - Color-coded context window progress bar, percentage, and token ratio (`150k/1.0M`)
  - Live Antigravity `quota` windows (`5h`, `7d`, etc.) with color thresholds and reset countdowns
  - Prompt cache hit ratio (`cache 72%`) and session USD cost (`$0.42`)
  - Optional non-default mode (`plan`) & `sandbox` badges
- **Windows-Hardened**:
  - Uses a `.cmd` shim for Antigravity CLI's `cmd /c` execution
  - Runs `git.exe` via an isolated IPC worker that tree-kills on cancel and ignores untrusted repo hooks/filters
- **Native Antigravity Plugin**:
  - Ships with `plugin.json`, `assets/logo.svg`, `/agy-statusline:setup`, and `/agy-statusline:configure` skills

## Installation

### 1. Install as an Antigravity Plugin

From GitHub (private repo requires GitHub auth on your machine):

```bash
agy plugin install https://github.com/JayWu07291/agy-statusline.git
```

Or from a local clone:

```bash
agy plugin install ./agy-statusline
```

### 2. Wire into Antigravity CLI `settings.json`

Run the setup helper (or invoke `/agy-statusline:setup` inside Antigravity):

```bash
node ~/.gemini/config/plugins/agy-statusline/scripts/setup.mjs install
```

Options:
- `--stack-with-default`: keep Antigravity's built-in statusline above the HUD (`stack_with_default: true`)
- `--reset-config`: reset `~/.gemini/antigravity-cli/plugins/agy-statusline/config.json` to defaults

Inside `agy`, you can toggle the custom statusline anytime with `/statusline`.

## Configuration

Edit `~/.gemini/antigravity-cli/plugins/agy-statusline/config.json` (or run `/agy-statusline:configure`).
Per-machine overrides can also be placed in `~/.gemini/antigravity-cli/agy-statusline.json`.

Key options:
- `language`: `"en"` | `"zh-Hant"` | `"zh-TW"` | `"zh-Hans"`
- `lineLayout`: `"expanded"` | `"compact"`
- `gitStatus`: `{ enabled, showDirty, showAheadBehind, showFileStats, showWorktree }`
- `display.showContextBand`: toggle the compact `ctx │ quota │ cache │ cost` row
- `display.showContextBar` / `display.showUsage`: classic separate `claude-hud` bars
- `display.showTools` / `showSkills` / `showMcp` / `showAgents` / `showTodos`
- `colors`: override any color with ANSI preset names, 256-color indices, or `#rrggbb` hex strings

Temporarily hide the HUD for one shell session without changing `settings.json`:

```bash
AGY_STATUSLINE_DISABLE=1 agy
```

## Development & Testing

```bash
npm test      # run unit & render tests
npm run demo  # preview ANSI output with sample telemetry
```
