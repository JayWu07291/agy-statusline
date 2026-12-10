#!/usr/bin/env node
// Preview agy-statusline and tab title output with realistic sample telemetry.

import { renderStatusline } from "./statusline.mjs";
import { renderTitle } from "./title.mjs";

const sample = {
  cwd: process.cwd(),
  session_id: "demo-session",
  conversation_id: "demo-session",
  conversation_title: "#426 Statusline 與 Tab 標題整合",
  model: {
    id: "Gemini 4 Neon (High)",
    display_name: "Gemini 4 Neon (High)",
    effort: "high",
  },
  workspace: {
    current_dir: process.cwd(),
    project_dir: process.cwd(),
  },
  context_window: {
    total_input_tokens: 24360,
    total_output_tokens: 80600,
    context_window_size: 1048576,
    used_percentage: 23.1,
    remaining_percentage: 76.9,
    current_usage: {
      input_tokens: 372,
      output_tokens: 1240,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 1260000,
    },
  },
  quota: {
    "gemini-5h": { remaining_fraction: 0.72, reset_in_seconds: 13620 },
    "gemini-weekly": { remaining_fraction: 0.52, reset_in_seconds: 216000 },
  },
  agent_state: "working",
  vcs: { type: "git", branch: "main", dirty: true },
  cycle_mode: "auto",
  sandbox: { enabled: true },
  subagents: [
    { name: "research", role: "Standards review of #426 branch", status: "running" },
  ],
  artifact_count: 2,
  task_count: 2,
  terminal_width: process.stdout.columns || 120,
  cost: { total_usd: 1.42, subagent_usd: 0.18, estimated: true },
};

process.stdout.write("── Tab Title ──\n");
process.stdout.write(renderTitle(sample) + "\n\n");
process.stdout.write("── Statusline (16-color ANSI) ──\n");
process.stdout.write(renderStatusline(sample, { useCache: false, ignoreDisableEnv: true }) + "\n");
