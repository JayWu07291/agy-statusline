import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { renderStatusline, parseTranscript } from "../scripts/statusline.mjs";
import { renderTitle } from "../scripts/title.mjs";
import { runSetup } from "../scripts/setup.mjs";

const stripAnsi = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");

test("statusline uses only standard 16-color ANSI codes (no RGB / 256-color)", () => {
  const out = renderStatusline(
    {
      cwd: "/tmp/demo-app",
      conversation_title: "Theme test",
      model: { id: "Gemini 4 Neon (High)", display_name: "Gemini 4 Neon (High)", effort: "high" },
      workspace: { current_dir: "/tmp/demo-app", project_dir: "/tmp/demo-app" },
      context_window: {
        total_input_tokens: 12000,
        total_output_tokens: 4500,
        context_window_size: 1048576,
        used_percentage: 25,
        current_usage: { input_tokens: 500, output_tokens: 200, cache_read_input_tokens: 9500 },
      },
      quota: {
        "gemini-5h": { remaining_fraction: 0.8, reset_in_seconds: 3600 },
        "gemini-weekly": { remaining_fraction: 0.1, reset_in_seconds: 86400 },
      },
      vcs: { type: "git", branch: "main", dirty: true },
      cycle_mode: "auto",
      sandbox: { enabled: true },
      subagents: [{ name: "research", role: "Review PR", status: "running" }],
      artifact_count: 1,
      task_count: 2,
      tool_confirmation_pending: true,
      terminal_width: 140,
      cost: { total_usd: 1.25, estimated: true },
    },
    { useCache: false, ignoreDisableEnv: true }
  );

  // Ensure zero 24-bit TrueColor (38;2 / 48;2) and zero 256-color (38;5 / 48;5)
  assert.doesNotMatch(out, /\x1b\[(?:38|48);(?:2|5);/);

  const plain = stripAnsi(out);
  assert.match(plain, /5h 80%/);
  assert.match(plain, /7d 10%/);
  assert.match(plain, /ctx 25%/);
  assert.match(plain, /\[Gemini 4 Neon ◕ high\]/);
  assert.match(plain, /git:\(main\*\)/);
  assert.match(plain, /Background tasks: 2 running/);
  assert.match(plain, /auto mode on/);
  assert.match(plain, /CONFIRM/);
});

test("statusline supports quotaShowUsed mode and filters out 3p (Claude/GPT) quota on Gemini models", () => {
  const payload = {
    model: { id: "Gemini 4 Neon (High)", display_name: "Gemini 4 Neon (High)", effort: "high" },
    quota: {
      "3p-5h": { remaining_fraction: 1.0 },
      "3p-weekly": { remaining_fraction: 1.0 },
      "gemini-weekly": { remaining_fraction: 0.3, reset_in_seconds: 500000 },
      "gemini-5h": { remaining_fraction: 0.51, reset_in_seconds: 9120 },
    },
    terminal_width: 120,
  };

  const defaultOut = stripAnsi(
    renderStatusline(payload, { useCache: false, ignoreDisableEnv: true })
  );
  assert.doesNotMatch(defaultOut, /100%/);
  assert.match(defaultOut, /5h 51%.*7d 30%/); // sorted 5h before 7d, 3p excluded

  const usedOut = stripAnsi(
    renderStatusline(payload, { useCache: false, ignoreDisableEnv: true, quotaShowUsed: true })
  );
  assert.match(usedOut, /5h 49%.*7d 70%/);

  const claudeOut = stripAnsi(
    renderStatusline(
      { ...payload, model: { id: "claude-opus-4-6", display_name: "Claude Opus 4.6" } },
      { useCache: false, ignoreDisableEnv: true }
    )
  );
  assert.match(claudeOut, /5h 100%.*7d 100%/);
  assert.doesNotMatch(claudeOut, /51%/);

  const altCostOut = stripAnsi(
    renderStatusline(
      { cost: { total_cost_usd: 2.34 }, terminal_width: 100 },
      { useCache: false, ignoreDisableEnv: true }
    )
  );
  assert.match(altCostOut, /\$2\.34/);
});

test("transcript parser extracts tools, skills, speed, and running background tasks", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-sl-test-"));
  const trPath = path.join(tmpDir, "transcript.jsonl");
  const lines = [
    JSON.stringify({
      step_index: 0,
      type: "USER_INPUT",
      status: "DONE",
      created_at: "2026-12-10T12:00:00Z",
    }),
    JSON.stringify({
      step_index: 1,
      type: "PLANNER_RESPONSE",
      status: "DONE",
      created_at: "2026-12-10T12:00:01Z",
      input_tokens: 1000,
      cache_read_tokens: 9000,
      output_tokens: 200,
      tool_calls: [
        { name: "read_file", args: { Path: "\"C:\\\\Users\\\\dev\\\\.agents\\\\skills\\\\tdd\\\\SKILL.md\"" } },
        { name: "run_command", args: { toolSummary: "\"Dev server startup\"", IsDaemon: "true" } },
      ],
    }),
    JSON.stringify({
      step_index: 2,
      type: "GENERIC",
      status: "DONE",
      created_at: "2026-12-10T12:00:03Z",
      content: "Running in background task_id=123",
    }),
  ];
  fs.writeFileSync(trPath, lines.join("\n") + "\n", "utf8");

  const parsed = parseTranscript(trPath, {});
  assert.equal(parsed.tokensPerSec, 100); // 200 tokens / 2 sec
  assert.deepEqual(parsed.skills, ["tdd"]);
  assert.equal(parsed.toolCounts.Read, 1);
  assert.equal(parsed.toolCounts.Shell, 1);
  assert.equal(parsed.bgTasks.length, 1);
  assert.equal(parsed.bgTasks[0].label, "Dev server startup");

  const rendered = stripAnsi(
    renderStatusline(
      {
        transcript_path: trPath,
        task_count: 1,
        terminal_width: 120,
      },
      { useCache: false, ignoreDisableEnv: true }
    )
  );
  assert.match(rendered, /100 t\/s/);
  assert.match(rendered, /cache 9k 90% hit/);
  assert.match(rendered, /Skills \(1\): tdd/);
  assert.match(rendered, /Tasks \(1 running\): Dev server startup/);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("title renders pure conversation title and falls back to folder name", () => {
  assert.equal(
    renderTitle({
      conversation_title: "Fix login bug\nwith tests",
      workspace: { project_dir: "/repo/my-app" },
    }),
    "Fix login bug with tests"
  );
  assert.equal(
    renderTitle({
      conversation_title: "",
      workspace: { project_dir: "C:\\Users\\dev\\my-app" },
    }),
    "my-app"
  );
  assert.equal(renderTitle({}), "Antigravity");
});

test("setup install, config, inspect, and uninstall manage settings.json and plugin config.json safely", () => {
  const tmpCfg = fs.mkdtempSync(path.join(os.tmpdir(), "agy-setup-test-"));
  const settingsPath = path.join(tmpCfg, "settings.json");
  fs.writeFileSync(settingsPath, JSON.stringify({ theme: "dark" }, null, 2), "utf8");

  const installed = runSetup(["install", "--config-dir", tmpCfg]);
  assert.equal(installed.action, "install");
  const afterInstall = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
  assert.equal(afterInstall.theme, "dark");
  assert.equal(afterInstall.statusLine.enabled, true);
  assert.equal(afterInstall.title.enabled, true);
  assert.match(afterInstall.statusLine.command, /agy-statusline/);
  assert.match(afterInstall.title.command, /agy-statusline/);
  assert.deepEqual(installed.config, {
    quotaFilter: "auto",
    quotaMode: "remaining",
    disabled: false,
  });

  // Update plugin config.json via `setup.mjs config` and verify renderStatusline reads it live
  const updated = runSetup([
    "config",
    "--config-dir",
    tmpCfg,
    "--quota-mode",
    "used",
    "--quota-filter",
    "gemini",
  ]);
  assert.deepEqual(updated.config, {
    quotaFilter: "gemini",
    quotaMode: "used",
    disabled: false,
  });

  const liveOut = stripAnsi(
    renderStatusline(
      {
        model: { id: "claude-opus-4-6", display_name: "Claude Opus 4.6" },
        quota: {
          "3p-5h": { remaining_fraction: 0.9 },
          "gemini-5h": { remaining_fraction: 0.72 },
        },
        terminal_width: 100,
      },
      { useCache: false, cliConfigDir: tmpCfg }
    )
  );
  assert.match(liveOut, /5h 28%/); // used % of gemini-5h (100 - 72), 3p filtered out by config.json

  runSetup(["config", "--config-dir", tmpCfg, "--disable"]);
  assert.equal(
    renderStatusline({ cwd: "/tmp/app" }, { useCache: false, cliConfigDir: tmpCfg }),
    ""
  );

  assert.throws(
    () => runSetup(["config", "--config-dir", tmpCfg, "--quota-mode", "invalid"]),
    /Invalid --quota-mode/
  );

  const inspected = runSetup(["inspect", "--config-dir", tmpCfg]);
  assert.equal(inspected.existingStatusLine, afterInstall.statusLine.command);
  assert.equal(inspected.existingTitle, afterInstall.title.command);

  const uninstalled = runSetup(["uninstall", "--config-dir", tmpCfg]);
  assert.equal(uninstalled.removedStatusLine, true);
  assert.equal(uninstalled.removedTitle, true);
  const afterUninstall = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
  assert.equal(afterUninstall.theme, "dark");
  assert.equal(afterUninstall.statusLine, undefined);
  assert.equal(afterUninstall.title, undefined);

  fs.rmSync(tmpCfg, { recursive: true, force: true });
});
