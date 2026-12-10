#!/usr/bin/env node
// Wires agy-statusline (statusLine + terminal tab title) into Antigravity CLI settings.json.
// Usage:
//   bun scripts/setup.mjs install   [--config-dir <dir>] [--stack-with-default] [--no-title]
//   bun scripts/setup.mjs inspect   [--config-dir <dir>]
//   bun scripts/setup.mjs uninstall [--config-dir <dir>]
// (Also works with `node scripts/setup.mjs ...`)

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(SCRIPT_DIR, "..");

function resolveCliConfigDir(flagDir) {
  const raw = flagDir?.trim() || process.env.AGY_CLI_CONFIG_DIR?.trim();
  if (!raw) return path.join(os.homedir(), ".gemini", "antigravity-cli");
  if (raw === "~") return os.homedir();
  if (raw.startsWith("~/") || raw.startsWith("~\\")) {
    return path.join(os.homedir(), raw.slice(2));
  }
  return path.resolve(raw);
}

const quotePosix = (v) => `'${v.replaceAll("'", `'\\''`)}'`;

function buildCommand(shimDir, shimName, targetScript, platform = process.platform) {
  if (platform === "win32") {
    const cmdPath = path.win32.join(shimDir, shimName);
    return /\s/.test(cmdPath) ? `"${cmdPath}"` : cmdPath;
  }
  return `${quotePosix(process.execPath)} ${quotePosix(targetScript)}`;
}

function readSettings(file) {
  if (!fs.existsSync(file)) return {};
  const text = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  if (!text.trim()) return {};
  const parsed = JSON.parse(text);
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${file} does not contain a JSON object`);
  }
  return parsed;
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const target = fs.existsSync(filePath) ? fs.realpathSync(filePath) : filePath;
  const temp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  fs.renameSync(temp, target);
}

function backupSettings(settingsPath) {
  if (!fs.existsSync(settingsPath)) return null;
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "");
  const backupPath = `${settingsPath}.bak.${stamp}`;
  fs.copyFileSync(settingsPath, backupPath);
  return backupPath;
}

function isOwnedCommand(cmd) {
  return typeof cmd === "string" && cmd.includes("agy-statusline");
}

export function runSetup(argv = process.argv.slice(2)) {
  const [action, ...rest] = argv;
  const hasFlag = (name) => rest.includes(name);
  const flagValue = (name) => {
    const i = rest.indexOf(name);
    return i === -1 ? undefined : rest[i + 1];
  };

  if (!["inspect", "install", "uninstall"].includes(action)) {
    throw new Error(
      "Usage: setup.mjs inspect|install|uninstall [--config-dir <dir>] [--stack-with-default] [--no-title]"
    );
  }

  const cliConfigDir = resolveCliConfigDir(flagValue("--config-dir"));
  const shimDir = path.join(cliConfigDir, "plugins", "agy-statusline");
  const settingsPath = path.join(cliConfigDir, "settings.json");
  const statuslineScript = path.join(SCRIPT_DIR, "statusline.mjs");
  const titleScript = path.join(SCRIPT_DIR, "title.mjs");

  const statuslineCmd = buildCommand(shimDir, "statusline.cmd", statuslineScript);
  const titleCmd = buildCommand(shimDir, "title.cmd", titleScript);
  const settings = readSettings(settingsPath);

  const report = {
    action,
    pluginRoot: PLUGIN_ROOT,
    runtime: process.execPath,
    settingsPath,
    statusLineCommand: statuslineCmd,
    titleCommand: hasFlag("--no-title") ? null : titleCmd,
    existingStatusLine: settings.statusLine?.command || "",
    existingTitle: settings.title?.command || "",
  };

  if (action === "inspect") return report;

  if (action === "uninstall") {
    const backup = backupSettings(settingsPath);
    if (backup) report.backupPath = backup;

    const next = { ...settings };
    if (isOwnedCommand(next.statusLine?.command)) {
      delete next.statusLine;
      report.removedStatusLine = true;
    }
    if (isOwnedCommand(next.title?.command)) {
      delete next.title;
      report.removedTitle = true;
    }

    writeJsonAtomic(settingsPath, next);

    for (const file of ["statusline.cmd", "title.cmd"]) {
      const p = path.join(shimDir, file);
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }
    return report;
  }

  // Install
  const installTitle = !hasFlag("--no-title");
  if (process.platform === "win32") {
    fs.mkdirSync(shimDir, { recursive: true });
    fs.writeFileSync(
      path.join(shimDir, "statusline.cmd"),
      `@echo off\r\n"${process.execPath}" "${statuslineScript}"\r\n`,
      "utf8"
    );
    if (installTitle) {
      fs.writeFileSync(
        path.join(shimDir, "title.cmd"),
        `@echo off\r\n"${process.execPath}" "${titleScript}"\r\n`,
        "utf8"
      );
    }
  }

  const backup = backupSettings(settingsPath);
  if (backup) report.backupPath = backup;

  const next = {
    ...settings,
    statusLine: {
      type: "command",
      command: statuslineCmd,
      padding: 0,
      enabled: true,
      stack_with_default: hasFlag("--stack-with-default"),
    },
  };

  if (installTitle) {
    next.title = {
      type: "command",
      command: titleCmd,
      enabled: true,
    };
  }

  writeJsonAtomic(settingsPath, next);
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  try {
    const report = runSetup();
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } catch (err) {
    process.stderr.write(`agy-statusline setup: ${err instanceof Error ? err.message : err}\n`);
    process.exit(1);
  }
}
