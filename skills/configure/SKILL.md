---
name: configure
description: Interactively configure agy-statusline display options (layout, context band, activity lines, git status, language, and colors).
---

# Configure AGY Statusline

## Read current configuration

Read these files if they exist:

1. `~/.gemini/antigravity-cli/plugins/agy-statusline/config.json` (base config — this skill writes only here).
2. `~/.gemini/antigravity-cli/agy-statusline.json` (optional manual override — never overwrite or delete).

## Ask preferences

Use `ask_question` to let the user adjust options:

1. **Layout**:
   - `Expanded` (`lineLayout: "expanded"`, `showSeparators: false`)
   - `Expanded + separator` (`lineLayout: "expanded"`, `showSeparators: true`)
   - `Compact` (`lineLayout: "compact"`, `showSeparators: false`)
2. **Telemetry (Context Band vs Classic Bars)**:
   - `Context Band Pills - Dark (Recommended)` (`display.showContextBand: true`, `display.contextBandStyle: "pills"`, `display.contextBandTheme: "dark"`, `display.showContextBar: false`, `display.showUsage: false`)
   - `Context Band Pills - Light` (`display.showContextBand: true`, `display.contextBandStyle: "pills"`, `display.contextBandTheme: "light"`, `display.showContextBar: false`, `display.showUsage: false`)
   - `Context Band Bar` (`display.showContextBand: true`, `display.contextBandStyle: "bar"`, `display.showContextBar: false`, `display.showUsage: false`)
   - `Classic claude-hud Bars` (`display.showContextBand: false`, `display.showContextBar: true`, `display.showUsage: true`, `display.usageBarEnabled: true`)
   - `Hidden (minimal)` (`display.showContextBand: false`, `display.showContextBar: false`, `display.showUsage: false`)
3. **Activity lines** (multi-select):
   - `Tools` (`display.showTools`)
   - `Skills` (`display.showSkills`)
   - `MCPs` (`display.showMcp`)
   - `Agents` (`display.showAgents`)
   - `Todos` (`display.showTodos`)
   - `Mode line` (`display.showModeLine`)
   - `Subagent live feed` (`display.showSubagentFeed`)
4. **Git display**:
   - `Branch only` (`gitStatus.enabled: true`, `showDirty: false`, `showAheadBehind: false`, `showFileStats: false`)
   - `Branch + dirty` (`gitStatus.enabled: true`, `showDirty: true`, `showAheadBehind: false`, `showFileStats: false`)
   - `Branch + ahead/behind` (`gitStatus.enabled: true`, `showDirty: true`, `showAheadBehind: true`, `showFileStats: false`)
   - `Branch + file stats` (`gitStatus.enabled: true`, `showDirty: true`, `showAheadBehind: false`, `showFileStats: true`)
5. **Language**:
   - `English` (`language: "en"`)
   - `繁體中文` (`language: "zh-Hant"`)
   - `简体中文` (`language: "zh-Hans"`)

## Save

Merge only the changed keys into `~/.gemini/antigravity-cli/plugins/agy-statusline/config.json` (preserving `colors`, `elementOrder`, and any custom keys), write formatted 2-space JSON, and confirm the HUD will apply changes on the next CLI refresh.
