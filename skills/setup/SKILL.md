---
name: setup
description: Install and configure agy-statusline as the Antigravity CLI statusLine command in ~/.gemini/antigravity-cli/settings.json.
---

# Setup AGY Statusline

Configure `agy-statusline` as the active `statusLine` in Antigravity CLI (`~/.gemini/antigravity-cli/settings.json`).

## Step 1: Locate plugin directory and Node.js

1. Resolve the installed plugin directory (typically `~/.gemini/config/plugins/agy-statusline` or the workspace root containing `scripts/setup.mjs`).
2. Verify `node --version` is Node.js 18 or newer.

## Step 2: Inspect existing settings

Run:

```bash
node "<PLUGIN_DIR>/scripts/setup.mjs" inspect
```

The command prints JSON with `settingsPath`, `configPath`, `command`, `existing` (`none`, `agy-statusline`, or `other`), and `existingPreview`.

- If `existing` is `other`, ask the user before overwriting their existing `statusLine` command (a backup is always written first).

## Step 3: Install

Run:

```bash
node "<PLUGIN_DIR>/scripts/setup.mjs" install
```

Optional flags:
- `--stack-with-default`: render below Antigravity's built-in status line instead of replacing it (`stack_with_default: true`).
- `--reset-config`: overwrite `config.json` with default settings.

On Windows this writes:
- `~/.gemini/antigravity-cli/plugins/agy-statusline/statusline.mjs` (resilient launcher)
- `~/.gemini/antigravity-cli/plugins/agy-statusline/statusline.cmd` (cmd.exe shim)
- `~/.gemini/antigravity-cli/plugins/agy-statusline/config.json` (default HUD config, preserved on reinstall)
- Updates `~/.gemini/antigravity-cli/settings.json` with a timestamped backup.

## Step 4: Verify output

Pipe a sample payload into the configured command to verify ANSI output renders cleanly:

```bash
echo '{"cwd":".","conversation_title":"Verify HUD","model":{"display_name":"Gemini 4 Neon (High)","effort":"high"},"context_window":{"context_window_size":1048576,"used_percentage":14.2,"current_usage":{"input_tokens":42000,"cache_read_input_tokens":108000}},"quota":{"gemini-weekly":{"remaining_fraction":0.94,"reset_in_seconds":560580}},"cost":{"total_usd":0.42}}' | node "<PLUGIN_DIR>/scripts/statusline.mjs"
```

Tell the user they can toggle the statusline inside `agy` with `/statusline` or customize displayed elements via `/agy-statusline:configure`.
